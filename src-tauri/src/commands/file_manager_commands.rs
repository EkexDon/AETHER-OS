//! The file manager (`engine/file_manager.rs`).

use crate::engine::fs_guard::UiPath as _;
use std::sync::Arc;

use tauri::{AppHandle, Manager, State};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons};

use crate::engine::diagnostics::open_in_file_manager;
use crate::engine::error::AetherError;
use crate::engine::file_manager::{FileEntry, FileFacts, FileKind, FileManager, Listing, Place};
use crate::AppState;

type Res<T> = Result<T, AetherError>;

/// Run disk work off the async runtime.
async fn with_files<T: Send + 'static>(
    state: &State<'_, AppState>,
    work: impl FnOnce(&FileManager) -> Res<T> + Send + 'static,
) -> Res<T> {
    let files: Arc<FileManager> = state.files.clone();
    tauri::async_runtime::spawn_blocking(move || work(&files))
        .await
        .map_err(|e| AetherError::Message(format!("The work was interrupted ({e}).")))?
}

/// Whether file access was granted.
#[tauri::command]
pub async fn cmd_fm_enabled(state: State<'_, AppState>) -> Res<bool> {
    Ok(state.files.enabled())
}

/// Ask for file access in a system dialog the web content cannot answer;
/// resolves to the decision.
#[tauri::command]
pub async fn cmd_fm_enable(app: AppHandle, state: State<'_, AppState>) -> Res<bool> {
    if state.files.enabled() {
        return Ok(true);
    }
    let agreed = tauri::async_runtime::spawn_blocking(move || {
        app.dialog()
            .message("AETHER can then show, move and delete files in your home folder and on your drives. Hidden folders, keys and system folders stay closed. You can switch this off in Settings at any time.")
            .title("Open your folders in AETHER?")
            .buttons(MessageDialogButtons::OkCancelCustom(
                "Allow".into(),
                "Not now".into(),
            ))
            .blocking_show()
    })
    .await
    .unwrap_or(false);
    if agreed {
        state.files.set_enabled(true)?;
    }
    Ok(agreed)
}

/// Take file access back.
#[tauri::command]
pub async fn cmd_fm_disable(state: State<'_, AppState>) -> Res<()> {
    state.files.set_enabled(false)
}

#[tauri::command]
pub async fn cmd_fm_places(state: State<'_, AppState>) -> Res<Vec<Place>> {
    with_files(&state, |f| Ok(f.places())).await
}

#[tauri::command]
pub async fn cmd_fm_add_place(state: State<'_, AppState>, path: String) -> Res<Vec<Place>> {
    with_files(&state, move |f| {
        f.add_place(&path)?;
        Ok(f.places())
    })
    .await
}

#[tauri::command]
pub async fn cmd_fm_remove_place(state: State<'_, AppState>, path: String) -> Res<Vec<Place>> {
    with_files(&state, move |f| {
        f.remove_place(&path)?;
        Ok(f.places())
    })
    .await
}

#[tauri::command]
pub async fn cmd_fm_list(state: State<'_, AppState>, path: String, hidden: bool) -> Res<Listing> {
    with_files(&state, move |f| f.list(&path, hidden)).await
}

#[tauri::command]
pub async fn cmd_fm_find(
    state: State<'_, AppState>,
    path: String,
    query: String,
) -> Res<Vec<FileEntry>> {
    with_files(&state, move |f| f.find(&path, &query)).await
}

#[tauri::command]
pub async fn cmd_fm_collect(state: State<'_, AppState>, kind: FileKind) -> Res<Vec<FileEntry>> {
    with_files(&state, move |f| f.collect(kind)).await
}

#[tauri::command]
pub async fn cmd_fm_facts(state: State<'_, AppState>, paths: Vec<String>) -> Res<FileFacts> {
    with_files(&state, move |f| f.facts(&paths)).await
}

#[tauri::command]
pub async fn cmd_fm_create_folder(
    state: State<'_, AppState>,
    parent: String,
    name: String,
) -> Res<String> {
    with_files(&state, move |f| f.create_folder(&parent, &name)).await
}

#[tauri::command]
pub async fn cmd_fm_create_file(
    state: State<'_, AppState>,
    parent: String,
    name: String,
) -> Res<String> {
    with_files(&state, move |f| f.create_file(&parent, &name)).await
}

/// Make a ZIP of the items next to them; resolves to the new file.
#[tauri::command]
pub async fn cmd_fm_compress(state: State<'_, AppState>, paths: Vec<String>) -> Res<String> {
    with_files(&state, move |f| f.compress(&paths)).await
}

#[tauri::command]
pub async fn cmd_fm_rename(state: State<'_, AppState>, path: String, name: String) -> Res<String> {
    with_files(&state, move |f| f.rename(&path, &name)).await
}

#[tauri::command]
pub async fn cmd_fm_move(
    state: State<'_, AppState>,
    paths: Vec<String>,
    folder: String,
) -> Res<Vec<String>> {
    with_files(&state, move |f| f.move_into(&paths, &folder)).await
}

#[tauri::command]
pub async fn cmd_fm_copy(
    state: State<'_, AppState>,
    paths: Vec<String>,
    folder: String,
) -> Res<Vec<String>> {
    with_files(&state, move |f| f.copy_into(&paths, &folder)).await
}

/// Move items to the system trash.
#[tauri::command]
pub async fn cmd_fm_trash(state: State<'_, AppState>, paths: Vec<String>) -> Res<()> {
    with_files(&state, move |f| {
        trash::delete_all(f.trashable(&paths)?)
            .map_err(|e| AetherError::Message(format!("The trash did not take it: {e}")))
    })
    .await
}

/// The beginning of a text file; `null` when it is no text.
#[tauri::command]
pub async fn cmd_fm_read_text(state: State<'_, AppState>, path: String) -> Res<Option<String>> {
    with_files(&state, move |f| f.read_text(&path)).await
}

/// Save a text file that was changed in the preview; `before` is what was
/// read, so changes of other programs are never lost.
#[tauri::command]
pub async fn cmd_fm_write_text(
    state: State<'_, AppState>,
    path: String,
    before: String,
    text: String,
) -> Res<()> {
    with_files(&state, move |f| f.write_text(&path, &before, &text)).await
}

/// Let the window load one picture, film, song or PDF; resolves to its real path.
#[tauri::command]
pub async fn cmd_fm_allow_media(
    app: AppHandle,
    state: State<'_, AppState>,
    path: String,
) -> Res<String> {
    let path = with_files(&state, move |f| f.resolve(&path)).await?;
    app.asset_protocol_scope()
        .allow_file(&path)
        .map_err(|e| AetherError::Message(format!("The file cannot be shown: {e}")))?;
    Ok(path.ui())
}

/// Open a file with its usual app.
#[tauri::command]
pub async fn cmd_fm_open(state: State<'_, AppState>, path: String) -> Res<()> {
    let path = with_files(&state, move |f| f.openable(&path)).await?;
    open_in_file_manager(&path).map_err(|e| AetherError::Message(e.to_string()))
}

/// Show an item in the system's own file manager.
#[tauri::command]
pub async fn cmd_fm_reveal(state: State<'_, AppState>, path: String) -> Res<()> {
    let path = with_files(&state, move |f| f.resolve(&path)).await?;
    let folder = if path.is_dir() {
        path
    } else {
        path.parent().map(|p| p.to_path_buf()).unwrap_or(path)
    };
    open_in_file_manager(&folder).map_err(|e| AetherError::Message(e.to_string()))
}
