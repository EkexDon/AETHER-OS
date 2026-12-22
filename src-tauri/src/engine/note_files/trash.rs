//! The vault trash (`<vault>/.trash/`).
//!
//! Entries are named `YYYYmmdd-HHMMSS-<name>` like the ones the agent's
//! `delete_note` creates. `.aether-manifest.json` remembers where they came
//! from; entries without a manifest line are restored to the vault root.

use std::collections::BTreeMap;
use std::path::PathBuf;

use chrono::{DateTime, Local, NaiveDateTime, TimeZone};
use serde::{Deserialize, Serialize};

use super::{
    invalid, join_rel, lock, name_of, parent_of, rel_of, sibling, visible_entries, write_atomic,
    Vault,
};
use crate::engine::error::AetherError;
use crate::engine::fs_guard;
use crate::engine::intel::approvals::TRASH_DIR;
use crate::engine::vault_reader::VaultReader;

const MANIFEST: &str = ".aether-manifest.json";
const STAMP: &str = "%Y%m%d-%H%M%S";

#[derive(Debug, Clone, Serialize, Deserialize)]
struct Record {
    original: String,
    trashed_at: String,
}

type Manifest = BTreeMap<String, Record>;

/// A note or folder that was just moved to the trash.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Trashed {
    /// Former path.
    pub from: String,
    /// Entry name in `.trash` (the argument of restore).
    pub trash_name: String,
    pub is_folder: bool,
    /// Former paths of all notes that went with it.
    pub notes: Vec<String>,
}

/// One entry of the trash.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct TrashEntry {
    pub trash_name: String,
    /// Name without the time stamp.
    pub name: String,
    /// Vault-relative path it is restored to.
    pub original_path: String,
    /// RFC 3339, when known.
    pub trashed_at: Option<String>,
    pub is_folder: bool,
}

/// A restored entry.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Restored {
    pub path: String,
    pub is_folder: bool,
}

/// The trash folder; `None` when there is none yet. A symlinked `.trash` is
/// refused: nothing may be read from or deleted outside the vault through it.
fn trash_dir(vault: &Vault) -> Result<Option<PathBuf>, AetherError> {
    let dir = vault.root.join(TRASH_DIR);
    match std::fs::symlink_metadata(&dir) {
        Err(_) => Ok(None),
        Ok(meta) if meta.is_dir() => Ok(Some(dir)),
        Ok(_) => Err(invalid(
            "The vault's .trash is not a normal folder; it is left untouched.",
        )),
    }
}

fn read_manifest(dir: &std::path::Path) -> Manifest {
    // A damaged manifest only loses the original locations, never entries.
    std::fs::read(dir.join(MANIFEST))
        .ok()
        .and_then(|bytes| serde_json::from_slice(&bytes).ok())
        .unwrap_or_default()
}

fn write_manifest(dir: &std::path::Path, manifest: &Manifest) -> Result<(), AetherError> {
    let json =
        serde_json::to_vec_pretty(manifest).map_err(|e| AetherError::Vault(e.to_string()))?;
    write_atomic(&dir.join(MANIFEST), &json)
}

/// Move a note or folder into the trash.
pub fn trash(
    reader: &VaultReader,
    path: &str,
    now: DateTime<Local>,
) -> Result<Trashed, AetherError> {
    let _guard = lock();
    let vault = Vault::open(reader)?;
    let item = vault.existing(path)?;
    if trash_dir(&vault)?.is_none() {
        std::fs::create_dir(vault.root.join(TRASH_DIR))?;
    }
    let dir =
        trash_dir(&vault)?.ok_or_else(|| invalid("The trash folder could not be created."))?;

    let notes = if item.is_dir {
        visible_entries(&item.path)
            .filter(|e| e.file_type().is_file())
            .filter_map(|e| rel_of(&vault.root, e.path()))
            .filter(|rel| super::links::is_note(rel))
            .map(|rel| vault.ui(&rel))
            .collect()
    } else {
        vec![vault.ui(&item.rel)]
    };

    let name = name_of(&item.rel);
    let stamp = now.format(STAMP).to_string();
    let mut trash_name = format!("{stamp}-{name}");
    let mut counter = 2;
    while sibling(&dir, &trash_name, None).is_some() {
        trash_name = format!("{stamp}-{counter}-{name}");
        counter += 1;
    }

    // Record first: a manifest line without a file is harmless.
    let mut manifest = read_manifest(&dir);
    manifest.insert(
        trash_name.clone(),
        Record {
            original: item.rel.clone(),
            trashed_at: now.to_rfc3339(),
        },
    );
    write_manifest(&dir, &manifest)?;
    super::rename_on_disk(&item.path, &dir.join(&trash_name), item.is_dir)?;

    Ok(Trashed {
        from: vault.ui(&item.rel),
        trash_name,
        is_folder: item.is_dir,
        notes,
    })
}

/// Split `YYYYmmdd-HHMMSS[-n]-name`; `n` is only treated as a collision
/// counter when the entry without it is there too (names like
/// `2024-01-01.md` must survive).
fn parse_entry(entry: &str, exists: impl Fn(&str) -> bool) -> (String, Option<DateTime<Local>>) {
    let plain = || (entry.to_owned(), None);
    let (Some(stamp), Some(rest)) = (entry.get(..15), entry.get(16..)) else {
        return plain();
    };
    if entry.as_bytes().get(15) != Some(&b'-') || rest.is_empty() {
        return plain();
    }
    let Ok(time) = NaiveDateTime::parse_from_str(stamp, STAMP) else {
        return plain();
    };
    let time = Local.from_local_datetime(&time).earliest();
    let name = match rest.split_once('-') {
        Some((n, name))
            if (1..=2).contains(&n.len())
                && n.bytes().all(|b| b.is_ascii_digit())
                && exists(&format!("{stamp}-{name}")) =>
        {
            name
        }
        _ => rest,
    };
    (name.to_owned(), time)
}

/// A manifest location is untrusted (the vault may be synced).
fn safe_original(original: &str) -> bool {
    !original.is_empty()
        && original
            .split('/')
            .all(|p| !p.is_empty() && !p.starts_with('.') && !p.contains('\\'))
        && !std::path::Path::new(original).is_absolute()
}

fn describe(dir: &std::path::Path, manifest: &Manifest, trash_name: &str) -> Option<TrashEntry> {
    let meta = std::fs::symlink_metadata(dir.join(trash_name)).ok()?;
    let (parsed, time) = parse_entry(trash_name, |other| dir.join(other).exists());
    let record = manifest
        .get(trash_name)
        .filter(|r| safe_original(&r.original));
    let original_path = record.map_or_else(|| parsed.clone(), |r| r.original.clone());
    Some(TrashEntry {
        trash_name: trash_name.to_owned(),
        name: name_of(&original_path).to_owned(),
        original_path,
        trashed_at: record
            .map(|r| r.trashed_at.clone())
            .or_else(|| time.map(|t| t.to_rfc3339())),
        is_folder: meta.is_dir(),
    })
}

/// Everything in the trash, newest first.
pub fn list_trash(reader: &VaultReader) -> Result<Vec<TrashEntry>, AetherError> {
    let _guard = lock();
    let vault = Vault::open(reader)?;
    let Some(dir) = trash_dir(&vault)? else {
        return Ok(Vec::new());
    };
    let manifest = read_manifest(&dir);
    let mut entries: Vec<TrashEntry> = std::fs::read_dir(&dir)?
        .filter_map(Result::ok)
        .filter_map(|e| e.file_name().into_string().ok())
        .filter(|n| !n.starts_with('.'))
        .filter_map(|n| describe(&dir, &manifest, &n))
        .collect();
    entries.sort_by(|a, b| {
        b.trashed_at
            .cmp(&a.trashed_at)
            .then_with(|| a.trash_name.cmp(&b.trash_name))
    });
    Ok(entries)
}

/// Put an entry back where it came from. Refuses to overwrite.
pub fn restore(reader: &VaultReader, trash_name: &str) -> Result<Restored, AetherError> {
    let _guard = lock();
    let vault = Vault::open(reader)?;
    if trash_name.is_empty() || trash_name.starts_with('.') || trash_name.contains(['/', '\\']) {
        return Err(invalid(format!("invalid trash entry: {trash_name}")));
    }
    let gone = || invalid("That item is no longer in the trash.");
    let dir = trash_dir(&vault)?.ok_or_else(gone)?;
    let mut manifest = read_manifest(&dir);
    let entry = describe(&dir, &manifest, trash_name).ok_or_else(gone)?;
    let source = dir.join(trash_name);
    if std::fs::symlink_metadata(&source)?.file_type().is_symlink() {
        return Err(invalid("Symbolic links are not restored."));
    }

    // Reuse existing parent folders in their current spelling.
    let mut folder = String::new();
    for part in parent_of(&entry.original_path)
        .split('/')
        .filter(|p| !p.is_empty())
    {
        let spelled = sibling(&vault.abs(&folder), part, None);
        folder = join_rel(&folder, spelled.as_deref().unwrap_or(part));
    }
    let target_folder = fs_guard::create_dir_all_within(&vault.root, &vault.abs(&folder))?;
    let name = name_of(&entry.original_path);
    if let Some(existing) = sibling(&target_folder, name, None) {
        return Err(invalid(format!(
            "Cannot restore: \"{existing}\" already exists in {}. Rename it first.",
            if folder.is_empty() {
                "the vault root"
            } else {
                &folder
            }
        )));
    }
    super::rename_on_disk(&source, &target_folder.join(name), entry.is_folder)?;
    manifest.remove(trash_name);
    // The item is back; a stale manifest line would be harmless.
    let _ = write_manifest(&dir, &manifest);
    Ok(Restored {
        path: vault.ui(&join_rel(&folder, name)),
        is_folder: entry.is_folder,
    })
}

/// Permanently delete the trash contents. Returns the number of entries.
/// Symbolic links are removed themselves, never followed.
pub fn empty_trash(reader: &VaultReader) -> Result<usize, AetherError> {
    let _guard = lock();
    let vault = Vault::open(reader)?;
    let Some(dir) = trash_dir(&vault)? else {
        return Ok(0);
    };
    let mut removed = 0;
    for entry in std::fs::read_dir(&dir)? {
        let entry = entry?;
        let name = entry.file_name();
        if name == MANIFEST {
            continue;
        }
        if entry.file_type()?.is_dir() {
            std::fs::remove_dir_all(entry.path())?;
        } else {
            std::fs::remove_file(entry.path())?;
        }
        if !name.to_string_lossy().starts_with('.') {
            removed += 1;
        }
    }
    let _ = std::fs::remove_file(dir.join(MANIFEST));
    Ok(removed)
}
