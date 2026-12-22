//! Control center, app icons and ending processes (`engine/system_controls.rs`).

use crate::engine::fs_guard::UiPath as _;
use base64::Engine as _;
use tauri::{AppHandle, Manager, State};

use crate::engine::error::AetherError;
use crate::engine::search_index::apps::{default_app_roots, resolve_app_path};
use crate::engine::system_controls::{self, ControlState, Shot, SystemControls};
use crate::AppState;

type Res<T> = Result<T, AetherError>;

async fn with_controls<T: Send + 'static>(
    state: &State<'_, AppState>,
    work: impl FnOnce(&SystemControls) -> Res<T> + Send + 'static,
) -> Res<T> {
    let controls = state.controls.clone();
    tauri::async_runtime::spawn_blocking(move || work(&controls))
        .await
        .map_err(|e| AetherError::Message(format!("The work was interrupted ({e}).")))?
}

#[tauri::command]
pub async fn cmd_controls_state(state: State<'_, AppState>) -> Res<ControlState> {
    with_controls(&state, |c| Ok(c.state())).await
}

#[tauri::command]
pub async fn cmd_controls_set_volume(
    state: State<'_, AppState>,
    level: u8,
    muted: bool,
) -> Res<()> {
    with_controls(&state, move |c| c.set_volume(level, muted)).await
}

#[tauri::command]
pub async fn cmd_controls_set_wifi(state: State<'_, AppState>, on: bool) -> Res<()> {
    with_controls(&state, move |c| c.set_wifi(on)).await
}

#[tauri::command]
pub async fn cmd_controls_set_awake(state: State<'_, AppState>, on: bool) -> Res<()> {
    with_controls(&state, move |c| c.set_awake(on)).await
}

/// Take a screenshot to the desktop; resolves to its path, or `null` when
/// it was cancelled.
#[tauri::command]
pub async fn cmd_controls_screenshot(
    app: AppHandle,
    state: State<'_, AppState>,
    shot: Shot,
) -> Res<Option<String>> {
    let folder = app
        .path()
        .desktop_dir()
        .or_else(|_| app.path().home_dir())
        .map_err(|e| AetherError::Message(format!("No place for the picture: {e}")))?;
    with_controls(&state, move |c| {
        Ok(c.screenshot(shot, &folder)?.map(|p| p.ui()))
    })
    .await
}

/// Ask a process to end.
#[tauri::command]
pub async fn cmd_quit_process(pid: u32) -> Res<()> {
    system_controls::quit_process(pid)
}

/// An installed app's icon as a data URL, `null` when it has none.
#[tauri::command]
pub async fn cmd_app_icon(app: AppHandle, path: String) -> Res<Option<String>> {
    #[cfg(windows)]
    if path.starts_with("shell:") {
        let png = tauri::async_runtime::spawn_blocking(move || {
            crate::engine::windows_shell::app_icon(&path, 96)
        })
        .await
        .ok()
        .flatten();
        return Ok(png.map(as_data_url));
    }
    let bundle = resolve_app_path(&path, &default_app_roots())?;
    let cache = app
        .path()
        .app_cache_dir()
        .map_err(|e| AetherError::Message(e.to_string()))?
        .join("app-icons");
    let png =
        tauri::async_runtime::spawn_blocking(move || system_controls::app_icon(&bundle, &cache))
            .await
            .ok()
            .flatten();
    Ok(png.map(as_data_url))
}

fn as_data_url(png: Vec<u8>) -> String {
    format!(
        "data:image/png;base64,{}",
        base64::engine::general_purpose::STANDARD.encode(png)
    )
}
