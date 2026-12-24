//! Tauri commands for updates: the check (`engine/updater.rs`), and the
//! download and installation the person asks for (`engine/update_install.rs`).

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;

use tauri::{AppHandle, Emitter, Manager, State};

use crate::commands::app_commands::{open_work, QuitGuard, QuitRequested};
use crate::engine::error::AetherError;
use crate::engine::update_install::{self, Next, Package, ReadyUpdate};
use crate::engine::updater::{check_for_updates, latest_release, UpdateInfo, LATEST_RELEASE_URL};

/// Bytes of the running download, for the progress bar.
const PROGRESS_EVENT: &str = "update-progress";

#[derive(Debug, Clone, serde::Serialize)]
struct Progress {
    received: u64,
    total: u64,
}

/// The update on its way into the app.
#[derive(Default)]
pub struct Updates {
    downloading: AtomicBool,
    ready: Mutex<Option<ReadyUpdate>>,
}

fn version(app: &AppHandle) -> String {
    app.package_info().version.to_string()
}

/// Compare the running version with the latest GitHub release.
#[tauri::command]
pub async fn cmd_check_for_updates(app: AppHandle) -> Result<UpdateInfo, String> {
    check_for_updates(&version(&app))
        .await
        .map_err(|e| e.to_string())
}

/// Download the newest version for this copy of the app and check it
/// against the published checksum. Resolves to its version number.
#[tauri::command]
pub async fn cmd_download_update(
    app: AppHandle,
    updates: State<'_, Updates>,
) -> Result<String, AetherError> {
    let say = |text: &str| AetherError::Message(text.to_owned());
    if updates.downloading.swap(true, Ordering::SeqCst) {
        return Err(say("The update is being downloaded already."));
    }
    let work = async {
        let package = Package::of_this_app().ok_or_else(|| {
            say("This copy of AETHER cannot replace itself. Get the new version from the release page.")
        })?;
        let current = version(&app);
        let release = latest_release(LATEST_RELEASE_URL, &current)
            .await?
            .ok_or_else(|| say("You already have the newest version."))?;
        let folder = app
            .path()
            .app_cache_dir()
            .map_err(|e| AetherError::Message(e.to_string()))?
            .join("updates");
        update_install::download(&release, package, &current, &folder, |received, total| {
            let _ = app.emit(PROGRESS_EVENT, Progress { received, total });
        })
        .await
    };
    let result = work.await;
    updates.downloading.store(false, Ordering::SeqCst);
    let ready = result?;
    let version = ready.version.clone();
    if let Ok(mut slot) = updates.ready.lock() {
        *slot = Some(ready);
    }
    Ok(version)
}

/// Install the downloaded version and start it. Unsaved files or running
/// terminals are returned instead unless `confirmed`, so the UI can ask.
#[tauri::command]
pub async fn cmd_install_update(
    app: AppHandle,
    updates: State<'_, Updates>,
    guard: State<'_, QuitGuard>,
    confirmed: bool,
) -> Result<Option<QuitRequested>, AetherError> {
    let ready = updates
        .ready
        .lock()
        .ok()
        .and_then(|slot| slot.clone())
        .ok_or_else(|| AetherError::Message("Download the update first.".to_owned()))?;
    if !confirmed {
        if let Some(open) = open_work(&app) {
            return Ok(Some(open));
        }
    }
    let next = tauri::async_runtime::spawn_blocking(move || ready.install())
        .await
        .map_err(|e| AetherError::Message(e.to_string()))??;
    guard.confirm();
    match next {
        Next::Quit => app.exit(0),
        Next::Restart => app.request_restart(),
    }
    Ok(None)
}
