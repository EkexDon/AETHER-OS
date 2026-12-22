//! Commands of the `files` feature: rename, move, duplicate, trash and
//! restore notes and folders (see `engine/note_files.rs`).

use tauri::State;

use crate::engine::error::AetherError;
use crate::engine::note_files::{self, FileChange, Restored, TrashEntry, Trashed};
use crate::engine::vault_reader::VaultReader;
use crate::AppState;
use std::sync::Arc;

/// Run a file operation off the async runtime (it reads the whole vault).
async fn run<T, F>(state: &State<'_, AppState>, op: F) -> Result<T, String>
where
    T: Send + 'static,
    F: FnOnce(&VaultReader) -> Result<T, AetherError> + Send + 'static,
{
    let vault: Arc<VaultReader> = state.vault.clone();
    tauri::async_runtime::spawn_blocking(move || op(&vault))
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn cmd_files_rename(
    state: State<'_, AppState>,
    path: String,
    new_name: String,
) -> Result<FileChange, String> {
    run(&state, move |v| note_files::rename(v, &path, &new_name)).await
}

#[tauri::command]
pub async fn cmd_files_move(
    state: State<'_, AppState>,
    path: String,
    target_folder: String,
) -> Result<FileChange, String> {
    run(&state, move |v| {
        note_files::move_to(v, &path, &target_folder)
    })
    .await
}

#[tauri::command]
pub async fn cmd_files_duplicate(
    state: State<'_, AppState>,
    path: String,
) -> Result<String, String> {
    run(&state, move |v| note_files::duplicate(v, &path)).await
}

#[tauri::command]
pub async fn cmd_files_create_folder(
    state: State<'_, AppState>,
    rel_path: String,
) -> Result<String, String> {
    run(&state, move |v| note_files::create_folder(v, &rel_path)).await
}

#[tauri::command]
pub async fn cmd_files_list_folders(state: State<'_, AppState>) -> Result<Vec<String>, String> {
    run(&state, note_files::list_folders).await
}

#[tauri::command]
pub async fn cmd_files_trash(state: State<'_, AppState>, path: String) -> Result<Trashed, String> {
    run(&state, move |v| {
        note_files::trash(v, &path, chrono::Local::now())
    })
    .await
}

#[tauri::command]
pub async fn cmd_files_list_trash(state: State<'_, AppState>) -> Result<Vec<TrashEntry>, String> {
    run(&state, note_files::list_trash).await
}

#[tauri::command]
pub async fn cmd_files_restore(
    state: State<'_, AppState>,
    trash_name: String,
) -> Result<Restored, String> {
    run(&state, move |v| note_files::restore(v, &trash_name)).await
}

#[tauri::command]
pub async fn cmd_files_empty_trash(state: State<'_, AppState>) -> Result<usize, String> {
    run(&state, note_files::empty_trash).await
}
