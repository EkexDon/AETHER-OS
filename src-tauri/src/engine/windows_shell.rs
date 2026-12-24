//! What AETHER asks of Windows itself: the apps of the Start menu with their
//! icons, volume, Wi-Fi, staying awake and the snipping tool.
//!
//! Every call runs on a thread of its own that sets COM up and takes it down
//! again, so none of this depends on (or disturbs) the caller's thread.

use std::path::{Path, PathBuf};
use std::sync::mpsc;
use std::time::{Duration, Instant};

use windows::core::{Interface as _, HSTRING, PCWSTR, PWSTR};
use windows::Devices::Radios::{Radio, RadioAccessStatus, RadioKind, RadioState};
use windows::Win32::Foundation::{CloseHandle, SIZE};
use windows::Win32::Graphics::Gdi::{
    DeleteObject, GetDC, GetDIBits, GetObjectW, ReleaseDC, BITMAP, BITMAPINFO, BITMAPINFOHEADER,
    BI_RGB, DIB_RGB_COLORS, HBITMAP,
};
use windows::Win32::Media::Audio::Endpoints::IAudioEndpointVolume;
use windows::Win32::Media::Audio::{eMultimedia, eRender, IMMDeviceEnumerator, MMDeviceEnumerator};
use windows::Win32::Storage::FileSystem::{GetDriveTypeW, GetLogicalDrives, GetVolumeInformationW};
use windows::Win32::System::Com::{
    CoCreateInstance, CoInitializeEx, CoTaskMemFree, CoUninitialize, CLSCTX_ALL, COINIT,
    COINIT_APARTMENTTHREADED, COINIT_MULTITHREADED,
};
use windows::Win32::System::DataExchange::GetClipboardSequenceNumber;
use windows::Win32::System::Diagnostics::ToolHelp::{
    CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W, TH32CS_SNAPPROCESS,
};
use windows::Win32::System::Power::{
    SetThreadExecutionState, ES_CONTINUOUS, ES_DISPLAY_REQUIRED, ES_SYSTEM_REQUIRED,
};
use windows::Win32::UI::Shell::{
    BHID_EnumItems, FOLDERID_AppsFolder, IEnumShellItems, IShellItem, IShellItemImageFactory,
    SHCreateItemFromParsingName, SHGetKnownFolderItem, KF_FLAG_DONT_VERIFY, SIGDN,
    SIGDN_NORMALDISPLAY, SIGDN_PARENTRELATIVEPARSING, SIIGBF_BIGGERSIZEOK, SIIGBF_ICONONLY,
};

use crate::engine::error::AetherError;
use crate::engine::search_index::apps::AppEntry;
use crate::engine::system_controls::Volume;

/// Start menu entries are addressed like files of this virtual folder.
const APPS_FOLDER: &str = r"shell:AppsFolder\";
/// How long the snipping tool may stay open.
const SNIP_TIMEOUT: Duration = Duration::from_secs(90);

fn failed(e: windows::core::Error) -> AetherError {
    AetherError::Message(e.message())
}

/// Run `work` on a fresh thread with COM ready.
fn with_com<T: Send>(
    kind: COINIT,
    work: impl FnOnce() -> windows::core::Result<T> + Send,
) -> windows::core::Result<T> {
    std::thread::scope(|scope| {
        scope
            .spawn(|| {
                // SAFETY: paired with `CoUninitialize` on this same thread;
                // everything `work` created is dropped before that.
                unsafe { CoInitializeEx(None, kind).ok()? };
                let result = work();
                unsafe { CoUninitialize() };
                result
            })
            .join()
            .unwrap_or_else(|_| {
                Err(windows::core::Error::from(
                    windows::Win32::Foundation::E_FAIL,
                ))
            })
    })
}

fn display_name(item: &IShellItem, kind: SIGDN) -> windows::core::Result<String> {
    // SAFETY: the string belongs to us and is freed exactly once.
    unsafe {
        let text: PWSTR = item.GetDisplayName(kind)?;
        let out = text.to_string().unwrap_or_default();
        CoTaskMemFree(Some(text.0 as *const _));
        Ok(out)
    }
}

/// Entries of the Start menu that are no programs.
fn is_app(name: &str, id: &str) -> bool {
    let name = name.to_lowercase();
    let id = id.to_lowercase();
    let noise = [
        "uninstall",
        "deinstall",
        "readme",
        "read me",
        "liesmich",
        "license",
        "lizenz",
        "release notes",
        "documentation",
        "dokumentation",
        "website",
        "web site",
    ];
    !name.is_empty()
        && !id.starts_with("http")
        && ![".url", ".chm", ".txt", ".pdf", ".html", ".htm"]
            .iter()
            .any(|ending| id.ends_with(ending))
        && !noise.iter().any(|word| name.contains(word))
}

/// Everything the Start menu can start, by name.
pub fn installed_apps() -> Vec<AppEntry> {
    let found = with_com(COINIT_APARTMENTTHREADED, || {
        let mut apps = Vec::new();
        // SAFETY: plain COM calls on interfaces owned by this scope.
        unsafe {
            let folder: IShellItem =
                SHGetKnownFolderItem(&FOLDERID_AppsFolder, KF_FLAG_DONT_VERIFY, None)?;
            let items: IEnumShellItems = folder.BindToHandler(None, &BHID_EnumItems)?;
            loop {
                let mut next = [None];
                let mut got = 0u32;
                if items.Next(&mut next, Some(&mut got)).is_err() || got == 0 {
                    break;
                }
                let Some(item) = next[0].take() else { break };
                let (Ok(name), Ok(id)) = (
                    display_name(&item, SIGDN_NORMALDISPLAY),
                    display_name(&item, SIGDN_PARENTRELATIVEPARSING),
                ) else {
                    continue;
                };
                if is_app(&name, &id) {
                    apps.push(AppEntry {
                        name,
                        path: format!("{APPS_FOLDER}{id}"),
                        bundle_id: Some(id),
                    });
                }
            }
        }
        Ok(apps)
    });
    let mut apps = found.unwrap_or_default();
    apps.sort_by_cached_key(|a| a.name.to_lowercase());
    apps.dedup_by(|a, b| a.path == b.path);
    apps
}

/// The drives with something in them, `C:\\` first.
pub fn drives() -> Vec<PathBuf> {
    // As in `winbase.h`; the crate keeps them in a feature of its own.
    const REMOVABLE: u32 = 2;
    const FIXED: u32 = 3;
    const REMOTE: u32 = 4;
    const CDROM: u32 = 5;
    // SAFETY: only asks for a bit per letter.
    let letters = unsafe { GetLogicalDrives() };
    ('A'..='Z')
        .enumerate()
        .filter(|(i, _)| letters & (1 << i) != 0)
        .map(|(_, letter)| PathBuf::from(format!("{letter}:\\")))
        .filter(|drive| {
            let root = HSTRING::from(drive.as_os_str());
            // SAFETY: a valid, terminated string that outlives the call.
            match unsafe { GetDriveTypeW(PCWSTR(root.as_ptr())) } {
                // Asking an absent network drive for more takes forever.
                FIXED | REMOTE => true,
                REMOVABLE | CDROM => drive.is_dir(),
                _ => false,
            }
        })
        .collect()
}

/// What people call a drive: `Data (D:)`.
pub fn drive_name(drive: &Path) -> String {
    let letter = drive.to_string_lossy();
    let letter = letter.trim_end_matches(['\\', '/']);
    let root = HSTRING::from(format!("{letter}\\"));
    let mut label = [0u16; 64];
    // SAFETY: the string outlives the call; the label is written in bounds.
    let known = unsafe {
        GetVolumeInformationW(
            PCWSTR(root.as_ptr()),
            Some(&mut label),
            None,
            None,
            None,
            None,
        )
    };
    let end = label.iter().position(|c| *c == 0).unwrap_or(label.len());
    let label = String::from_utf16_lossy(&label[..end]);
    if known.is_ok() && !label.trim().is_empty() {
        format!("{} ({letter})", label.trim())
    } else {
        format!("Drive {letter}")
    }
}

/// Whether the shell `pid` has started a program that still runs.
pub fn runs_something(pid: u32) -> bool {
    let mut entry = PROCESSENTRY32W {
        dwSize: std::mem::size_of::<PROCESSENTRY32W>() as u32,
        ..Default::default()
    };
    // SAFETY: the snapshot is ours and closed once; `entry` has its size set.
    unsafe {
        let Ok(processes) = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) else {
            return false;
        };
        let mut found = false;
        let mut more = Process32FirstW(processes, &mut entry).is_ok();
        while more && !found {
            // The console itself hangs below the shell as well.
            let end = entry.szExeFile.iter().position(|c| *c == 0).unwrap_or(0);
            let name = String::from_utf16_lossy(&entry.szExeFile[..end]);
            found = entry.th32ParentProcessID == pid && !name.eq_ignore_ascii_case("conhost.exe");
            more = Process32NextW(processes, &mut entry).is_ok();
        }
        let _ = CloseHandle(processes);
        found
    }
}

/// Start an entry of [`installed_apps`].
pub fn launch_app(path: &str) -> Result<(), AetherError> {
    if !path.starts_with(APPS_FOLDER) {
        return Err(AetherError::InvalidInput(format!("not an app: {path}")));
    }
    // Explorer starts it like a click in the Start menu. Its exit code says
    // nothing, so only a failure to start Explorer itself is an error.
    std::process::Command::new("explorer.exe")
        .arg(path)
        .spawn()?;
    Ok(())
}

/// The icon of an entry of [`installed_apps`] as PNG.
pub fn app_icon(path: &str, size: i32) -> Option<Vec<u8>> {
    if !path.starts_with(APPS_FOLDER) {
        return None;
    }
    let name = HSTRING::from(path);
    let (width, height, pixels) = with_com(COINIT_APARTMENTTHREADED, || {
        // SAFETY: the bitmap is ours and deleted after its pixels are copied.
        unsafe {
            let item: IShellItem = SHCreateItemFromParsingName(PCWSTR(name.as_ptr()), None)?;
            let factory: IShellItemImageFactory = item.cast()?;
            let bitmap = factory.GetImage(
                SIZE { cx: size, cy: size },
                SIIGBF_ICONONLY | SIIGBF_BIGGERSIZEOK,
            )?;
            let pixels = bitmap_pixels(bitmap);
            let _ = DeleteObject(bitmap.into());
            pixels.ok_or_else(|| windows::core::Error::from(windows::Win32::Foundation::E_FAIL))
        }
    })
    .ok()?;
    png(width, height, &to_rgba(pixels))
}

/// The pixels of a bitmap: width, height, BGRA from the top row down.
///
/// # Safety
/// `bitmap` must be a valid bitmap handle.
unsafe fn bitmap_pixels(bitmap: HBITMAP) -> Option<(u32, u32, Vec<u8>)> {
    let mut info = BITMAP::default();
    let read = GetObjectW(
        bitmap.into(),
        std::mem::size_of::<BITMAP>() as i32,
        Some(&mut info as *mut _ as *mut _),
    );
    let (width, height) = (info.bmWidth, info.bmHeight.abs());
    if read == 0 || !(1..=1024).contains(&width) || !(1..=1024).contains(&height) {
        return None;
    }
    let mut pixels = vec![0u8; width as usize * height as usize * 4];
    let mut header = BITMAPINFO {
        bmiHeader: BITMAPINFOHEADER {
            biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
            biWidth: width,
            // Negative: the first row is the top one.
            biHeight: -height,
            biPlanes: 1,
            biBitCount: 32,
            biCompression: BI_RGB.0,
            ..Default::default()
        },
        ..Default::default()
    };
    let screen = GetDC(None);
    let rows = GetDIBits(
        screen,
        bitmap,
        0,
        height as u32,
        Some(pixels.as_mut_ptr() as *mut _),
        &mut header,
        DIB_RGB_COLORS,
    );
    ReleaseDC(None, screen);
    (rows == height).then_some((width as u32, height as u32, pixels))
}

/// BGRA with colors multiplied by alpha → RGBA without.
fn to_rgba(mut pixels: Vec<u8>) -> Vec<u8> {
    // Old icons have no alpha at all; they are solid.
    let solid = pixels.as_chunks::<4>().0.iter().all(|p| p[3] == 0);
    for p in pixels.as_chunks_mut::<4>().0 {
        p.swap(0, 2);
        if solid {
            p[3] = 255;
        } else if p[3] > 0 && p[3] < 255 {
            let alpha = p[3] as u32;
            for c in &mut p[..3] {
                *c = (*c as u32 * 255 / alpha).min(255) as u8;
            }
        }
    }
    pixels
}

fn png(width: u32, height: u32, rgba: &[u8]) -> Option<Vec<u8>> {
    let mut out = Vec::new();
    let mut encoder = png::Encoder::new(&mut out, width, height);
    encoder.set_color(png::ColorType::Rgba);
    encoder.set_depth(png::BitDepth::Eight);
    let mut writer = encoder.write_header().ok()?;
    writer.write_image_data(rgba).ok()?;
    writer.finish().ok()?;
    Some(out)
}

/// Do something with the volume of the usual loudspeaker.
fn with_speaker<T: Send>(
    work: impl FnOnce(&IAudioEndpointVolume) -> windows::core::Result<T> + Send,
) -> windows::core::Result<T> {
    with_com(COINIT_MULTITHREADED, || {
        // SAFETY: plain COM calls on interfaces owned by this scope.
        let speaker: IAudioEndpointVolume = unsafe {
            let devices: IMMDeviceEnumerator =
                CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)?;
            devices
                .GetDefaultAudioEndpoint(eRender, eMultimedia)?
                .Activate(CLSCTX_ALL, None)?
        };
        work(&speaker)
    })
}

/// The volume; `None` without a loudspeaker.
pub fn volume() -> Option<Volume> {
    with_speaker(|speaker| {
        // SAFETY: plain COM calls on a live interface.
        let (level, muted) = unsafe {
            (
                speaker.GetMasterVolumeLevelScalar()?,
                speaker.GetMute()?.as_bool(),
            )
        };
        Ok(Volume {
            level: (level * 100.0).round().clamp(0.0, 100.0) as u8,
            muted,
        })
    })
    .ok()
}

pub fn set_volume(level: u8, muted: bool) -> Result<(), AetherError> {
    with_speaker(|speaker| {
        // SAFETY: plain COM calls on a live interface; no event context.
        unsafe {
            speaker
                .SetMasterVolumeLevelScalar(f32::from(level.min(100)) / 100.0, std::ptr::null())?;
            speaker.SetMute(muted, std::ptr::null())
        }
    })
    .map_err(failed)
}

fn wifi_radio() -> windows::core::Result<Option<Radio>> {
    for radio in Radio::GetRadiosAsync()?.get()? {
        if radio.Kind()? == RadioKind::WiFi {
            return Ok(Some(radio));
        }
    }
    Ok(None)
}

/// Whether Wi-Fi is on; `None` without a Wi-Fi adapter.
pub fn wifi() -> Option<bool> {
    with_com(COINIT_MULTITHREADED, || {
        wifi_radio()?
            .map(|radio| Ok(radio.State()? == RadioState::On))
            .transpose()
    })
    .ok()
    .flatten()
}

pub fn set_wifi(on: bool) -> Result<(), AetherError> {
    let done = with_com(COINIT_MULTITHREADED, || {
        if Radio::RequestAccessAsync()?.get()? != RadioAccessStatus::Allowed {
            return Ok(false);
        }
        let Some(radio) = wifi_radio()? else {
            return Ok(false);
        };
        let state = if on { RadioState::On } else { RadioState::Off };
        Ok(radio.SetStateAsync(state)?.get()? == RadioAccessStatus::Allowed)
    })
    .map_err(failed)?;
    if done {
        Ok(())
    } else {
        Err(AetherError::Message(
            "Windows did not let AETHER switch Wi-Fi.".to_owned(),
        ))
    }
}

/// Keeps the computer awake until it is dropped. Windows ties the wish to
/// the thread that made it, so one waits for as long as it holds.
pub struct Awake {
    stop: mpsc::Sender<()>,
}

impl Awake {
    pub fn start() -> Result<Self, AetherError> {
        let (stop, stopped) = mpsc::channel::<()>();
        let (tell, told) = mpsc::channel();
        std::thread::Builder::new()
            .name("stay-awake".to_owned())
            .spawn(move || {
                // SAFETY: only sets flags of this very thread.
                let before = unsafe {
                    SetThreadExecutionState(
                        ES_CONTINUOUS | ES_SYSTEM_REQUIRED | ES_DISPLAY_REQUIRED,
                    )
                };
                let _ = tell.send(before.0 != 0);
                // Ends when the sender is dropped.
                let _ = stopped.recv();
                unsafe { SetThreadExecutionState(ES_CONTINUOUS) };
            })?;
        match told.recv() {
            Ok(true) => Ok(Self { stop }),
            _ => Err(AetherError::Message(
                "Windows did not agree to stay awake.".to_owned(),
            )),
        }
    }
}

impl Drop for Awake {
    fn drop(&mut self) {
        let _ = self.stop.send(());
    }
}

/// Let the person pick a part of the screen with Windows' own snipping tool
/// and save it as `target`. `None` when nothing was picked.
pub fn screenshot(target: &Path) -> Result<Option<PathBuf>, AetherError> {
    // SAFETY: reads a counter.
    let before = unsafe { GetClipboardSequenceNumber() };
    std::process::Command::new("explorer.exe")
        .arg("ms-screenclip:")
        .spawn()?;
    // The tool answers through the clipboard only.
    let started = Instant::now();
    while started.elapsed() < SNIP_TIMEOUT {
        std::thread::sleep(Duration::from_millis(250));
        if unsafe { GetClipboardSequenceNumber() } == before {
            continue;
        }
        let picture = arboard::Clipboard::new().and_then(|mut c| c.get_image());
        let Ok(picture) = picture else { continue };
        let bytes = png(picture.width as u32, picture.height as u32, &picture.bytes)
            .ok_or_else(|| AetherError::Message("The picture could not be saved.".to_owned()))?;
        std::fs::write(target, bytes)?;
        return Ok(Some(target.to_owned()));
    }
    Ok(None)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn leaves_out_what_is_no_program() {
        assert!(is_app("Visual Studio Code", "Microsoft.VisualStudioCode"));
        assert!(is_app(
            "Rechner",
            "Microsoft.WindowsCalculator_8wekyb3d8bbwe!App"
        ));
        assert!(!is_app("Uninstall Foo", "Foo.Uninstall"));
        assert!(!is_app("Foo im Web", "https://foo.example"));
        assert!(!is_app("Handbuch", r"{6D809377}\Foo\manual.pdf"));
    }

    #[test]
    fn turns_bitmap_pixels_into_png_colors() {
        // Half-transparent red, premultiplied, in BGRA.
        assert_eq!(to_rgba(vec![0, 0, 128, 128]), [255, 0, 0, 128]);
        assert_eq!(to_rgba(vec![1, 2, 3, 255]), [3, 2, 1, 255]);
        // No alpha anywhere: an old, solid icon.
        assert_eq!(to_rgba(vec![1, 2, 3, 0]), [3, 2, 1, 255]);
        assert!(png(1, 1, &[1, 2, 3, 4])
            .expect("png")
            .starts_with(b"\x89PNG"));
    }

    /// Runs on a real Windows (CI): the Start menu is never empty there.
    #[test]
    #[ignore = "needs a real Windows desktop"]
    fn finds_apps_with_icons() {
        let apps = installed_apps();
        println!("{} apps", apps.len());
        for app in apps.iter().take(12) {
            println!("  {} · {}", app.name, app.path);
        }
        assert!(!apps.is_empty());
        let icons = apps.iter().filter_map(|a| app_icon(&a.path, 96)).count();
        println!("{icons} icons");
        assert!(icons > 0);
        assert!(app_icon("C:/Windows/notepad.exe", 96).is_none());
        assert!(launch_app("C:/Windows/notepad.exe").is_err());
    }

    #[test]
    fn sees_what_a_shell_runs() {
        assert!(!runs_something(u32::MAX - 1));
        let mut child = std::process::Command::new("cmd")
            .args(["/c", "pause"])
            .stdin(std::process::Stdio::piped())
            .stdout(std::process::Stdio::null())
            .spawn()
            .expect("cmd");
        assert!(runs_something(std::process::id()));
        child.kill().expect("kill");
        child.wait().expect("wait");
    }

    #[test]
    fn lists_drives_with_names() {
        let drives = drives();
        assert!(drives.contains(&PathBuf::from("C:\\")), "{drives:?}");
        assert!(drives.iter().all(|d| drive_name(d).contains(':')));
    }

    /// Must not fail where there is no sound card or Wi-Fi.
    #[test]
    #[ignore = "needs a real Windows desktop"]
    fn asks_for_switches_without_trouble() {
        println!("volume {:?} wifi {:?}", volume(), wifi());
        if let Some(now) = volume() {
            set_volume(30, false).expect("set");
            assert_eq!(volume().map(|v| v.level), Some(30));
            set_volume(now.level, now.muted).expect("back");
        }
        let awake = Awake::start().expect("awake");
        let requests = std::process::Command::new("powercfg")
            .arg("/requests")
            .output()
            .map(|o| String::from_utf8_lossy(&o.stdout).into_owned())
            .unwrap_or_default();
        println!("{requests}");
        drop(awake);
    }
}
