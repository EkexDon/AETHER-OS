//! Downloading a new version and putting it in the place of this one.
//!
//! Nothing here runs by itself: the person presses "Update", the package
//! for the way this copy was installed comes from the project's GitHub
//! release, and its SHA-256 must match the release's `SHA256SUMS.txt`. Then
//! the person presses "Restart". A copy that a system package manager looks
//! after (`.deb`, `.rpm`) or that was built from source is left alone; the
//! UI links to the release page instead.

use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

use sha2::{Digest, Sha256};

use crate::engine::error::AetherError;
use crate::engine::updater::{user_agent, GithubRelease, ReleaseAsset, Version};

/// Checksums of every file of a release.
const SUMS_FILE: &str = "SHA256SUMS.txt";
const MAX_SUMS_BYTES: u64 = 64 * 1024;
/// No package comes near this; it only stops a download that never ends.
const MAX_PACKAGE_BYTES: u64 = 600 * 1024 * 1024;
/// Where release files live, and nowhere else.
const DOWNLOAD_PREFIX: &str = "https://github.com/EkexDon/AETHER-OS/releases/download/";
const PROGRESS_EVERY: Duration = Duration::from_millis(120);

fn message(text: impl Into<String>) -> AetherError {
    AetherError::Message(text.into())
}

/// How this copy of the app was installed, which decides what replaces it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Package {
    /// Windows, `-setup.exe`: for one user, no questions asked.
    Setup,
    /// Windows, `.msi`: for all users; Windows asks for permission.
    Msi,
    /// macOS: the `.app` folder this program runs from.
    MacApp(PathBuf),
    /// Linux: the AppImage file this program runs from.
    AppImage(PathBuf),
}

impl Package {
    /// The running copy; `None` when the app must not replace it.
    pub fn of_this_app() -> Option<Self> {
        let exe = std::env::current_exe().ok()?;
        let appimage = std::env::var_os("APPIMAGE").map(PathBuf::from);
        let programs = ["ProgramFiles", "ProgramW6432"]
            .iter()
            .filter_map(|name| std::env::var_os(name).map(PathBuf::from))
            .collect::<Vec<_>>();
        Self::of(std::env::consts::OS, &exe, appimage, &programs)
    }

    fn of(os: &str, exe: &Path, appimage: Option<PathBuf>, programs: &[PathBuf]) -> Option<Self> {
        match os {
            "windows" => {
                let folder = exe.parent()?;
                if programs.iter().any(|p| folder.starts_with(p)) {
                    Some(Self::Msi)
                } else if folder.join("uninstall.exe").is_file() {
                    Some(Self::Setup)
                } else {
                    None
                }
            }
            "macos" => {
                let app = exe
                    .ancestors()
                    .find(|p| p.extension().is_some_and(|e| e == "app"))?;
                // Started from the disk image, or from the hidden copy macOS
                // makes of a downloaded app: there is nothing to replace.
                let elsewhere = app.starts_with("/Volumes")
                    || app
                        .components()
                        .any(|c| c.as_os_str() == "AppTranslocation");
                (!elsewhere).then(|| Self::MacApp(app.to_path_buf()))
            }
            "linux" => appimage.filter(|p| p.is_file()).map(Self::AppImage),
            _ => None,
        }
    }

    /// Endings of the file names, not whole names: the build tool may change them.
    fn ending(&self) -> &'static str {
        match self {
            Self::Setup => "_x64-setup.exe",
            Self::Msi => ".msi",
            Self::MacApp(_) => "universal.app.tar.gz",
            Self::AppImage(_) => "_amd64.AppImage",
        }
    }

    /// The file of a release that fits this copy.
    pub fn pick<'a>(&self, assets: &'a [ReleaseAsset]) -> Option<&'a ReleaseAsset> {
        if matches!(self, Self::AppImage(_)) && std::env::consts::ARCH != "x86_64" {
            return None;
        }
        assets
            .iter()
            .find(|a| a.name.ends_with(self.ending()) && is_release_file(a))
    }
}

/// A plain file name, linked from the project's own releases.
fn is_release_file(asset: &ReleaseAsset) -> bool {
    let plain = !asset.name.starts_with('.')
        && asset
            .name
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'-'));
    plain
        && asset.browser_download_url.starts_with(DOWNLOAD_PREFIX)
        && asset
            .browser_download_url
            .ends_with(&format!("/{}", asset.name))
}

/// The checksum of `name` in the text of `SHA256SUMS.txt`.
fn sum_of(sums: &str, name: &str) -> Option<String> {
    sums.lines().find_map(|line| {
        let (sum, file) = line.split_once(char::is_whitespace)?;
        let file = file.trim().trim_start_matches('*');
        let valid = sum.len() == 64 && sum.bytes().all(|b| b.is_ascii_hexdigit());
        (valid && file == name).then(|| sum.to_ascii_lowercase())
    })
}

/// A downloaded and checked package, waiting for "Restart".
#[derive(Debug, Clone)]
pub struct ReadyUpdate {
    pub version: String,
    package: Package,
    file: PathBuf,
    sum: String,
}

/// GitHub hands downloads on to its own storage; no other host is followed.
fn is_github(url: &url::Url) -> bool {
    url.scheme() == "https"
        && url
            .host_str()
            .is_some_and(|h| h == "github.com" || h.ends_with(".githubusercontent.com"))
}

fn client(current: &str) -> Result<reqwest::Client, AetherError> {
    let redirects = reqwest::redirect::Policy::custom(|attempt| {
        if attempt.previous().len() > 5 {
            attempt.error("too many redirects")
        } else if is_github(attempt.url()) {
            attempt.follow()
        } else {
            attempt.error("the download leads away from GitHub")
        }
    });
    reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(15))
        .read_timeout(Duration::from_secs(45))
        .redirect(redirects)
        .user_agent(user_agent(current))
        .build()
        .map_err(|e| AetherError::Network(format!("cannot create HTTP client: {e}")))
}

fn broken_off(error: reqwest::Error) -> AetherError {
    if error.is_connect() || error.is_timeout() {
        message("The download broke off. Check your internet connection and try again.")
    } else {
        message(format!("The download failed: {error}"))
    }
}

async fn open(
    client: &reqwest::Client,
    url: &str,
    limit: u64,
) -> Result<reqwest::Response, AetherError> {
    let response = client.get(url).send().await.map_err(broken_off)?;
    if !response.status().is_success() {
        return Err(message(format!(
            "GitHub answered the download with {}. Try again later.",
            response.status()
        )));
    }
    if response.content_length().is_some_and(|size| size > limit) {
        return Err(message("The download is larger than an update can be."));
    }
    Ok(response)
}

/// Download the package of `release` for this copy into `folder` and check
/// it. `progress` hears about the bytes that arrived and the size.
pub async fn download(
    release: &GithubRelease,
    package: Package,
    current: &str,
    folder: &Path,
    progress: impl FnMut(u64, u64),
) -> Result<ReadyUpdate, AetherError> {
    let version = Version::parse(&release.tag_name)?;
    if version <= Version::parse(current)? {
        return Err(message("You already have the newest version."));
    }
    let asset = package.pick(&release.assets).ok_or_else(|| {
        message("This release has no package for your computer yet. Try again later.")
    })?;
    let sums = release
        .assets
        .iter()
        .find(|a| a.name == SUMS_FILE && is_release_file(a))
        .ok_or_else(|| message("This release has no checksums yet. Try again later."))?;

    let client = client(current)?;
    let text = open(&client, &sums.browser_download_url, MAX_SUMS_BYTES)
        .await?
        .text()
        .await
        .map_err(broken_off)?;
    let sum = sum_of(&text, &asset.name)
        .ok_or_else(|| message("This release has no checksum for your package."))?;
    let file = fetch(
        &client,
        &asset.browser_download_url,
        &asset.name,
        &sum,
        folder,
        progress,
    )
    .await?;
    Ok(ReadyUpdate {
        version: version.to_string(),
        package,
        file,
        sum,
    })
}

/// Stream `url` into `folder/name`; the file only gets its name once `sum` fits.
async fn fetch(
    client: &reqwest::Client,
    url: &str,
    name: &str,
    sum: &str,
    folder: &Path,
    mut progress: impl FnMut(u64, u64),
) -> Result<PathBuf, AetherError> {
    use std::io::Write;
    // Earlier downloads are of no use any more.
    let _ = std::fs::remove_dir_all(folder);
    std::fs::create_dir_all(folder)?;
    let mut response = open(client, url, MAX_PACKAGE_BYTES).await?;
    let total = response.content_length().unwrap_or(0);
    let part = folder.join(format!("{name}.part"));
    let mut out = std::fs::File::create(&part)?;
    let mut hash = Sha256::new();
    let mut received = 0u64;
    let mut told = Instant::now();
    progress(0, total);
    while let Some(chunk) = response.chunk().await.map_err(broken_off)? {
        received += chunk.len() as u64;
        if received > MAX_PACKAGE_BYTES {
            return Err(message("The download is larger than an update can be."));
        }
        hash.update(&chunk);
        out.write_all(&chunk)?;
        if told.elapsed() >= PROGRESS_EVERY {
            told = Instant::now();
            progress(received, total.max(received));
        }
    }
    out.sync_all()?;
    drop(out);
    if hex::encode(hash.finalize()) != sum {
        let _ = std::fs::remove_dir_all(folder);
        return Err(message(
            "The downloaded file is not the one that was published, so it was deleted. Try again.",
        ));
    }
    progress(received, received);
    let file = folder.join(name);
    std::fs::rename(&part, &file)?;
    Ok(file)
}

fn sum_of_file(path: &Path) -> std::io::Result<String> {
    let mut hash = Sha256::new();
    std::io::copy(&mut std::fs::File::open(path)?, &mut hash)?;
    Ok(hex::encode(hash.finalize()))
}

/// What the app does right after [`ReadyUpdate::install`].
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Next {
    /// Quit; the installer that was started opens the new version.
    Quit,
    /// Start again: the new version is in place already.
    Restart,
}

impl ReadyUpdate {
    /// Put the new version in place, or start the installer that does.
    pub fn install(&self) -> Result<Next, AetherError> {
        // The file lay on the disk for a while: check it once more.
        if sum_of_file(&self.file).ok().as_deref() != Some(self.sum.as_str()) {
            return Err(message(
                "The downloaded update has changed. Download it again.",
            ));
        }
        match &self.package {
            Package::Setup => {
                // Show only the progress, start the app again, keep its shortcuts.
                std::process::Command::new(&self.file)
                    .args(["/P", "/R", "/UPDATE"])
                    .spawn()
                    .map_err(not_started)?;
                Ok(Next::Quit)
            }
            Package::Msi => {
                let root = std::env::var_os("SYSTEMROOT").unwrap_or_else(|| "C:\\Windows".into());
                std::process::Command::new(Path::new(&root).join("System32").join("msiexec.exe"))
                    .arg("/i")
                    .arg(&self.file)
                    .args(["/passive", "/norestart", "AUTOLAUNCHAPP=True"])
                    .spawn()
                    .map_err(not_started)?;
                Ok(Next::Quit)
            }
            Package::MacApp(app) => replace_app(&self.file, app).map(|()| Next::Restart),
            Package::AppImage(target) => replace_file(&self.file, target).map(|()| Next::Restart),
        }
    }
}

fn not_started(error: std::io::Error) -> AetherError {
    message(format!("The installer could not be started: {error}"))
}

fn no_access(place: &Path, error: &std::io::Error) -> AetherError {
    message(format!(
        "AETHER may not change {} ({error}). Install the new version from the release page.",
        place.display()
    ))
}

/// Swap an AppImage. The running one stays readable until it ends.
fn replace_file(new: &Path, target: &Path) -> Result<(), AetherError> {
    let place = target.parent().unwrap_or(target);
    let beside = target.with_extension("update");
    let swapped = std::fs::copy(new, &beside).and_then(|_| {
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(&beside, std::fs::Permissions::from_mode(0o755))?;
        }
        std::fs::rename(&beside, target)
    });
    swapped.map_err(|error| {
        let _ = std::fs::remove_file(&beside);
        no_access(place, &error)
    })
}

/// Swap a macOS `.app` folder for the one in `archive`. The old one is only
/// given up once the new one stands in its place.
fn replace_app(archive: &Path, app: &Path) -> Result<(), AetherError> {
    let place = app.parent().unwrap_or(app);
    // Beside the app, so both renames stay on one disk.
    let work = place.join(format!(".aether-update-{}", std::process::id()));
    std::fs::create_dir(&work).map_err(|error| no_access(place, &error))?;
    let result = swap_app(archive, app, &work);
    let _ = std::fs::remove_dir_all(&work);
    result
}

fn swap_app(archive: &Path, app: &Path, work: &Path) -> Result<(), AetherError> {
    let broken = || message("The downloaded update cannot be opened. Try again.");
    let unpacked = std::process::Command::new("tar")
        .arg("-xzf")
        .arg(archive)
        .arg("-C")
        .arg(work)
        .status();
    if !unpacked.is_ok_and(|status| status.success()) {
        return Err(broken());
    }
    let new = std::fs::read_dir(work)?
        .flatten()
        .map(|entry| entry.path())
        .find(|p| p.extension().is_some_and(|e| e == "app") && p.join("Contents/MacOS").is_dir())
        .ok_or_else(broken)?;
    #[cfg(target_os = "macos")]
    {
        let whole = std::process::Command::new("/usr/bin/codesign")
            .args(["--verify", "--deep", "--strict"])
            .arg(&new)
            .status();
        if !whole.is_ok_and(|status| status.success()) {
            return Err(broken());
        }
    }
    let old = work.join("old");
    std::fs::rename(app, &old).map_err(|error| no_access(app, &error))?;
    if let Err(error) = std::fs::rename(&new, app) {
        // Back to how it was.
        let _ = std::fs::rename(&old, app);
        return Err(no_access(app, &error));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Read, Write};
    use std::net::TcpListener;

    fn asset(name: &str) -> ReleaseAsset {
        ReleaseAsset {
            name: name.to_owned(),
            browser_download_url: format!("{DOWNLOAD_PREFIX}v9.0.0/{name}"),
        }
    }

    /// The files of a real release.
    fn assets() -> Vec<ReleaseAsset> {
        [
            "AETHER-OS-0.4.2-1.x86_64.rpm",
            "AETHER-OS_0.4.2_amd64.AppImage",
            "AETHER-OS_0.4.2_amd64.deb",
            "AETHER-OS_0.4.2_universal.dmg",
            "AETHER-OS_0.4.2_x64-setup.exe",
            "AETHER-OS_0.4.2_x64_en-US.msi",
            "AETHER-OS_universal.app.tar.gz",
            "SHA256SUMS.txt",
        ]
        .map(asset)
        .to_vec()
    }

    #[test]
    fn finds_the_file_for_every_way_to_install() {
        let assets = assets();
        let name = |p: Package| p.pick(&assets).map(|a| a.name.clone());
        assert_eq!(
            name(Package::Setup).as_deref(),
            Some("AETHER-OS_0.4.2_x64-setup.exe")
        );
        assert_eq!(
            name(Package::Msi).as_deref(),
            Some("AETHER-OS_0.4.2_x64_en-US.msi")
        );
        assert_eq!(
            name(Package::MacApp("/Applications/AETHER-OS.app".into())).as_deref(),
            Some("AETHER-OS_universal.app.tar.gz")
        );
        #[cfg(target_arch = "x86_64")]
        assert_eq!(
            name(Package::AppImage("/home/a/AETHER.AppImage".into())).as_deref(),
            Some("AETHER-OS_0.4.2_amd64.AppImage")
        );
    }

    #[test]
    fn takes_files_only_from_the_projects_releases() {
        for (name, url) in [
            ("a_x64-setup.exe", "https://evil.example/a_x64-setup.exe"),
            (
                "a_x64-setup.exe",
                "http://github.com/EkexDon/AETHER-OS/releases/download/v1/a_x64-setup.exe",
            ),
            (
                "a_x64-setup.exe",
                "https://github.com/other/AETHER-OS/releases/download/v1/a_x64-setup.exe",
            ),
            (
                "a_x64-setup.exe",
                "https://github.com/EkexDon/AETHER-OS/releases/download/v1/b.exe",
            ),
            (
                "../a_x64-setup.exe",
                "https://github.com/EkexDon/AETHER-OS/releases/download/v1/../a_x64-setup.exe",
            ),
        ] {
            let asset = ReleaseAsset {
                name: name.into(),
                browser_download_url: url.into(),
            };
            assert!(Package::Setup.pick(&[asset]).is_none(), "{name} {url}");
        }
        for (url, ok) in [
            ("https://release-assets.githubusercontent.com/x", true),
            ("https://github.com/x", true),
            ("http://github.com/x", false),
            ("https://githubusercontent.com.evil.example/x", false),
            ("https://evilgithub.com/x", false),
        ] {
            assert_eq!(is_github(&url::Url::parse(url).unwrap()), ok, "{url}");
        }
    }

    #[test]
    fn knows_how_this_copy_was_installed() {
        let dir = tempfile::tempdir().expect("dir");
        let exe = dir.path().join("aether-core.exe");
        let programs = [PathBuf::from("/Program Files")];
        let windows = |exe: &Path| Package::of("windows", exe, None, &programs);
        assert_eq!(windows(&exe), None, "built from source");
        std::fs::write(dir.path().join("uninstall.exe"), "").unwrap();
        assert_eq!(windows(&exe), Some(Package::Setup));
        assert_eq!(
            windows(Path::new("/Program Files/AETHER-OS/aether-core.exe")),
            Some(Package::Msi)
        );

        let mac = |exe: &str| Package::of("macos", Path::new(exe), None, &[]);
        assert_eq!(
            mac("/Applications/AETHER-OS.app/Contents/MacOS/aether-core"),
            Some(Package::MacApp("/Applications/AETHER-OS.app".into()))
        );
        assert_eq!(
            mac("/Volumes/AETHER-OS/AETHER-OS.app/Contents/MacOS/aether-core"),
            None
        );
        assert_eq!(mac("/private/var/folders/x/AppTranslocation/1/d/AETHER-OS.app/Contents/MacOS/aether-core"), None);
        assert_eq!(
            mac("/Users/a/AETHER-OS/src-tauri/target/debug/aether-core"),
            None
        );

        let image = dir.path().join("AETHER.AppImage");
        let linux = |image: Option<PathBuf>| {
            Package::of("linux", Path::new("/usr/bin/aether-core"), image, &[])
        };
        assert_eq!(linux(None), None, "a system package");
        assert_eq!(linux(Some(image.clone())), None);
        std::fs::write(&image, "").unwrap();
        assert_eq!(linux(Some(image.clone())), Some(Package::AppImage(image)));
    }

    #[test]
    fn reads_checksums() {
        let sum = "ab".repeat(32);
        let sums = format!(
            "{}  other.exe\n{sum}  my.exe\n{sum} *star.exe\nshort  bad.exe\n",
            "00".repeat(32)
        );
        assert_eq!(sum_of(&sums, "my.exe"), Some(sum.clone()));
        assert_eq!(sum_of(&sums, "star.exe"), Some(sum));
        assert_eq!(sum_of(&sums, "bad.exe"), None);
        assert_eq!(sum_of(&sums, "y.exe"), None);
    }

    fn serve(body: Vec<u8>, claimed: usize) -> String {
        let listener = TcpListener::bind("127.0.0.1:0").expect("bind");
        let url = format!("http://{}/file", listener.local_addr().expect("addr"));
        std::thread::spawn(move || {
            let (mut socket, _) = listener.accept().expect("accept");
            let _ = socket.read(&mut [0u8; 4096]);
            let _ = socket.write_all(
                format!(
                    "HTTP/1.1 200 OK\r\ncontent-length: {claimed}\r\nconnection: close\r\n\r\n"
                )
                .as_bytes(),
            );
            let _ = socket.write_all(&body);
        });
        url
    }

    async fn get(
        url: &str,
        sum: &str,
        folder: &Path,
    ) -> (Result<PathBuf, AetherError>, Vec<(u64, u64)>) {
        let mut seen = Vec::new();
        let result = fetch(
            &reqwest::Client::new(),
            url,
            "a.bin",
            sum,
            folder,
            |r, t| seen.push((r, t)),
        )
        .await;
        (result, seen)
    }

    #[tokio::test]
    async fn keeps_a_download_only_when_its_checksum_fits() {
        let dir = tempfile::tempdir().expect("dir");
        let folder = dir.path().join("updates");
        std::fs::create_dir_all(&folder).unwrap();
        std::fs::write(folder.join("old.exe"), "old").unwrap();
        let body = vec![7u8; 300_000];
        let sum = hex::encode(Sha256::digest(&body));

        let (file, seen) = get(&serve(body.clone(), body.len()), &sum, &folder).await;
        let file = file.expect("download");
        assert_eq!(std::fs::read(&file).unwrap(), body);
        assert_eq!(
            std::fs::read_dir(&folder).unwrap().count(),
            1,
            "older downloads are gone"
        );
        assert_eq!(seen.first(), Some(&(0, 300_000)));
        assert_eq!(seen.last(), Some(&(300_000, 300_000)));

        let (wrong, _) = get(&serve(body.clone(), body.len()), &"0".repeat(64), &folder).await;
        assert!(wrong
            .unwrap_err()
            .to_string()
            .contains("not the one that was published"));
        assert!(!folder.exists(), "nothing is left of it");

        // The connection ends too early.
        let (short, _) = get(&serve(body[..1000].to_vec(), body.len()), &sum, &folder).await;
        assert!(short.is_err());
        assert!(!folder.join("a.bin").exists());
        // Far too large.
        let (large, _) = get(
            &serve(vec![1], MAX_PACKAGE_BYTES as usize + 1),
            &sum,
            &folder,
        )
        .await;
        assert!(large.unwrap_err().to_string().contains("larger than"));
    }

    fn release(tag: &str, assets: Vec<ReleaseAsset>) -> GithubRelease {
        GithubRelease {
            tag_name: tag.into(),
            html_url: None,
            body: None,
            published_at: None,
            assets,
        }
    }

    #[tokio::test]
    async fn never_goes_back_and_needs_checksums() {
        let dir = tempfile::tempdir().expect("dir");
        let get = |release: GithubRelease| {
            let folder = dir.path().join("u");
            async move {
                download(&release, Package::Setup, "0.4.2", &folder, |_, _| {})
                    .await
                    .unwrap_err()
                    .to_string()
            }
        };
        assert!(get(release("v0.4.2", assets()))
            .await
            .contains("newest version"));
        assert!(get(release("v0.4.1", assets()))
            .await
            .contains("newest version"));
        assert!(get(release("v0.5.0", vec![])).await.contains("no package"));
        assert!(get(release("v0.5.0", vec![asset("a_x64-setup.exe")]))
            .await
            .contains("no checksums"));
    }

    #[test]
    fn a_file_changed_after_the_check_is_not_installed() {
        let dir = tempfile::tempdir().expect("dir");
        let (file, target) = (dir.path().join("new"), dir.path().join("AETHER.AppImage"));
        std::fs::write(&file, "new").unwrap();
        std::fs::write(&target, "old").unwrap();
        let mut ready = ReadyUpdate {
            version: "9.0.0".into(),
            package: Package::AppImage(target.clone()),
            file: file.clone(),
            sum: sum_of_file(&file).unwrap(),
        };
        std::fs::write(&file, "something else").unwrap();
        assert!(ready.install().is_err());
        assert_eq!(std::fs::read_to_string(&target).unwrap(), "old");

        ready.sum = sum_of_file(&file).unwrap();
        assert_eq!(ready.install().expect("install"), Next::Restart);
        assert_eq!(std::fs::read_to_string(&target).unwrap(), "something else");
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(
                std::fs::metadata(&target).unwrap().permissions().mode() & 0o777,
                0o755
            );
        }
    }

    /// Everything but the restart, with the files of the newest release.
    #[tokio::test]
    #[ignore = "downloads the newest release from GitHub"]
    async fn updates_with_the_real_release() {
        let dir = tempfile::tempdir().expect("dir");
        let app = dir.path().join("Applications/AETHER-OS.app");
        std::fs::create_dir_all(app.join("Contents/MacOS")).unwrap();
        std::fs::write(app.join("Contents/MacOS/aether-core"), "old").unwrap();
        let image = dir.path().join("AETHER.AppImage");
        std::fs::write(&image, "old").unwrap();

        // CI asks GitHub with its token and passes the answer on: machines there
        // share their address, and with it the limit for anonymous questions.
        let url = match std::env::var_os("AETHER_LATEST_RELEASE") {
            Some(file) => {
                let answer = std::fs::read(file).expect("the saved answer");
                let length = answer.len();
                serve(answer, length)
            }
            None => crate::engine::updater::LATEST_RELEASE_URL.to_owned(),
        };
        let release = crate::engine::updater::latest_release(&url, "0.0.1")
            .await
            .expect("GitHub")
            .expect("a release");
        let mut packages = vec![Package::MacApp(app.clone())];
        if cfg!(target_os = "linux") {
            packages.push(Package::AppImage(image.clone()));
        }
        for package in packages {
            let mut last = (0, 0);
            let folder = dir.path().join("updates");
            let ready = download(&release, package, "0.0.1", &folder, |r, t| last = (r, t))
                .await
                .expect("download");
            println!("{} {} bytes, {}", ready.version, last.0, ready.sum);
            assert_eq!(last.0, last.1);
            assert_eq!(ready.install().expect("install"), Next::Restart);
        }
        let plist = std::fs::read_to_string(app.join("Contents/Info.plist")).expect("Info.plist");
        let version = release.tag_name.trim_start_matches('v');
        assert!(plist.contains(&format!("<string>{version}</string>")));
        assert!(
            std::fs::metadata(app.join("Contents/MacOS/aether-core"))
                .unwrap()
                .len()
                > 1_000_000
        );
        if cfg!(target_os = "linux") {
            assert!(std::fs::read(&image).unwrap().starts_with(b"\x7fELF"));
        }
    }

    #[cfg(target_os = "linux")] // macOS would ask for a real signature as well
    #[test]
    fn swaps_an_app_folder_and_keeps_the_old_one_when_that_fails() {
        let dir = tempfile::tempdir().expect("dir");
        let build = |root: &Path, text: &str| {
            let program = root.join("AETHER-OS.app/Contents/MacOS");
            std::fs::create_dir_all(&program).unwrap();
            std::fs::write(program.join("aether-core"), text).unwrap();
        };
        let (fresh, place) = (dir.path().join("fresh"), dir.path().join("Applications"));
        build(&fresh, "new");
        build(&place, "old");
        let archive = dir.path().join("AETHER-OS_universal.app.tar.gz");
        let packed = std::process::Command::new("tar")
            .arg("-czf")
            .arg(&archive)
            .arg("-C")
            .arg(&fresh)
            .arg("AETHER-OS.app")
            .status()
            .unwrap();
        assert!(packed.success());
        let app = place.join("AETHER-OS.app");
        let program = app.join("Contents/MacOS/aether-core");

        std::fs::write(dir.path().join("broken.tar.gz"), "no archive").unwrap();
        assert!(replace_app(&dir.path().join("broken.tar.gz"), &app).is_err());
        assert_eq!(std::fs::read_to_string(&program).unwrap(), "old");

        replace_app(&archive, &app).expect("swap");
        assert_eq!(std::fs::read_to_string(&program).unwrap(), "new");
        assert_eq!(
            std::fs::read_dir(&place).unwrap().count(),
            1,
            "nothing is left behind"
        );
    }
}
