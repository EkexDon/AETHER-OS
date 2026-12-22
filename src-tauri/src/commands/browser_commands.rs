use crate::engine::fs_guard::UiPath as _;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde::Serialize;
use tauri::webview::{DownloadEvent, WebviewBuilder};
use tauri::{AppHandle, Emitter, LogicalPosition, LogicalSize, Manager, State, WebviewUrl};

use crate::engine::browser::{validate_webview_url, BrowserInfo};
use crate::AppState;

/// Label prefix of every embedded browser webview.
const WEBVIEW_PREFIX: &str = "browser-webview-";

fn lock<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
}

/// Only webviews created by [`cmd_browser_webview_open`] may be controlled
/// from the browser commands — never the app's own window.
fn check_label(label: &str) -> Result<(), String> {
    let valid = label
        .strip_prefix(WEBVIEW_PREFIX)
        .is_some_and(|n| !n.is_empty() && n.len() <= 10 && n.bytes().all(|b| b.is_ascii_digit()));
    if valid {
        Ok(())
    } else {
        Err(format!("not an embedded browser webview: {label:?}"))
    }
}

fn browser_webview(app: &AppHandle, label: &str) -> Result<tauri::Webview, String> {
    check_label(label)?;
    app.get_webview(label)
        .ok_or_else(|| format!("Webview {} not found", label))
}

const BROWSER_USER_AGENT: &str = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36";

/// Tracks embedded browser webviews (label -> current URL).
/// The webviews themselves live in Tauri's window manager and are
/// retrieved via `app.get_webview(label)`.
pub struct BrowserWebviews {
    urls: Mutex<HashMap<String, String>>,
    counter: Mutex<u32>,
}

impl BrowserWebviews {
    pub fn new() -> Self {
        Self {
            urls: Mutex::new(HashMap::new()),
            counter: Mutex::new(0),
        }
    }

    fn next_label(&self) -> String {
        let mut c = lock(&self.counter);
        *c += 1;
        format!("{WEBVIEW_PREFIX}{}", *c)
    }

    fn insert(&self, label: String, url: String) {
        lock(&self.urls).insert(label, url);
    }

    fn remove(&self, label: &str) {
        lock(&self.urls).remove(label);
    }

    fn list(&self) -> Vec<(String, String)> {
        lock(&self.urls)
            .iter()
            .map(|(k, v)| (k.clone(), v.clone()))
            .collect()
    }
}

#[derive(Clone, Serialize)]
struct BrowserNavPayload {
    label: String,
    url: String,
}

#[derive(Clone, Serialize)]
struct BrowserTitlePayload {
    label: String,
    title: String,
}

/// `folder/name`, numbered when taken: a download never replaces a file.
fn unused_path(folder: &Path, name: &str) -> PathBuf {
    let (stem, ext) = match name.rsplit_once('.') {
        Some((stem, ext)) if !stem.is_empty() => (stem, format!(".{ext}")),
        _ => (name, String::new()),
    };
    std::iter::once(folder.join(name))
        .chain((2..1000).map(|n| folder.join(format!("{stem} {n}{ext}"))))
        .find(|p| p.symlink_metadata().is_err())
        .unwrap_or_else(|| folder.join(format!("{}-{name}", uuid::Uuid::new_v4())))
}

#[tauri::command]
pub async fn cmd_browser_info(state: State<'_, AppState>) -> Result<BrowserInfo, String> {
    Ok(state.browser.info())
}

#[tauri::command]
pub async fn cmd_browser_open(state: State<'_, AppState>, url: String) -> Result<(), String> {
    state.browser.open_url(&url).map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn cmd_browser_open_librewolf(
    state: State<'_, AppState>,
    url: String,
) -> Result<(), String> {
    state
        .browser
        .open_in_librewolf(&url)
        .map_err(|e| e.to_string())
}

/// Open a URL in a native webview embedded as a subview of the main window.
/// Coordinates are logical pixels relative to the main window's content area
/// (identical to getBoundingClientRect() values from the frontend).
#[tauri::command]
pub async fn cmd_browser_webview_open(
    app: AppHandle,
    state: State<'_, AppState>,
    url: String,
    x: f64,
    y: f64,
    width: f64,
    height: f64,
) -> Result<String, String> {
    let parsed = validate_webview_url(&url).map_err(|e| e.to_string())?;
    let label = state.browser_webviews.next_label();

    let main_window = app
        .get_window("main")
        .ok_or_else(|| "Main window not found".to_string())?;

    let nav_handle = app.clone();
    let nav_label = label.clone();
    let title_handle = app.clone();
    let title_label = label.clone();

    let window_handle = app.clone();
    let download_handle = app.clone();

    let builder = WebviewBuilder::new(&label, WebviewUrl::External(parsed))
        .user_agent(BROWSER_USER_AGENT)
        .devtools(true)
        .on_navigation(move |nav_url| {
            let _ = nav_handle.emit(
                "browser-webview-nav",
                BrowserNavPayload {
                    label: nav_label.clone(),
                    url: nav_url.to_string(),
                },
            );
            true
        })
        // Links that want a window of their own become tabs.
        .on_new_window(move |url, _features| {
            if validate_webview_url(url.as_str()).is_ok() {
                let _ = window_handle.emit("browser-webview-new-tab", url.to_string());
            }
            tauri::webview::NewWindowResponse::Deny
        })
        .on_download(move |_webview, event| {
            match event {
                DownloadEvent::Requested { destination, .. } => {
                    let Ok(folder) = download_handle.path().download_dir() else {
                        return false;
                    };
                    let name = destination
                        .file_name()
                        .map(|n| n.ui())
                        .unwrap_or_else(|| "download".to_owned());
                    *destination = unused_path(&folder, &name);
                }
                DownloadEvent::Finished { success, .. } => {
                    let _ = download_handle.emit("browser-webview-download", success);
                }
                _ => {}
            }
            true
        })
        .on_document_title_changed(move |_webview, title| {
            let _ = title_handle.emit(
                "browser-webview-title",
                BrowserTitlePayload {
                    label: title_label.clone(),
                    title,
                },
            );
        });

    let page = main_window
        .add_child(
            builder,
            LogicalPosition::new(x, y),
            LogicalSize::new(width.max(1.0), height.max(1.0)),
        )
        .map_err(|e| format!("Failed to create embedded webview: {e}"))?;
    set_place(&page, x, y, width, height)?;

    state.browser_webviews.insert(label.clone(), url);
    Ok(label)
}

/// Resize/reposition an embedded browser webview.
#[tauri::command]
pub async fn cmd_browser_webview_set_bounds(
    app: AppHandle,
    label: String,
    x: f64,
    y: f64,
    width: f64,
    height: f64,
) -> Result<(), String> {
    set_place(&browser_webview(&app, &label)?, x, y, width, height)
}

/// Move a page to its place in the window.
fn set_place(page: &tauri::Webview, x: f64, y: f64, width: f64, height: f64) -> Result<(), String> {
    #[cfg(target_os = "linux")]
    let done = {
        use crate::engine::linux_webview::{place, Place};
        place(
            page,
            Place {
                x,
                y,
                width,
                height,
            },
        )
    };
    #[cfg(not(target_os = "linux"))]
    let done = page.set_bounds(tauri::Rect {
        position: LogicalPosition::new(x, y).into(),
        size: LogicalSize::new(width.max(1.0), height.max(1.0)).into(),
    });
    done.map_err(|e| format!("Failed to set bounds: {e}"))
}

#[tauri::command]
pub async fn cmd_browser_webview_show(app: AppHandle, label: String) -> Result<(), String> {
    let webview = browser_webview(&app, &label)?;
    webview.show().map_err(|e| format!("Failed to show: {e}"))?;
    Ok(())
}

#[tauri::command]
pub async fn cmd_browser_webview_hide(app: AppHandle, label: String) -> Result<(), String> {
    let webview = browser_webview(&app, &label)?;
    webview.hide().map_err(|e| format!("Failed to hide: {e}"))?;
    Ok(())
}

/// Close an embedded browser webview and remove it from tracking.
#[tauri::command]
pub async fn cmd_browser_webview_close(
    app: AppHandle,
    state: State<'_, AppState>,
    label: String,
) -> Result<(), String> {
    check_label(&label)?;
    if let Some(webview) = app.get_webview(&label) {
        webview
            .close()
            .map_err(|e| format!("Failed to close webview: {e}"))?;
    }
    state.browser_webviews.remove(&label);
    Ok(())
}

/// Navigate an embedded browser webview to a new URL.
#[tauri::command]
pub async fn cmd_browser_webview_navigate(
    app: AppHandle,
    state: State<'_, AppState>,
    label: String,
    url: String,
) -> Result<(), String> {
    let webview = browser_webview(&app, &label)?;
    let parsed = validate_webview_url(&url).map_err(|e| e.to_string())?;
    webview
        .navigate(parsed)
        .map_err(|e| format!("Failed to navigate: {e}"))?;
    state.browser_webviews.insert(label, url);
    Ok(())
}

#[tauri::command]
pub async fn cmd_browser_webview_back(app: AppHandle, label: String) -> Result<(), String> {
    let webview = browser_webview(&app, &label)?;
    webview
        .eval("window.history.back();")
        .map_err(|e| format!("Failed to go back: {e}"))?;
    Ok(())
}

#[tauri::command]
pub async fn cmd_browser_webview_forward(app: AppHandle, label: String) -> Result<(), String> {
    let webview = browser_webview(&app, &label)?;
    webview
        .eval("window.history.forward();")
        .map_err(|e| format!("Failed to go forward: {e}"))?;
    Ok(())
}

#[tauri::command]
pub async fn cmd_browser_webview_reload(app: AppHandle, label: String) -> Result<(), String> {
    let webview = browser_webview(&app, &label)?;
    webview
        .eval("window.location.reload();")
        .map_err(|e| format!("Failed to reload: {e}"))?;
    Ok(())
}

/// List all open embedded browser webviews (label, url).
#[tauri::command]
pub async fn cmd_browser_webview_list(
    state: State<'_, AppState>,
) -> Result<Vec<(String, String)>, String> {
    Ok(state.browser_webviews.list())
}

/// Hide all embedded browser webviews (e.g. when leaving the browser view).
#[tauri::command]
pub async fn cmd_browser_webview_hide_all(app: AppHandle) -> Result<(), String> {
    for webview in app.webviews().values() {
        if check_label(webview.label()).is_ok() {
            let _ = webview.hide();
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_embedded_browser_labels_are_accepted() {
        assert!(check_label("browser-webview-1").is_ok());
        assert!(check_label("browser-webview-42").is_ok());
        for bad in [
            "main",
            "browser-webview-",
            "browser-webview-x",
            "browser-webview-1/..",
            "",
        ] {
            assert!(check_label(bad).is_err(), "{bad:?}");
        }
        let wv = BrowserWebviews::new();
        assert!(check_label(&wv.next_label()).is_ok());
    }

    #[test]
    fn a_download_never_replaces_a_file() {
        let dir = tempfile::tempdir().expect("dir");
        assert_eq!(unused_path(dir.path(), "a.pdf"), dir.path().join("a.pdf"));
        std::fs::write(dir.path().join("a.pdf"), b"x").expect("write");
        assert_eq!(unused_path(dir.path(), "a.pdf"), dir.path().join("a 2.pdf"));
    }

    #[test]
    fn test_next_label_increments() {
        let wv = BrowserWebviews::new();
        let a = wv.next_label();
        let b = wv.next_label();
        assert_ne!(a, b);
        assert!(a.starts_with("browser-webview-"));
        assert!(b.starts_with("browser-webview-"));
    }

    #[test]
    fn test_insert_list_remove() {
        let wv = BrowserWebviews::new();
        let label = wv.next_label();
        wv.insert(label.clone(), "https://example.com".to_string());
        let list = wv.list();
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].0, label);
        assert_eq!(list[0].1, "https://example.com");

        wv.remove(&label);
        assert!(wv.list().is_empty());
    }

    #[test]
    fn test_insert_updates_url() {
        let wv = BrowserWebviews::new();
        let label = wv.next_label();
        wv.insert(label.clone(), "https://a.com".to_string());
        wv.insert(label.clone(), "https://b.com".to_string());
        let list = wv.list();
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].1, "https://b.com");
    }
}
