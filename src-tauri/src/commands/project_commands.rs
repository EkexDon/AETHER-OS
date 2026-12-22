use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::process::Command;

use crate::commands::ide_commands::workspace;
use crate::engine::desktop;
use crate::engine::diagnostics::open_in_file_manager;
use crate::engine::fs_guard;
use crate::engine::projects::{detect_code_folders, detect_language, scan_directory, CodeFolder};
use crate::engine::workspace::Workspace;
use crate::AppState;
use tauri::State;

/// Folder bundles that `open` would launch or install instead of showing.
const BUNDLE_EXTENSIONS: &[&str] = &[
    "app",
    "appex",
    "action",
    "bundle",
    "framework",
    "kext",
    "mdimporter",
    "mpkg",
    "pkg",
    "plugin",
    "prefpane",
    "qlgenerator",
    "saver",
    "service",
    "workflow",
    "xpc",
];

/// Known editor keys: (key, macOS application name, CLI shim).
const KNOWN_EDITORS: &[(&str, &str, &str)] = &[
    ("devin", "Devin", "devin"),
    ("windsurf", "Windsurf", "windsurf"),
    ("cursor", "Cursor", "cursor"),
    ("code", "Visual Studio Code", "code"),
    ("vscode", "Visual Studio Code", "code"),
    ("visual studio code", "Visual Studio Code", "code"),
];

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Project {
    pub name: String,
    pub path: String,
    pub git_branch: Option<String>,
    pub git_status: Option<String>,
    pub last_commit_msg: Option<String>,
    pub last_commit_date: Option<i64>,
    pub language: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ProjectDirsConfig {
    pub directories: Vec<String>,
}

fn run_git(path: &Path, args: &[&str]) -> Option<String> {
    // Read-only queries: no fsmonitor hook from the repository's config, no
    // index refresh lock.
    let mut git = Command::new("git");
    desktop::hide_console(&mut git);
    let output = git
        .args(["-c", "core.fsmonitor=false"])
        .args(args)
        .current_dir(path)
        .env("GIT_OPTIONAL_LOCKS", "0")
        .output()
        .ok()?;
    if !output.status.success() {
        return None;
    }
    Some(String::from_utf8_lossy(&output.stdout).trim().to_owned())
}

fn git_info(path: &Path) -> (Option<String>, Option<String>, Option<String>, Option<i64>) {
    let branch = run_git(path, &["rev-parse", "--abbrev-ref", "HEAD"]).filter(|b| !b.is_empty());

    let status = run_git(path, &["status", "--porcelain"]).map(|porcelain| {
        let lines: Vec<&str> = porcelain.lines().filter(|l| !l.trim().is_empty()).collect();
        if lines.is_empty() {
            "clean".to_owned()
        } else {
            let modified = lines.iter().filter(|l| !l.starts_with("??")).count();
            let untracked = lines.iter().filter(|l| l.starts_with("??")).count();
            let mut parts = Vec::new();
            if modified > 0 {
                parts.push(format!("{modified} modified"));
            }
            if untracked > 0 {
                parts.push(format!("{untracked} untracked"));
            }
            parts.join(", ")
        }
    });

    let last_commit = run_git(path, &["log", "-1", "--format=%s|%ct"]);
    let (msg, date) = match last_commit {
        Some(line) => {
            let mut split = line.rsplitn(2, '|');
            let ts = split.next().and_then(|s| s.parse::<i64>().ok());
            let m = split.next().map(|s| s.to_owned());
            (m, ts)
        }
        None => (None, None),
    };

    (branch, status, msg, date)
}

/// Folders a project path from the UI may live in: the configured project
/// folders, the vault and the file-search folders (canonical).
fn allowed_roots(state: &State<'_, AppState>) -> Vec<PathBuf> {
    let mut roots = workspace(state).roots().to_vec();
    roots.extend(
        state
            .search
            .settings()
            .file_roots
            .iter()
            .filter_map(|r| std::fs::canonicalize(r).ok()),
    );
    roots
}

/// Resolve an existing path inside `roots` (symlinks resolved).
fn resolve_in_roots(roots: &[PathBuf], path: &str) -> Result<PathBuf, String> {
    Workspace::new(roots)
        .resolve_existing(path)
        .map_err(|e| e.to_string())
}

/// Resolve a folder to reveal: an existing directory inside `roots` that is
/// not an application or installer bundle (which `open` would launch).
fn resolve_folder_in_roots(roots: &[PathBuf], path: &str) -> Result<PathBuf, String> {
    let dir = resolve_in_roots(roots, path)?;
    if !dir.is_dir() {
        return Err(format!("not a folder: {}", dir.display()));
    }
    let is_bundle = dir
        .extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| BUNDLE_EXTENSIONS.contains(&e.to_ascii_lowercase().as_str()));
    if is_bundle {
        return Err(format!(
            "refusing to open an application or installer bundle: {}",
            dir.display()
        ));
    }
    Ok(dir)
}

/// The editor to launch: a known key (`devin`, `cursor`, …) maps to its app
/// name and CLI shim; anything else must be a plain macOS application name
/// (no path separators, no leading `-` or `.`, no control characters) and is
/// only ever launched through `open -a`.
fn resolve_editor(requested: &str) -> Result<(String, Option<&'static str>), String> {
    let key = requested.trim();
    if let Some((_, app, cli)) = KNOWN_EDITORS
        .iter()
        .find(|(k, _, _)| k.eq_ignore_ascii_case(key))
    {
        return Ok(((*app).to_owned(), Some(*cli)));
    }
    let valid = !key.is_empty()
        && key.chars().count() <= 100
        && !key.starts_with(['-', '.'])
        && !key
            .chars()
            .any(|c| c.is_control() || matches!(c, '/' | '\\' | ':'));
    if !valid {
        return Err(format!("invalid editor application name: {requested:?}"));
    }
    Ok((key.to_owned(), None))
}

/// Validate a project folder before it is added: an absolute path to an
/// existing directory that is not a filesystem root, a system folder or
/// inside the app data folder (`config_dir`). Returns the trimmed path.
fn validate_project_dir(dir: &str, config_dir: &Path) -> Result<String, String> {
    let trimmed = dir.trim();
    let path = Path::new(trimmed);
    if trimmed.is_empty() || trimmed.contains('\0') || !path.is_absolute() {
        return Err(format!(
            "project folder must be an absolute path: {trimmed:?}"
        ));
    }
    let canonical = std::fs::canonicalize(path)
        .map_err(|_| format!("project folder does not exist: {trimmed}"))?;
    if !canonical.is_dir() {
        return Err(format!("not a folder: {trimmed}"));
    }
    if fs_guard::is_system_location(&canonical) {
        return Err(format!(
            "a filesystem root or system folder cannot be a project folder: {trimmed}"
        ));
    }
    if let Ok(data) = std::fs::canonicalize(config_dir) {
        if canonical.starts_with(&data) {
            return Err("the AETHER-OS data folder cannot be a project folder".to_owned());
        }
    }
    Ok(trimmed.to_owned())
}

/// Find code projects below `directories`. Only folders inside the
/// configured project folders or the vault are scanned; others are skipped
/// like missing ones.
/// The usual code folders in the home folder that hold projects.
#[tauri::command]
pub async fn cmd_detect_code_folders(app: tauri::AppHandle) -> Result<Vec<CodeFolder>, String> {
    use tauri::Manager;
    let home = app
        .path()
        .home_dir()
        .map_err(|e| format!("cannot find your home folder: {e}"))?;
    tauri::async_runtime::spawn_blocking(move || detect_code_folders(&home))
        .await
        .map_err(|e| format!("the search was interrupted: {e}"))
}

#[tauri::command]
pub async fn cmd_scan_projects(
    state: State<'_, AppState>,
    directories: Vec<String>,
) -> Result<Vec<Project>, String> {
    let roots = workspace(&state).roots().to_vec();
    let mut projects = Vec::new();
    let mut seen = std::collections::HashSet::new();

    for dir_str in &directories {
        let Ok(dir) = resolve_in_roots(&roots, dir_str) else {
            continue;
        };
        for path in scan_directory(&dir) {
            let path_str = path.to_string_lossy().to_string();
            if !seen.insert(path_str.clone()) {
                continue;
            }
            let name = path
                .file_name()
                .map(|n| n.to_string_lossy().to_string())
                .unwrap_or_else(|| path_str.clone());
            let language = detect_language(&path).to_owned();
            let (git_branch, git_status, last_commit_msg, last_commit_date) = git_info(&path);
            projects.push(Project {
                name,
                path: path_str,
                git_branch,
                git_status,
                last_commit_msg,
                last_commit_date,
                language,
            });
        }
    }

    projects.sort_by_key(|p| std::cmp::Reverse(p.last_commit_date.unwrap_or(0)));
    Ok(projects)
}

/// Open a project (or file) in an external editor (default: Devin). The
/// path must lie inside the project folders, the vault or the file-search
/// folders.
#[tauri::command]
pub async fn cmd_open_project(
    state: State<'_, AppState>,
    path: String,
    editor: Option<String>,
) -> Result<(), String> {
    let target = resolve_in_roots(&allowed_roots(&state), &path)?;
    let requested = editor.unwrap_or_else(|| "devin".to_owned());
    let (app_name, cli) = resolve_editor(&requested)?;

    // macOS: `open -a` works even when the editor's CLI shim (`code`,
    // `cursor`, `windsurf`, `devin`) is not installed, with the shim as the
    // fallback. Windows / Linux: the shim (known editors only). The
    // canonical target is absolute, so it is never mistaken for an option.
    desktop::open_in_editor(&app_name, cli, &target)
}

/// Open a new terminal window in a project folder (Terminal on macOS,
/// Windows Terminal / PowerShell on Windows, the desktop's terminal
/// emulator on Linux).
#[tauri::command]
pub async fn cmd_open_in_terminal(state: State<'_, AppState>, path: String) -> Result<(), String> {
    let dir = resolve_folder_in_roots(&allowed_roots(&state), &path)?;
    desktop::open_terminal_at(&dir).map_err(|e| e.to_string())
}

/// Show a project folder in the file manager (Finder, Explorer, the
/// desktop's default via `xdg-open`).
#[tauri::command]
pub async fn cmd_open_in_finder(state: State<'_, AppState>, path: String) -> Result<(), String> {
    let dir = resolve_folder_in_roots(&allowed_roots(&state), &path)?;
    open_in_file_manager(&dir).map_err(|e| format!("Failed to open the folder: {e}"))
}

#[tauri::command]
pub async fn cmd_get_project_dirs(state: State<'_, AppState>) -> Result<Vec<String>, String> {
    let config_path = state.vault.config_dir().join("project_dirs.json");
    if !config_path.exists() {
        return Ok(vec![]);
    }
    let content = std::fs::read_to_string(&config_path).map_err(|e| e.to_string())?;
    let config: ProjectDirsConfig = serde_json::from_str(&content).map_err(|e| e.to_string())?;
    Ok(config.directories)
}

#[tauri::command]
pub async fn cmd_add_project_dir(
    state: State<'_, AppState>,
    dir: String,
) -> Result<Vec<String>, String> {
    let dir = validate_project_dir(&dir, state.vault.config_dir())?;
    let config_path = state.vault.config_dir().join("project_dirs.json");
    let mut directories = if config_path.exists() {
        let content = std::fs::read_to_string(&config_path).map_err(|e| e.to_string())?;
        let config: ProjectDirsConfig =
            serde_json::from_str(&content).unwrap_or(ProjectDirsConfig {
                directories: vec![],
            });
        config.directories
    } else {
        vec![]
    };
    if !directories.contains(&dir) {
        directories.push(dir);
    }
    let config = ProjectDirsConfig {
        directories: directories.clone(),
    };
    let content = serde_json::to_string_pretty(&config).map_err(|e| e.to_string())?;
    std::fs::write(&config_path, content).map_err(|e| e.to_string())?;
    Ok(directories)
}

#[tauri::command]
pub async fn cmd_remove_project_dir(
    state: State<'_, AppState>,
    dir: String,
) -> Result<Vec<String>, String> {
    let config_path = state.vault.config_dir().join("project_dirs.json");
    let mut directories = if config_path.exists() {
        let content = std::fs::read_to_string(&config_path).map_err(|e| e.to_string())?;
        let config: ProjectDirsConfig =
            serde_json::from_str(&content).unwrap_or(ProjectDirsConfig {
                directories: vec![],
            });
        config.directories
    } else {
        vec![]
    };
    directories.retain(|d| d != &dir);
    let config = ProjectDirsConfig {
        directories: directories.clone(),
    };
    let content = serde_json::to_string_pretty(&config).map_err(|e| e.to_string())?;
    std::fs::write(&config_path, content).map_err(|e| e.to_string())?;
    Ok(directories)
}

#[cfg(test)]
mod tests {
    use super::{resolve_editor, resolve_folder_in_roots, resolve_in_roots, validate_project_dir};

    /// Table: good path, `..` path, symlink escape, absolute outside path.
    #[test]
    fn project_paths_must_stay_inside_the_roots() {
        let root_dir = tempfile::tempdir().expect("root");
        let outside = tempfile::tempdir().expect("outside");
        let root = std::fs::canonicalize(root_dir.path()).expect("canonicalize");
        std::fs::create_dir(root.join("app")).expect("mkdir");
        #[cfg(unix)]
        std::os::unix::fs::symlink(outside.path(), root.join("escape")).expect("symlink");
        let roots = vec![root.clone()];
        let dotdot = format!(
            "{}/../{}",
            root.display(),
            outside.path().file_name().unwrap().to_string_lossy()
        );
        let cases = vec![
            (root.join("app").display().to_string(), true),
            (dotdot, false),
            (outside.path().display().to_string(), false),
            #[cfg(unix)]
            (root.join("escape").display().to_string(), false),
        ];
        for (path, ok) in cases {
            assert_eq!(resolve_in_roots(&roots, &path).is_ok(), ok, "{path}");
        }
    }

    #[test]
    fn folders_to_reveal_are_directories_but_not_bundles() {
        let root_dir = tempfile::tempdir().expect("root");
        let root = std::fs::canonicalize(root_dir.path()).expect("canonicalize");
        std::fs::create_dir_all(root.join("project")).expect("mkdir");
        std::fs::create_dir_all(root.join("Tool.app/Contents")).expect("mkdir");
        std::fs::write(root.join("file.txt"), "").expect("file");
        let roots = vec![root.clone()];
        assert!(resolve_folder_in_roots(&roots, &root.join("project").to_string_lossy()).is_ok());
        assert!(resolve_folder_in_roots(&roots, &root.join("Tool.app").to_string_lossy()).is_err());
        assert!(resolve_folder_in_roots(&roots, &root.join("file.txt").to_string_lossy()).is_err());
    }

    #[test]
    fn editors_are_known_keys_or_plain_app_names() {
        assert_eq!(
            resolve_editor("code").unwrap(),
            ("Visual Studio Code".to_owned(), Some("code"))
        );
        assert_eq!(resolve_editor("Cursor").unwrap().1, Some("cursor"));
        assert_eq!(resolve_editor("Zed").unwrap(), ("Zed".to_owned(), None));
        for bad in [
            "",
            "/usr/bin/python3",
            "../evil",
            "-a",
            ".hidden",
            "a\nb",
            "C:x",
        ] {
            assert!(resolve_editor(bad).is_err(), "{bad:?}");
        }
    }

    #[test]
    fn project_dirs_are_validated_before_they_are_added() {
        let data = tempfile::tempdir().expect("data");
        let projects = tempfile::tempdir().expect("projects");
        let ok = |d: &str| validate_project_dir(d, data.path()).is_ok();
        assert!(ok(&projects.path().to_string_lossy()));
        assert!(!ok("relative/dir"));
        assert!(!ok("/"));
        assert!(!ok("/usr"));
        assert!(!ok(&data.path().to_string_lossy()));
        std::fs::create_dir(data.path().join("tasks")).expect("mkdir");
        assert!(!ok(&data.path().join("tasks").to_string_lossy()));
        assert!(!ok("/definitely/not/here/xyz"));
    }
}
