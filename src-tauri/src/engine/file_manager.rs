//! The file manager: browse and tidy the user's own folders.
//!
//! Off until the person agrees once in a system dialog. Reachable are the
//! home folder, mounted volumes and folders added by hand — never hidden
//! folders of the home folder, the system's `Library` / `AppData`, or
//! AETHER's own data. Deleting always means the system trash.

use crate::engine::fs_guard::UiPath as _;
use std::collections::HashSet;
use std::path::{Component, Path, PathBuf};
use std::sync::Mutex;
use std::time::{Instant, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use walkdir::WalkDir;

use crate::engine::error::AetherError;
use crate::engine::fs_guard;
use crate::engine::shell_env::user_folder;

/// Entries of one folder that are listed.
const MAX_ENTRIES: usize = 5000;
const MAX_FOUND: usize = 300;
const MAX_MEDIA: usize = 1200;
/// Longest a search or collection may take before it returns what it has.
const MAX_WALK_MS: u128 = 4000;
/// Text shown in a preview.
const MAX_TEXT_BYTES: u64 = 512 * 1024;

fn say<T>(text: impl Into<String>) -> Result<T, AetherError> {
    Err(AetherError::Message(text.into()))
}

/// What a file is, as far as showing it goes.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Hash)]
#[serde(rename_all = "snake_case")]
pub enum FileKind {
    Folder,
    Image,
    Video,
    Audio,
    Pdf,
    Text,
    Archive,
    Document,
    Other,
}

/// The kind a file name stands for.
pub fn kind_of(name: &str) -> FileKind {
    let ext = Path::new(name)
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or_default()
        .to_ascii_lowercase();
    match ext.as_str() {
        "png" | "jpg" | "jpeg" | "gif" | "webp" | "avif" | "svg" | "bmp" | "ico" | "heic"
        | "tif" | "tiff" => FileKind::Image,
        "mp4" | "mov" | "m4v" | "webm" | "mkv" | "avi" => FileKind::Video,
        "mp3" | "m4a" | "aac" | "wav" | "flac" | "ogg" | "oga" | "opus" | "aiff" => FileKind::Audio,
        "pdf" => FileKind::Pdf,
        "zip" | "tar" | "gz" | "tgz" | "bz2" | "xz" | "7z" | "rar" | "dmg" | "iso" => {
            FileKind::Archive
        }
        "doc" | "docx" | "odt" | "rtf" | "pages" | "xls" | "xlsx" | "ods" | "numbers" | "ppt"
        | "pptx" | "odp" | "key" | "epub" => FileKind::Document,
        "md" | "markdown" | "txt" | "log" | "csv" | "tsv" | "json" | "jsonl" | "yaml" | "yml"
        | "toml" | "xml" | "html" | "htm" | "css" | "scss" | "js" | "jsx" | "ts" | "tsx"
        | "mjs" | "cjs" | "py" | "rs" | "go" | "java" | "kt" | "c" | "h" | "cpp" | "hpp" | "cc"
        | "cs" | "rb" | "php" | "swift" | "dart" | "hs" | "lua" | "r" | "sql" | "sh" | "zsh"
        | "bash" | "fish" | "tex" | "bib" | "ini" | "conf" | "env" | "lock" | "gitignore"
        | "vue" | "svelte" => FileKind::Text,
        _ => match name {
            "Makefile" | "Dockerfile" | "LICENSE" | "README" | ".gitignore" => FileKind::Text,
            _ => FileKind::Other,
        },
    }
}

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct FileEntry {
    pub name: String,
    pub path: String,
    pub kind: FileKind,
    pub size: u64,
    /// Seconds since the Unix epoch.
    pub modified: i64,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct Listing {
    pub path: String,
    /// The folders from the place down to this one, for the path bar.
    pub trail: Vec<Place>,
    pub entries: Vec<FileEntry>,
    pub truncated: bool,
}

/// A starting point in the sidebar.
#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct Place {
    pub name: String,
    pub path: String,
    /// `home`, `desktop`, `documents`, …, `volume`, `added` or `folder`.
    pub icon: String,
}

/// Facts about a selection.
#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct FileFacts {
    pub files: usize,
    pub folders: usize,
    pub bytes: u64,
    /// The folder is so large that counting stopped early.
    pub partial: bool,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
struct Settings {
    enabled: bool,
    #[serde(default)]
    places: Vec<String>,
}

pub struct FileManager {
    settings_path: PathBuf,
    /// AETHER's own data, never shown.
    data_dir: PathBuf,
    home: PathBuf,
    settings: Mutex<Settings>,
}

impl FileManager {
    pub fn new(data_dir: &Path, home: &Path) -> Result<Self, AetherError> {
        let dir = data_dir.join("files");
        std::fs::create_dir_all(&dir)?;
        let settings_path = dir.join("settings.json");
        let settings = std::fs::read(&settings_path)
            .ok()
            .and_then(|raw| serde_json::from_slice(&raw).ok())
            .unwrap_or_default();
        Ok(Self {
            settings_path,
            data_dir: canonical(data_dir),
            home: canonical(home),
            settings: Mutex::new(settings),
        })
    }

    fn settings(&self) -> Settings {
        self.settings
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .clone()
    }

    fn change(&self, update: impl FnOnce(&mut Settings)) -> Result<(), AetherError> {
        let mut settings = self.settings.lock().unwrap_or_else(|e| e.into_inner());
        let mut next = settings.clone();
        update(&mut next);
        let raw = serde_json::to_vec_pretty(&next)
            .map_err(|e| AetherError::Message(format!("The setting cannot be saved: {e}")))?;
        std::fs::write(&self.settings_path, raw)?;
        *settings = next;
        Ok(())
    }

    /// Whether the person agreed to file access.
    pub fn enabled(&self) -> bool {
        self.settings().enabled
    }

    pub fn set_enabled(&self, enabled: bool) -> Result<(), AetherError> {
        self.change(|s| s.enabled = enabled)
    }

    /// Hidden folders of the home folder and the system's own ones in it:
    /// keys, passwords and app data live there.
    fn is_private(&self, path: &Path) -> bool {
        // The system's own folders on the drives of Windows.
        if cfg!(windows) && path.parent().is_some() && fs_guard::is_system_location(path) {
            return true;
        }
        if path.starts_with(&self.data_dir) {
            return true;
        }
        let Ok(inside) = path.strip_prefix(&self.home) else {
            return false;
        };
        // iCloud Drive is a normal folder to people, wherever macOS keeps it.
        if inside.starts_with("Library/Mobile Documents/com~apple~CloudDocs") {
            return false;
        }
        match inside.components().next() {
            Some(Component::Normal(first)) => {
                let first = first.to_string_lossy();
                first.starts_with('.') || first == "Library" || first == "AppData"
            }
            _ => false,
        }
    }

    #[cfg(windows)]
    fn volumes(&self) -> Vec<PathBuf> {
        crate::engine::windows_shell::drives()
    }

    #[cfg(not(windows))]
    fn volumes(&self) -> Vec<PathBuf> {
        let roots: &[&str] = if cfg!(target_os = "macos") {
            &["/Volumes"]
        } else {
            &["/media", "/run/media"]
        };
        roots
            .iter()
            .filter_map(|r| std::fs::read_dir(r).ok())
            .flat_map(|dir| dir.filter_map(|e| e.ok()).map(|e| e.path()))
            // The system volume shows up here as a link to `/`.
            .filter(|p| {
                p.is_dir()
                    && crate::engine::fs_guard::canonicalize(p).is_ok_and(|c| c.parent().is_some())
            })
            .collect()
    }

    /// An existing path the person may work with, with links resolved.
    pub fn resolve(&self, path: &str) -> Result<PathBuf, AetherError> {
        if !self.enabled() {
            return say("File access is switched off.");
        }
        let path = Path::new(path);
        if !path.is_absolute() {
            return Err(AetherError::InvalidInput("not an absolute path".into()));
        }
        let Ok(real) = crate::engine::fs_guard::canonicalize(path) else {
            return say(format!(
                "“{}” is not there any more.",
                file_name(path).unwrap_or_default()
            ));
        };
        let reachable = real.starts_with(&self.home)
            || self
                .settings()
                .places
                .iter()
                .any(|p| real.starts_with(canonical(Path::new(p))))
            || self.volumes().iter().any(|v| real.starts_with(v));
        if !reachable || self.is_private(&real) {
            return say("This folder is off limits for AETHER.");
        }
        Ok(real)
    }

    fn folder(&self, path: &str) -> Result<PathBuf, AetherError> {
        let dir = self.resolve(path)?;
        if dir.is_dir() {
            Ok(dir)
        } else {
            say(format!(
                "“{}” is no folder.",
                file_name(&dir).unwrap_or_default()
            ))
        }
    }

    /// Something that may be renamed, moved or thrown away: not a place itself.
    fn item(&self, path: &str) -> Result<PathBuf, AetherError> {
        // The item itself, not what a link points to.
        let given = Path::new(path);
        let (Some(parent), Some(name)) = (given.parent(), given.file_name()) else {
            return Err(AetherError::InvalidInput("not a file path".into()));
        };
        let item = self.folder(&parent.to_string_lossy())?.join(name);
        if item.symlink_metadata().is_err() {
            return say(format!(
                "“{}” is not there any more.",
                name.to_string_lossy()
            ));
        }
        let fixed = self.places().iter().any(|p| Path::new(&p.path) == item);
        if fixed || self.is_private(&item) || item == self.home {
            return say(format!(
                "“{}” has to stay where it is.",
                name.to_string_lossy()
            ));
        }
        Ok(item)
    }

    /// The sidebar: usual folders that exist, volumes and added folders.
    pub fn places(&self) -> Vec<Place> {
        let place = |name: &str, path: PathBuf, icon: &str| Place {
            name: name.to_owned(),
            path: path.ui(),
            icon: icon.to_owned(),
        };
        let mut places = vec![place("Home", self.home.clone(), "home")];
        for (name, icon) in [
            ("Desktop", "desktop"),
            ("Documents", "documents"),
            ("Downloads", "downloads"),
            ("Pictures", "pictures"),
            ("Music", "music"),
            (
                if cfg!(target_os = "macos") {
                    "Movies"
                } else {
                    "Videos"
                },
                "movies",
            ),
        ] {
            let path = user_folder(&self.home, name);
            if path.is_dir() {
                places.push(place(name, path, icon));
            }
        }
        let cloud = self
            .home
            .join("Library/Mobile Documents/com~apple~CloudDocs");
        if cloud.is_dir() {
            places.push(place("iCloud Drive", cloud, "cloud"));
        }
        for path in self.settings().places {
            let path = PathBuf::from(path);
            if path.is_dir() {
                places.push(place(
                    &file_name(&path).unwrap_or_default(),
                    path.clone(),
                    "added",
                ));
            }
        }
        for path in self.volumes() {
            places.push(place(&volume_name(&path), path.clone(), "volume"));
        }
        places
    }

    /// Add a folder outside the home folder to the sidebar.
    pub fn add_place(&self, path: &str) -> Result<(), AetherError> {
        let real = crate::engine::fs_guard::canonicalize(path)?;
        if !real.is_dir() || fs_guard::is_system_location(&real) || self.is_private(&real) {
            return say("This folder cannot be added.");
        }
        let path = real.ui();
        self.change(|s| {
            if !s.places.contains(&path) {
                s.places.push(path);
            }
        })
    }

    pub fn remove_place(&self, path: &str) -> Result<(), AetherError> {
        self.change(|s| s.places.retain(|p| p != path))
    }

    /// What is in a folder: folders first, then by name.
    pub fn list(&self, path: &str, hidden: bool) -> Result<Listing, AetherError> {
        let dir = self.folder(path)?;
        let mut entries: Vec<FileEntry> = Vec::new();
        let mut truncated = false;
        let read = std::fs::read_dir(&dir).map_err(|e| {
            if e.kind() == std::io::ErrorKind::PermissionDenied {
                AetherError::Message("The system does not let AETHER into this folder. You can allow it in the system settings under Privacy.".into())
            } else {
                AetherError::Io(e)
            }
        })?;
        for entry in read.filter_map(|e| e.ok()) {
            if entries.len() == MAX_ENTRIES {
                truncated = true;
                break;
            }
            let path = entry.path();
            let name = entry.file_name().ui();
            if (!hidden && name.starts_with('.'))
                || name == ".DS_Store"
                || name == "Icon\r"
                || (!hidden && is_marked_hidden(&entry))
                || self.is_private(&path)
            {
                continue;
            }
            if let Some(entry) = describe(&path) {
                entries.push(entry);
            }
        }
        entries.sort_by(|a, b| {
            (b.kind == FileKind::Folder)
                .cmp(&(a.kind == FileKind::Folder))
                .then_with(|| natural(&a.name).cmp(&natural(&b.name)))
        });
        Ok(Listing {
            trail: self.trail(&dir),
            path: dir.ui(),
            entries,
            truncated,
        })
    }

    /// The folders from the innermost place around `dir` down to `dir`.
    fn trail(&self, dir: &Path) -> Vec<Place> {
        let places = self.places();
        let Some(start) = places
            .iter()
            .filter(|p| dir.starts_with(&p.path))
            .max_by_key(|p| p.path.len())
        else {
            return Vec::new();
        };
        let mut trail = vec![start.clone()];
        let mut path = PathBuf::from(&start.path);
        for part in dir
            .strip_prefix(&start.path)
            .into_iter()
            .flat_map(|p| p.components())
        {
            path.push(part);
            trail.push(Place {
                name: part.as_os_str().ui(),
                path: path.ui(),
                icon: "folder".into(),
            });
        }
        trail
    }

    pub fn create_folder(&self, parent: &str, name: &str) -> Result<String, AetherError> {
        let target = self.folder(parent)?.join(valid_name(name)?);
        if target.exists() {
            return say(format!("“{}” is already there.", name.trim()));
        }
        std::fs::create_dir(&target)?;
        Ok(target.ui())
    }

    /// A new, empty file. Nothing that is already there is touched.
    pub fn create_file(&self, parent: &str, name: &str) -> Result<String, AetherError> {
        let target = self.folder(parent)?.join(valid_name(name)?);
        match std::fs::File::create_new(&target) {
            Ok(_) => Ok(target.ui()),
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {
                say(format!("“{}” is already there.", name.trim()))
            }
            Err(e) => Err(e.into()),
        }
    }

    /// Put items into one ZIP next to the first of them; resolves to its path.
    /// Links are left out, and no file is ever replaced.
    pub fn compress(&self, paths: &[String]) -> Result<String, AetherError> {
        let items: Vec<PathBuf> = paths
            .iter()
            .map(|p| self.item(p))
            .collect::<Result<_, _>>()?;
        let Some(folder) = items.first().and_then(|i| i.parent()) else {
            return Err(AetherError::InvalidInput("nothing to compress".into()));
        };
        let name = match items.as_slice() {
            [one] => format!("{}.zip", file_name(one).unwrap_or_default()),
            _ => "Archive.zip".to_owned(),
        };
        let target = free_name(folder, &name);
        let file = std::fs::File::create_new(&target)?;
        self.write_zip(file, &items).inspect_err(|_| {
            let _ = std::fs::remove_file(&target);
        })?;
        Ok(target.ui())
    }

    fn write_zip(&self, file: std::fs::File, items: &[PathBuf]) -> Result<(), AetherError> {
        let failed =
            |e: zip::result::ZipError| AetherError::Message(format!("The ZIP failed: {e}"));
        let options = zip::write::SimpleFileOptions::default().large_file(true);
        let mut archive = zip::ZipWriter::new(file);
        for item in items {
            let base = item.parent().unwrap_or(item);
            let walk = WalkDir::new(item)
                .into_iter()
                .filter_entry(|e| e.file_name() != ".DS_Store" && !self.is_private(e.path()));
            for entry in walk {
                let entry = entry.map_err(|e| AetherError::Message(e.to_string()))?;
                let inside = entry.path().strip_prefix(base).unwrap_or(entry.path());
                let inside = inside.to_string_lossy().replace('\\', "/");
                if entry.file_type().is_dir() {
                    archive.add_directory(inside, options).map_err(failed)?;
                } else if entry.file_type().is_file() {
                    archive.start_file(inside, options).map_err(failed)?;
                    std::io::copy(&mut std::fs::File::open(entry.path())?, &mut archive)?;
                }
            }
        }
        archive.finish().map_err(failed)?;
        Ok(())
    }

    pub fn rename(&self, path: &str, name: &str) -> Result<String, AetherError> {
        let item = self.item(path)?;
        let target = item.with_file_name(valid_name(name)?);
        if target == item {
            return Ok(path.to_owned());
        }
        // On a case-insensitive disk `Photo` and `photo` are the same file.
        if target.exists() && canonical(&target) != canonical(&item) {
            return say(format!("“{}” is already there.", name.trim()));
        }
        std::fs::rename(&item, &target)?;
        Ok(target.ui())
    }

    /// Move items into a folder. Nothing there is replaced: an item whose
    /// name is taken stops the move before anything happened.
    pub fn move_into(&self, paths: &[String], folder: &str) -> Result<Vec<String>, AetherError> {
        let folder = self.folder(folder)?;
        let mut plan = Vec::new();
        let mut names = HashSet::new();
        for path in paths {
            let item = self.item(path)?;
            let name = file_name(&item).unwrap_or_default();
            if item.parent() == Some(folder.as_path()) {
                continue;
            }
            if folder.starts_with(&item) {
                return say(format!("“{name}” cannot be moved into itself."));
            }
            let target = folder.join(&name);
            if target.symlink_metadata().is_ok() || !names.insert(name.to_lowercase()) {
                return say(format!("There is already “{name}” in that folder."));
            }
            plan.push((item, target));
        }
        let mut moved = Vec::new();
        for (item, target) in plan {
            if std::fs::rename(&item, &target).is_err() {
                // Another volume: copy completely, then remove the original.
                copy_all(&item, &target).inspect_err(|_| {
                    let _ = remove(&target);
                })?;
                remove(&item)?;
            }
            moved.push(target.ui());
        }
        Ok(moved)
    }

    /// Copy items into a folder; a taken name gets a number.
    pub fn copy_into(&self, paths: &[String], folder: &str) -> Result<Vec<String>, AetherError> {
        let folder = self.folder(folder)?;
        let mut copies = Vec::new();
        for path in paths {
            let item = self.item(path)?;
            let name = file_name(&item).unwrap_or_default();
            if folder.starts_with(&item) {
                return say(format!("“{name}” cannot be copied into itself."));
            }
            let target = free_name(&folder, &name);
            copy_all(&item, &target).inspect_err(|_| {
                let _ = remove(&target);
            })?;
            copies.push(target.ui());
        }
        Ok(copies)
    }

    /// Check what may be thrown away; the caller hands it to the system trash.
    pub fn trashable(&self, paths: &[String]) -> Result<Vec<PathBuf>, AetherError> {
        paths.iter().map(|p| self.item(p)).collect()
    }

    /// Number of files and their size, looking into folders.
    pub fn facts(&self, paths: &[String]) -> Result<FileFacts, AetherError> {
        let started = Instant::now();
        let mut facts = FileFacts {
            files: 0,
            folders: 0,
            bytes: 0,
            partial: false,
        };
        for path in paths {
            let root = self.resolve(path)?;
            for entry in WalkDir::new(root).into_iter().filter_map(|e| e.ok()) {
                if entry.file_type().is_dir() {
                    facts.folders += 1;
                } else {
                    facts.files += 1;
                    facts.bytes += entry.metadata().map(|m| m.len()).unwrap_or(0);
                }
                if started.elapsed().as_millis() > MAX_WALK_MS {
                    facts.partial = true;
                    return Ok(facts);
                }
            }
        }
        Ok(facts)
    }

    /// Files and folders below `path` whose name contains every word.
    pub fn find(&self, path: &str, query: &str) -> Result<Vec<FileEntry>, AetherError> {
        let words: Vec<String> = query.split_whitespace().map(str::to_lowercase).collect();
        if words.is_empty() {
            return Ok(Vec::new());
        }
        let root = self.folder(path)?;
        let mut found: Vec<FileEntry> = self
            .walk(&root)
            .filter(|p| {
                let name = file_name(p).unwrap_or_default().to_lowercase();
                words.iter().all(|w| name.contains(w))
            })
            .filter_map(|p| describe(&p))
            .take(MAX_FOUND)
            .collect();
        found.sort_by_key(|e| std::cmp::Reverse(e.modified));
        Ok(found)
    }

    /// Pictures, films or music from the usual folders, newest first.
    pub fn collect(&self, kind: FileKind) -> Result<Vec<FileEntry>, AetherError> {
        if !self.enabled() {
            return say("File access is switched off.");
        }
        let folders: &[&str] = match kind {
            FileKind::Image => &["pictures", "desktop", "downloads"],
            FileKind::Video => &["movies", "pictures", "desktop", "downloads"],
            FileKind::Audio => &["music", "downloads"],
            FileKind::Pdf => &["documents", "desktop", "downloads"],
            _ => return Err(AetherError::InvalidInput("no such collection".into())),
        };
        let mut found: Vec<FileEntry> = self
            .places()
            .iter()
            .filter(|p| folders.contains(&p.icon.as_str()) || p.icon == "added")
            .flat_map(|p| self.walk(Path::new(&p.path)).collect::<Vec<_>>())
            .filter(|p| kind_of(&file_name(p).unwrap_or_default()) == kind)
            .filter_map(|p| describe(&p))
            .filter(|e| e.kind == kind)
            .collect();
        found.sort_by_key(|e| std::cmp::Reverse(e.modified));
        found.truncate(MAX_MEDIA);
        Ok(found)
    }

    /// Everything below `root` a person would call theirs, within a time limit.
    fn walk<'a>(&'a self, root: &Path) -> impl Iterator<Item = PathBuf> + 'a {
        let started = Instant::now();
        let root = root.to_path_buf();
        WalkDir::new(&root)
            .min_depth(1)
            .max_depth(8)
            .into_iter()
            .filter_entry(move |e| {
                let name = e.file_name().to_string_lossy();
                e.path() == root
                    || !(name.starts_with('.')
                        || matches!(name.as_ref(), "node_modules" | "target" | "__pycache__")
                        // Libraries and apps are folders that pose as files.
                        || (e.file_type().is_dir() && is_bundle(&name))
                        || self.is_private(e.path()))
            })
            .take_while(move |_| started.elapsed().as_millis() < MAX_WALK_MS)
            .filter_map(|e| e.ok())
            .map(|e| e.into_path())
    }

    /// The beginning of a text file; `None` when it is no text after all.
    pub fn read_text(&self, path: &str) -> Result<Option<String>, AetherError> {
        use std::io::Read;
        let path = self.resolve(path)?;
        let mut bytes = Vec::new();
        std::fs::File::open(path)?
            .take(MAX_TEXT_BYTES)
            .read_to_end(&mut bytes)?;
        if bytes.contains(&0) {
            return Ok(None);
        }
        Ok(Some(String::from_utf8_lossy(&bytes).into_owned()))
    }

    /// Save a text that was read with [`Self::read_text`]. `before` is that
    /// text: when the file holds something else by now, or was too long to be
    /// read whole, nothing is written.
    pub fn write_text(&self, path: &str, before: &str, text: &str) -> Result<(), AetherError> {
        let path = self.resolve(path)?;
        let there = std::fs::metadata(&path)?;
        if !there.is_file() || there.len() >= MAX_TEXT_BYTES {
            return say("This file is too large to be changed here. Open it with its app.");
        }
        if std::fs::read(&path)? != before.as_bytes() {
            return say("Another program changed this file. Close the preview and look again.");
        }
        std::fs::write(&path, text)?;
        Ok(())
    }

    /// A file that may be handed to its usual app. Programs and installers
    /// are not started from here.
    pub fn openable(&self, path: &str) -> Result<PathBuf, AetherError> {
        let path = self.resolve(path)?;
        let name = file_name(&path).unwrap_or_default();
        let ext = path
            .extension()
            .and_then(|e| e.to_str())
            .unwrap_or_default()
            .to_ascii_lowercase();
        let runs = matches!(
            ext.as_str(),
            "app"
                | "command"
                | "tool"
                | "terminal"
                | "sh"
                | "zsh"
                | "bash"
                | "scpt"
                | "workflow"
                | "pkg"
                | "mpkg"
                | "exe"
                | "msi"
                | "bat"
                | "cmd"
                | "ps1"
                | "com"
                | "scr"
                | "vbs"
                | "desktop"
                | "appimage"
                | "jar"
                | "prefpane"
        );
        if runs || (path.is_file() && ext.is_empty() && is_executable(&path)) {
            return say(format!(
                "“{name}” is a program. Show it in its folder and start it there if you trust it."
            ));
        }
        Ok(path)
    }
}

fn canonical(path: &Path) -> PathBuf {
    crate::engine::fs_guard::canonicalize(path).unwrap_or_else(|_| path.to_path_buf())
}

fn file_name(path: &Path) -> Option<String> {
    path.file_name().map(|n| n.ui())
}

fn is_bundle(name: &str) -> bool {
    [
        ".app",
        ".photoslibrary",
        ".musiclibrary",
        ".bundle",
        ".framework",
    ]
    .iter()
    .any(|ext| name.ends_with(ext))
}

#[cfg(unix)]
fn is_executable(path: &Path) -> bool {
    use std::os::unix::fs::PermissionsExt;
    path.metadata()
        .is_ok_and(|m| m.permissions().mode() & 0o111 != 0)
}

#[cfg(not(unix))]
fn is_executable(_path: &Path) -> bool {
    false
}

/// What a drive is called in the sidebar.
fn volume_name(path: &Path) -> String {
    #[cfg(windows)]
    return crate::engine::windows_shell::drive_name(path);
    #[cfg(not(windows))]
    file_name(path).unwrap_or_default()
}

/// Windows hides files by a mark of their own, not by a dot in front.
fn is_marked_hidden(entry: &std::fs::DirEntry) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        const HIDDEN_OR_SYSTEM: u32 = 0x2 | 0x4;
        entry
            .metadata()
            .is_ok_and(|m| m.file_attributes() & HIDDEN_OR_SYSTEM != 0)
    }
    #[cfg(not(windows))]
    {
        let _ = entry;
        false
    }
}

fn describe(path: &Path) -> Option<FileEntry> {
    let meta = std::fs::metadata(path)
        .or_else(|_| path.symlink_metadata())
        .ok()?;
    let name = file_name(path)?;
    let folder = meta.is_dir() && !is_bundle(&name);
    Some(FileEntry {
        kind: if folder {
            FileKind::Folder
        } else {
            kind_of(&name)
        },
        size: if meta.is_dir() { 0 } else { meta.len() },
        modified: meta
            .modified()
            .ok()
            .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
            .map_or(0, |d| d.as_secs() as i64),
        path: path.ui(),
        name,
    })
}

/// Sort key in which `Lecture 2` comes before `Lecture 10`.
fn natural(name: &str) -> Vec<(u64, String)> {
    let mut parts = Vec::new();
    let mut text = String::new();
    let mut number = String::new();
    for c in name.to_lowercase().chars() {
        if c.is_ascii_digit() {
            number.push(c);
            continue;
        }
        if !number.is_empty() {
            parts.push((
                number.parse().unwrap_or(u64::MAX),
                std::mem::take(&mut text),
            ));
            number.clear();
        }
        text.push(c);
    }
    parts.push((number.parse().unwrap_or(0), text));
    // Compare the text before each number first.
    parts
        .into_iter()
        .flat_map(|(n, t)| [(0, t), (n, String::new())])
        .collect()
}

pub(crate) fn valid_name(name: &str) -> Result<&str, AetherError> {
    let name = name.trim();
    let bad = name.is_empty()
        || name.len() > 255
        || name == "."
        || name == ".."
        || name
            .chars()
            .any(|c| c.is_control() || matches!(c, '/' | '\\' | ':'));
    if bad {
        return say("A name cannot be empty or contain / \\ or :");
    }
    Ok(name)
}

/// `Report.pdf` → `Report 2.pdf` when it is taken.
pub(crate) fn free_name(folder: &Path, name: &str) -> PathBuf {
    let first = folder.join(name);
    if first.symlink_metadata().is_err() {
        return first;
    }
    let path = Path::new(name);
    let stem = path.file_stem().unwrap_or_default().to_string_lossy();
    let ext = path
        .extension()
        .map(|e| format!(".{}", e.to_string_lossy()))
        .unwrap_or_default();
    (2..)
        .map(|n| folder.join(format!("{stem} {n}{ext}")))
        .find(|p| p.symlink_metadata().is_err())
        .unwrap_or(first)
}

fn copy_all(from: &Path, to: &Path) -> Result<(), AetherError> {
    let meta = from.symlink_metadata()?;
    if meta.is_symlink() {
        #[cfg(unix)]
        std::os::unix::fs::symlink(std::fs::read_link(from)?, to)?;
        #[cfg(not(unix))]
        std::fs::copy(from, to)?;
    } else if meta.is_dir() {
        std::fs::create_dir(to)?;
        for entry in std::fs::read_dir(from)? {
            let entry = entry?;
            copy_all(&entry.path(), &to.join(entry.file_name()))?;
        }
    } else {
        std::fs::copy(from, to)?;
    }
    Ok(())
}

fn remove(path: &Path) -> std::io::Result<()> {
    if path.symlink_metadata()?.is_dir() {
        std::fs::remove_dir_all(path)
    } else {
        std::fs::remove_file(path)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Desk {
        _dir: tempfile::TempDir,
        home: PathBuf,
        files: FileManager,
    }

    /// A home folder with a few things in it, access granted.
    fn desk() -> Desk {
        let dir = tempfile::tempdir().expect("tempdir");
        let home = canonical(dir.path()).join("home");
        for path in [
            "Documents/Uni/Lecture 10.pdf",
            "Documents/Uni/Lecture 2.pdf",
            "Documents/note.md",
            "Downloads/song.mp3",
            "Pictures/2026/cat.JPG",
            "Pictures/dog.png",
            ".ssh/id_ed25519",
            "Library/Keychains/login.db",
            "Developer/app/node_modules/x.png",
        ] {
            write(&home.join(path), "content");
        }
        let data = home.join("Library/aether");
        let files = FileManager::new(&data, &home).expect("manager");
        files.set_enabled(true).expect("enable");
        Desk {
            home,
            files,
            _dir: dir,
        }
    }

    fn write(path: &Path, text: &str) {
        std::fs::create_dir_all(path.parent().expect("parent")).expect("mkdir");
        std::fs::write(path, text).expect("write");
    }

    impl Desk {
        fn at(&self, path: &str) -> String {
            self.home.join(path).ui()
        }
        fn names(&self, path: &str) -> Vec<String> {
            let listing = self.files.list(&self.at(path), false).expect("list");
            listing.entries.into_iter().map(|e| e.name).collect()
        }
    }

    #[test]
    fn a_new_file_and_a_zip_never_replace_anything() {
        let d = desk();
        let docs = d.home.join("Documents");
        let dir = docs.ui();
        let made = d.files.create_file(&dir, "main.py").expect("create");
        assert_eq!(std::fs::read(&made).expect("read"), b"");
        assert!(d.files.create_file(&dir, "note.md").is_err());
        assert_eq!(
            std::fs::read(docs.join("note.md")).expect("read"),
            b"content"
        );

        let uni = docs.join("Uni").ui();
        let first = d.files.compress(std::slice::from_ref(&uni)).expect("zip");
        let second = d
            .files
            .compress(std::slice::from_ref(&uni))
            .expect("zip again");
        assert!(first.ends_with("Uni.zip"), "{first}");
        assert!(second.ends_with("Uni 2.zip"), "{second}");
        let zip = zip::ZipArchive::new(std::fs::File::open(first).expect("open")).expect("read");
        assert!(zip.file_names().any(|n| n == "Uni/Lecture 2.pdf"));
    }

    #[test]
    fn asks_before_showing_anything_and_remembers_the_answer() {
        let d = desk();
        let data = d.home.join("Library/aether");
        assert!(FileManager::new(&data, &d.home).expect("again").enabled());
        d.files.set_enabled(false).expect("off");
        assert!(d.files.list(&d.at("Documents"), false).is_err());
        assert!(d.files.collect(FileKind::Image).is_err());
        assert!(d.files.trashable(&[d.at("Documents/note.md")]).is_err());
    }

    #[test]
    fn keys_and_system_folders_stay_out_of_reach() {
        let d = desk();
        for path in [
            ".ssh",
            ".ssh/id_ed25519",
            "Library",
            "Library/Keychains/login.db",
            "Library/aether",
            "Documents/../.ssh/id_ed25519",
        ] {
            assert!(d.files.resolve(&d.at(path)).is_err(), "{path}");
        }
        assert!(d.files.resolve("/etc/hosts").is_err());
        assert!(d.files.resolve("Documents").is_err());
        assert_eq!(
            d.names(""),
            vec!["Developer", "Documents", "Downloads", "Pictures"]
        );
        let hidden = d.files.list(&d.at(""), true).expect("list").entries;
        assert!(!hidden.iter().any(|e| e.name == ".ssh"));
        // A link does not open a way in.
        #[cfg(unix)]
        {
            let link = d.home.join("Documents/keys");
            std::os::unix::fs::symlink(d.home.join(".ssh"), &link).expect("link");
            assert!(d.files.list(&link.to_string_lossy(), false).is_err());
        }
    }

    #[test]
    fn lists_folders_first_in_human_order_with_the_way_there() {
        let d = desk();
        assert_eq!(d.names("Documents"), vec!["Uni", "note.md"]);
        assert_eq!(
            d.names("Documents/Uni"),
            vec!["Lecture 2.pdf", "Lecture 10.pdf"]
        );
        let listing = d.files.list(&d.at("Documents/Uni"), false).expect("list");
        let trail: Vec<_> = listing.trail.iter().map(|p| p.name.as_str()).collect();
        assert_eq!(trail, vec!["Documents", "Uni"]);
        assert_eq!(listing.entries[0].kind, FileKind::Pdf);
        assert_eq!(listing.entries[0].size, 7);
        // Besides whatever drives this computer has.
        let places = d.files.places().into_iter().filter(|p| p.icon != "volume");
        let names: Vec<_> = places.map(|p| p.name).collect();
        assert_eq!(names, vec!["Home", "Documents", "Downloads", "Pictures"]);
    }

    #[test]
    fn renames_creates_and_refuses_what_is_taken() {
        let d = desk();
        let docs = d.at("Documents");
        d.files.create_folder(&docs, " Thesis ").expect("create");
        assert!(d.files.create_folder(&docs, "Thesis").is_err());
        for bad in ["", "a/b", "..", "a:b"] {
            assert!(d.files.create_folder(&docs, bad).is_err(), "{bad:?}");
        }
        let renamed = d
            .files
            .rename(&d.at("Documents/note.md"), "idea.md")
            .expect("rename");
        assert!(renamed.ends_with("Documents/idea.md"));
        assert!(d.files.rename(&renamed, "Uni").is_err());
        assert!(d.files.rename(&docs, "Docs").is_err(), "a place stays");
    }

    #[test]
    fn moves_all_or_nothing() {
        let d = desk();
        let uni = d.at("Documents/Uni");
        write(&d.home.join("Documents/Uni/note.md"), "other");
        let both = [d.at("Downloads/song.mp3"), d.at("Documents/note.md")];
        assert!(d.files.move_into(&both, &uni).is_err());
        assert!(d.home.join("Downloads/song.mp3").exists());
        assert_eq!(
            std::fs::read_to_string(d.home.join("Documents/Uni/note.md")).expect("read"),
            "other"
        );
        assert_eq!(d.files.move_into(&both[..1], &uni).expect("move").len(), 1);
        assert!(d.home.join("Documents/Uni/song.mp3").exists());
        assert!(d.files.move_into(std::slice::from_ref(&uni), &uni).is_err());
        assert!(d.files.move_into(&[d.at("Documents")], &uni).is_err());
    }

    #[test]
    fn copies_get_a_free_name() {
        let d = desk();
        let docs = d.at("Documents");
        let note = [d.at("Documents/note.md")];
        let copy = |paths: &[String]| d.files.copy_into(paths, &docs).expect("copy");
        assert!(copy(&note)[0].ends_with("note 2.md"));
        assert!(copy(&note)[0].ends_with("note 3.md"));
        assert!(copy(&[d.at("Pictures/2026")])[0].ends_with("Documents/2026"));
        assert!(d.home.join("Documents/2026/cat.JPG").exists());
        assert!(d
            .files
            .copy_into(&[d.at("Documents/Uni")], &d.at("Documents/Uni"))
            .is_err());
        let facts = d.files.facts(&[d.at("Documents/Uni")]).expect("facts");
        assert_eq!((facts.files, facts.folders, facts.bytes), (2, 1, 14));
    }

    #[test]
    fn finds_and_collects_what_belongs_to_people() {
        let d = desk();
        let found = |q: &str| -> Vec<String> {
            let hits = d.files.find(&d.at(""), q).expect("find");
            hits.into_iter().map(|e| e.name).collect()
        };
        assert_eq!(found("lecture 10"), vec!["Lecture 10.pdf"]);
        assert!(found("id_ed25519").is_empty());
        assert!(found("x.png").is_empty(), "dependencies are left out");
        let mut images: Vec<_> = d
            .files
            .collect(FileKind::Image)
            .expect("collect")
            .into_iter()
            .map(|e| e.name)
            .collect();
        images.sort();
        assert_eq!(images, vec!["cat.JPG", "dog.png"]);
        assert_eq!(d.files.collect(FileKind::Audio).expect("audio").len(), 1);
        assert!(d.files.collect(FileKind::Other).is_err());
    }

    #[test]
    fn previews_text_and_does_not_start_programs() {
        let d = desk();
        let note = d.at("Documents/note.md");
        assert_eq!(
            d.files.read_text(&note).expect("read").as_deref(),
            Some("content")
        );
        write(&d.home.join("Documents/raw.txt"), "a\0b");
        assert_eq!(
            d.files.read_text(&d.at("Documents/raw.txt")).expect("read"),
            None
        );
        assert!(d.files.openable(&note).is_ok());
        for program in ["run.sh", "Setup.pkg", "x.exe"] {
            write(&d.home.join("Downloads").join(program), "");
            assert!(d
                .files
                .openable(&d.at(&format!("Downloads/{program}")))
                .is_err());
        }
    }

    #[test]
    fn saves_a_text_only_over_what_was_read() {
        let d = desk();
        let note = d.at("Documents/Uni/note.md");
        write(Path::new(&note), "one");
        d.files.write_text(&note, "one", "two").expect("write");
        assert_eq!(std::fs::read_to_string(&note).expect("read"), "two");
        assert!(d.files.write_text(&note, "one", "three").is_err());
        assert_eq!(std::fs::read_to_string(&note).expect("read"), "two");
        assert!(d.files.write_text(&d.at("Documents"), "", "x").is_err());
        assert!(d.files.write_text(&d.at(".ssh/id_rsa"), "", "x").is_err());
        assert!(d
            .files
            .write_text(&d.at("Documents/new.txt"), "", "x")
            .is_err());
    }

    #[test]
    fn folders_can_be_added_but_not_system_ones() {
        let d = desk();
        let extra = tempfile::tempdir().expect("extra");
        write(&extra.path().join("a.txt"), "x");
        let path = canonical(extra.path()).ui();
        // On Windows every drive is there from the start.
        let reachable = cfg!(windows);
        assert_eq!(d.files.list(&path, false).is_ok(), reachable);
        d.files.add_place(&path).expect("add");
        assert_eq!(d.files.list(&path, false).expect("list").entries.len(), 1);
        assert!(d.files.trashable(std::slice::from_ref(&path)).is_err());
        d.files.remove_place(&path).expect("remove");
        assert_eq!(d.files.list(&path, false).is_ok(), reachable);
        assert!(d
            .files
            .add_place(if cfg!(windows) { "C:/Windows" } else { "/usr" })
            .is_err());
        assert!(d.files.add_place(&d.at(".ssh")).is_err());
    }
}
