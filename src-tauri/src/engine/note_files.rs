//! Rename, move, duplicate, trash and restore notes and folders.
//!
//! Renames and moves keep the vault's links intact (see [`links`]). The link
//! edits are planned in memory *before* anything is touched on disk, then the
//! item is renamed and only then are the changed notes written (atomically).
//! Nothing is ever overwritten: name collisions are refused, compared
//! case-insensitively so the rules are the same on every file system.
//!
//! Deleting means moving to `<vault>/.trash/`; a manifest inside that folder
//! remembers where each entry came from.

mod links;
mod trash;

#[cfg(test)]
mod tests;

use crate::engine::fs_guard::UiPath as _;
use std::collections::{BTreeSet, HashMap};
use std::io::Write;
use std::path::{Component, Path, PathBuf};
use std::sync::{Mutex, MutexGuard};

use serde::{Deserialize, Serialize};
use walkdir::WalkDir;

use crate::engine::error::AetherError;
use crate::engine::fs_guard;
use crate::engine::intel::approvals::{ensure_note_inside, has_hidden_component, rename_or_copy};
use crate::engine::vault_reader::VaultReader;

pub use trash::{empty_trash, list_trash, restore, trash, Restored, TrashEntry, Trashed};

/// Longest accepted file or folder name in bytes (leaves room for `.md` and
/// the trash time stamp within the usual 255-byte limit).
const MAX_NAME_BYTES: usize = 200;

/// Serialises all file operations: each one plans against a snapshot.
static LOCK: Mutex<()> = Mutex::new(());

fn lock() -> MutexGuard<'static, ()> {
    LOCK.lock().unwrap_or_else(|e| e.into_inner())
}

/// A note that changed its path.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PathChange {
    pub from: String,
    pub to: String,
}

/// Result of a rename or move.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct FileChange {
    /// Old and new path of the renamed note or folder.
    pub from: String,
    pub to: String,
    /// Notes (new paths) whose links were rewritten.
    pub updated_notes: Vec<String>,
    /// Number of rewritten links.
    pub updated_links: usize,
    /// Every note that now has another path.
    pub moved: Vec<PathChange>,
    /// Notes whose links could not be checked or written (not UTF-8,
    /// read-only, …). They are left as they were.
    pub skipped_notes: Vec<String>,
}

fn invalid(msg: impl Into<String>) -> AetherError {
    AetherError::InvalidInput(msg.into())
}

/// The configured vault: its canonical root (all file system work) and the
/// configured spelling (all paths handed to the UI, matching the vault scan).
struct Vault {
    root: PathBuf,
    shown: PathBuf,
}

impl Vault {
    fn open(reader: &VaultReader) -> Result<Self, AetherError> {
        let shown = reader
            .detect_vault_path()
            .ok_or_else(|| AetherError::Vault("no vault path configured".into()))?;
        Ok(Self {
            root: reader.vault_root()?,
            shown: PathBuf::from(shown),
        })
    }

    /// The UI path of a vault-relative (`/`-separated) path.
    fn ui(&self, rel: &str) -> String {
        if rel.is_empty() {
            return self.shown.ui();
        }
        self.shown.join(rel).ui()
    }

    fn abs(&self, rel: &str) -> PathBuf {
        if rel.is_empty() {
            self.root.clone()
        } else {
            self.root.join(rel)
        }
    }

    /// Resolve an existing note or folder from an absolute or vault-relative
    /// path. The last component must not be a symbolic link, hidden entries
    /// and everything outside the vault are refused, files must be notes.
    fn existing(&self, input: &str) -> Result<Item, AetherError> {
        if input.trim().is_empty() {
            return Err(invalid("path must not be empty"));
        }
        let requested = Path::new(input);
        let candidate = if requested.is_absolute() {
            requested.to_path_buf()
        } else {
            self.root.join(requested)
        };
        let meta = std::fs::symlink_metadata(&candidate)
            .map_err(|_| invalid(format!("not found: {input}")))?;
        if meta.file_type().is_symlink() {
            return Err(invalid(format!(
                "symbolic links cannot be changed from here: {input}"
            )));
        }
        let canonical = crate::engine::fs_guard::canonicalize(&candidate)?;
        if !canonical.starts_with(&self.root) || canonical == self.root {
            return Err(invalid(format!("path is outside the vault: {input}")));
        }
        if meta.is_dir() {
            if has_hidden_component(&self.root, &canonical) {
                return Err(invalid(format!(
                    "refusing to touch hidden folders: {input}"
                )));
            }
        } else {
            ensure_note_inside(&self.root, &canonical)?;
        }
        Ok(Item {
            rel: rel_of(&self.root, &canonical)
                .ok_or_else(|| invalid(format!("path is not valid UTF-8: {input}")))?,
            path: canonical,
            is_dir: meta.is_dir(),
        })
    }

    /// Resolve an existing folder; `""` or `/` is the vault root.
    fn folder(&self, input: &str) -> Result<String, AetherError> {
        let trimmed = input.trim();
        if trimmed.is_empty() || trimmed == "/" || Path::new(trimmed) == self.shown {
            return Ok(String::new());
        }
        let requested = Path::new(trimmed);
        let candidate = if requested.is_absolute() && requested.exists() {
            requested.to_path_buf()
        } else {
            self.root.join(trimmed.trim_start_matches('/'))
        };
        let canonical = crate::engine::fs_guard::canonicalize(&candidate)
            .map_err(|_| invalid(format!("folder not found: {trimmed}")))?;
        if canonical == self.root {
            return Ok(String::new());
        }
        if !canonical.starts_with(&self.root) || has_hidden_component(&self.root, &canonical) {
            return Err(invalid(format!(
                "folder is outside the vault or hidden: {trimmed}"
            )));
        }
        if !canonical.is_dir() {
            return Err(invalid(format!("not a folder: {trimmed}")));
        }
        rel_of(&self.root, &canonical).ok_or_else(|| invalid("folder name is not valid UTF-8"))
    }

    /// Vault-relative paths of all notes in the order of the vault scan
    /// (which decides between links to equally named notes).
    fn notes(&self, reader: &VaultReader) -> Result<Vec<String>, AetherError> {
        let shown = self.shown.to_string_lossy();
        Ok(reader
            .scan_vault(&shown)?
            .iter()
            .filter_map(|n| rel_of(&self.shown, Path::new(&n.path)))
            .collect())
    }

    /// Every visible file that is not a note (attachments).
    fn assets(&self) -> Vec<String> {
        visible_entries(&self.root)
            .filter(|e| !e.file_type().is_dir())
            .filter_map(|e| rel_of(&self.root, e.path()))
            .filter(|rel| !links::is_note(rel))
            .collect()
    }
}

struct Item {
    rel: String,
    path: PathBuf,
    is_dir: bool,
}

fn visible_entries(root: &Path) -> impl Iterator<Item = walkdir::DirEntry> {
    WalkDir::new(root)
        .min_depth(1)
        .max_depth(20)
        .into_iter()
        .filter_entry(|e| e.depth() == 0 || !e.file_name().to_string_lossy().starts_with('.'))
        .filter_map(Result::ok)
}

/// `/`-separated path of `path` below `root`.
fn rel_of(root: &Path, path: &Path) -> Option<String> {
    let mut parts = Vec::new();
    for c in path.strip_prefix(root).ok()?.components() {
        match c {
            Component::Normal(p) => parts.push(p.to_str()?),
            _ => return None,
        }
    }
    Some(parts.join("/"))
}

fn parent_of(rel: &str) -> &str {
    rel.rsplit_once('/').map_or("", |(p, _)| p)
}

fn name_of(rel: &str) -> &str {
    rel.rsplit_once('/').map_or(rel, |(_, n)| n)
}

fn join_rel(folder: &str, name: &str) -> String {
    if folder.is_empty() {
        name.to_owned()
    } else {
        format!("{folder}/{name}")
    }
}

/// Check a new file or folder name (without `.md`).
pub fn validate_name(name: &str) -> Result<(), AetherError> {
    if name.trim().is_empty() {
        return Err(invalid("The name must not be empty."));
    }
    if let Some(c) = name
        .chars()
        .find(|c| c.is_control() || "/\\:*?\"<>|".contains(*c))
    {
        return Err(invalid(if c.is_control() {
            "The name must not contain control characters.".to_owned()
        } else {
            format!("The name must not contain \"{c}\".")
        }));
    }
    if name.starts_with('.') {
        return Err(invalid("The name must not start with a dot."));
    }
    if name.ends_with('.') || name.ends_with(' ') || name.starts_with(' ') {
        return Err(invalid(
            "The name must not start with a space or end with a dot or space.",
        ));
    }
    let stem = name.split('.').next().unwrap_or(name).trim_end();
    let upper = stem.to_ascii_uppercase();
    let numbered = |prefix: &str| {
        upper
            .strip_prefix(prefix)
            .is_some_and(|n| n.len() == 1 && n.chars().all(|c| ('1'..='9').contains(&c)))
    };
    if ["CON", "PRN", "AUX", "NUL"].contains(&upper.as_str()) || numbered("COM") || numbered("LPT")
    {
        return Err(invalid(format!(
            "\"{stem}\" is a reserved name on Windows."
        )));
    }
    if name.len() > MAX_NAME_BYTES {
        return Err(invalid("The name is too long."));
    }
    Ok(())
}

/// Characters a note name cannot contain without breaking `[[links]]` to it.
fn validate_note_name(name: &str) -> Result<(), AetherError> {
    validate_name(name)?;
    if let Some(c) = name.chars().find(|c| "[]#^".contains(*c)) {
        return Err(invalid(format!(
            "A note name must not contain \"{c}\" (links could not point to it)."
        )));
    }
    Ok(())
}

/// The entry of `folder` that equals `name` ignoring case, if any.
fn sibling(folder: &Path, name: &str, except: Option<&str>) -> Option<String> {
    let wanted = name.to_lowercase();
    std::fs::read_dir(folder)
        .ok()?
        .filter_map(Result::ok)
        .filter_map(|e| e.file_name().into_string().ok())
        .find(|n| Some(n.as_str()) != except && n.to_lowercase() == wanted)
}

fn refuse_taken(folder: &Path, name: &str, except: Option<&str>) -> Result<(), AetherError> {
    match sibling(folder, name, except) {
        Some(existing) => Err(invalid(format!(
            "\"{existing}\" already exists in this folder."
        ))),
        None => Ok(()),
    }
}

/// Write `content` to `path` through a temporary file in the same folder.
fn write_atomic(path: &Path, content: &[u8]) -> Result<(), AetherError> {
    let folder = path.parent().ok_or_else(|| invalid("path has no folder"))?;
    let temp = folder.join(format!(".aether-write-{}", uuid::Uuid::new_v4()));
    let result = (|| {
        let mut file = std::fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&temp)?;
        file.write_all(content)?;
        if let Ok(meta) = std::fs::metadata(path) {
            file.set_permissions(meta.permissions())?;
        }
        file.sync_all()?;
        std::fs::rename(&temp, path)
    })();
    if result.is_err() {
        let _ = std::fs::remove_file(&temp);
    }
    result.map_err(AetherError::from)
}

/// Rename `from` to `to`. A change of letter case only goes through a
/// temporary name so it also works on case-insensitive file systems.
fn rename_on_disk(from: &Path, to: &Path, is_dir: bool) -> Result<(), AetherError> {
    let case_only = from.parent() == to.parent()
        && from.to_string_lossy().to_lowercase() == to.to_string_lossy().to_lowercase();
    if case_only {
        let temp = from.with_file_name(format!(".aether-rename-{}", uuid::Uuid::new_v4()));
        std::fs::rename(from, &temp)?;
        if let Err(e) = std::fs::rename(&temp, to) {
            std::fs::rename(&temp, from)?;
            return Err(e.into());
        }
        return Ok(());
    }
    if is_dir {
        std::fs::rename(from, to)?;
        Ok(())
    } else {
        rename_or_copy(from, to)
    }
}

/// Rename a note or folder in place; links across the vault follow.
pub fn rename(reader: &VaultReader, path: &str, new_name: &str) -> Result<FileChange, AetherError> {
    let _guard = lock();
    let vault = Vault::open(reader)?;
    let item = vault.existing(path)?;
    let file_name = if item.is_dir {
        validate_name(new_name)?;
        new_name.to_owned()
    } else {
        let stem = links::strip_md(new_name);
        validate_note_name(stem)?;
        let old = name_of(&item.rel);
        // Keep the extension as it is spelled (`.md`, `.MD`).
        format!("{stem}{}", &old[links::strip_md(old).len()..])
    };
    let to = join_rel(parent_of(&item.rel), &file_name);
    relocate(reader, &vault, item, to)
}

/// Move a note or folder into `target_folder` (`""` = vault root).
pub fn move_to(
    reader: &VaultReader,
    path: &str,
    target_folder: &str,
) -> Result<FileChange, AetherError> {
    let _guard = lock();
    let vault = Vault::open(reader)?;
    let item = vault.existing(path)?;
    let folder = vault.folder(target_folder)?;
    if item.is_dir && (folder == item.rel || folder.starts_with(&format!("{}/", item.rel))) {
        return Err(invalid("A folder cannot be moved into itself."));
    }
    let to = join_rel(&folder, name_of(&item.rel));
    relocate(reader, &vault, item, to)
}

/// Move and/or rename a note to the absolute path `target` inside the vault
/// (missing folders are created); links across the vault follow.
pub fn move_note(
    reader: &VaultReader,
    source: &Path,
    target: &Path,
) -> Result<FileChange, AetherError> {
    let _guard = lock();
    let vault = Vault::open(reader)?;
    let item = vault.existing(&source.to_string_lossy())?;
    let outside = || invalid("The target must be inside the vault.");
    let to = rel_of(&vault.root, target)
        .or_else(|| rel_of(&vault.shown, target))
        .ok_or_else(outside)?;
    if item.is_dir || !links::is_note(&to) {
        return Err(invalid("Only notes can be moved to a note path."));
    }
    let hidden = |part: &str| part.is_empty() || part.starts_with('.');
    if to.split('/').any(hidden) {
        return Err(outside());
    }
    if links::strip_md(name_of(&to)) != links::strip_md(name_of(&item.rel)) {
        validate_note_name(links::strip_md(name_of(&to)))?;
    }
    std::fs::create_dir_all(vault.abs(parent_of(&to)))?;
    if !crate::engine::fs_guard::canonicalize(vault.abs(parent_of(&to)))?.starts_with(&vault.root) {
        return Err(outside());
    }
    relocate(reader, &vault, item, to)
}

fn relocate(
    reader: &VaultReader,
    vault: &Vault,
    item: Item,
    to: String,
) -> Result<FileChange, AetherError> {
    let mut change = FileChange {
        from: vault.ui(&item.rel),
        to: vault.ui(&to),
        ..FileChange::default()
    };
    if to == item.rel {
        return Ok(change);
    }
    let target = vault.abs(&to);
    let except = (parent_of(&to) == parent_of(&item.rel)).then(|| name_of(&item.rel));
    refuse_taken(&vault.abs(parent_of(&to)), name_of(&to), except)?;

    // Where every file ends up.
    let prefix = format!("{}/", item.rel);
    let moved = |rel: &str| -> String {
        if rel == item.rel {
            to.clone()
        } else if let Some(rest) = rel.strip_prefix(&prefix).filter(|_| item.is_dir) {
            format!("{to}/{rest}")
        } else {
            rel.to_owned()
        }
    };
    let notes = vault.notes(reader)?;
    let assets = vault.assets();
    let plan = links::Plan::new(&notes, &assets, &moved);

    // Plan every link edit before touching the disk.
    let mut edits: Vec<(String, String, usize)> = Vec::new();
    let mut skipped: BTreeSet<String> = BTreeSet::new();
    for note in &notes {
        let new_rel = moved(note);
        let Ok(content) = std::fs::read_to_string(vault.abs(note)) else {
            skipped.insert(new_rel);
            continue;
        };
        if let Some((updated, count)) = plan.rewrite(note, &new_rel, &content) {
            edits.push((new_rel, updated, count));
        }
    }

    rename_on_disk(&item.path, &target, item.is_dir)?;

    let mut targets: HashMap<PathBuf, ()> = HashMap::new();
    for (rel, content, count) in edits {
        // A symlinked note is edited at its target, if that is in the vault.
        let written = crate::engine::fs_guard::canonicalize(vault.abs(&rel))
            .map_err(AetherError::from)
            .and_then(|real| {
                if !real.starts_with(&vault.root)
                    || real
                        .strip_prefix(&vault.root)
                        .is_ok_and(fs_guard::has_git_component)
                {
                    return Err(invalid("note resolves outside the vault"));
                }
                // Two names for one file must not count its links twice.
                if targets.insert(real.clone(), ()).is_some() {
                    return Ok(false);
                }
                write_atomic(&real, content.as_bytes()).map(|()| true)
            });
        match written {
            Ok(true) => {
                change.updated_notes.push(vault.ui(&rel));
                change.updated_links += count;
            }
            Ok(false) => {}
            Err(_) => {
                skipped.insert(rel);
            }
        }
    }
    change.moved = notes
        .iter()
        .filter_map(|n| {
            let new_rel = moved(n);
            (new_rel != *n).then(|| PathChange {
                from: vault.ui(n),
                to: vault.ui(&new_rel),
            })
        })
        .collect();
    change.skipped_notes = skipped.iter().map(|rel| vault.ui(rel)).collect();
    Ok(change)
}

/// Copy a note next to itself as `<name> copy.md` (`copy 2`, …), byte for
/// byte. Returns the new path.
pub fn duplicate(reader: &VaultReader, path: &str) -> Result<String, AetherError> {
    let _guard = lock();
    let vault = Vault::open(reader)?;
    let item = vault.existing(path)?;
    if item.is_dir {
        return Err(invalid("Only notes can be duplicated."));
    }
    let content = std::fs::read(&item.path)?;
    let old = name_of(&item.rel);
    let mut stem = links::strip_md(old);
    let ext = &old[stem.len()..];
    // Keep the copy's name within the file system limit.
    while stem.len() > MAX_NAME_BYTES - 16 {
        let mut chars = stem.chars();
        chars.next_back();
        stem = chars.as_str();
    }
    let folder = vault.abs(parent_of(&item.rel));
    let name = (1..10_000)
        .map(|i| match i {
            1 => format!("{stem} copy{ext}"),
            _ => format!("{stem} copy {i}{ext}"),
        })
        .find(|name| sibling(&folder, name, None).is_none())
        .ok_or_else(|| invalid("Too many copies of this note."))?;
    let mut file = std::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(folder.join(&name))?;
    file.write_all(&content)?;
    file.sync_all()?;
    Ok(vault.ui(&join_rel(parent_of(&item.rel), &name)))
}

/// Create a folder (and missing parents) at a vault-relative path. Returns
/// the vault-relative path.
pub fn create_folder(reader: &VaultReader, rel_path: &str) -> Result<String, AetherError> {
    let _guard = lock();
    let vault = Vault::open(reader)?;
    let parts: Vec<&str> = rel_path.split('/').filter(|p| !p.is_empty()).collect();
    if parts.is_empty() {
        return Err(invalid("The name must not be empty."));
    }
    let mut rel = String::new();
    for (i, part) in parts.iter().enumerate() {
        validate_name(part)?;
        let folder = vault.abs(&rel);
        match sibling(&folder, part, None) {
            Some(existing) if i + 1 == parts.len() => {
                return Err(invalid(format!(
                    "\"{existing}\" already exists in this folder."
                )));
            }
            // Reuse an existing parent in its own spelling.
            Some(existing) => rel = join_rel(&rel, &existing),
            None => rel = join_rel(&rel, part),
        }
    }
    fs_guard::create_dir_all_within(&vault.root, &vault.abs(&rel))?;
    Ok(rel)
}

/// All visible folders (empty ones too), vault-relative and sorted.
pub fn list_folders(reader: &VaultReader) -> Result<Vec<String>, AetherError> {
    let vault = Vault::open(reader)?;
    let mut folders: Vec<String> = visible_entries(&vault.root)
        .filter(|e| e.file_type().is_dir())
        .filter_map(|e| rel_of(&vault.root, e.path()))
        .collect();
    folders.sort_by_cached_key(|f| f.to_lowercase());
    Ok(folders)
}
