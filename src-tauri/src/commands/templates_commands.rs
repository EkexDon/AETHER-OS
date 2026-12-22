//! IPC for note templates (`engine::templates`).

use tauri::State;

use crate::engine::templates::{StarterResult, TemplateInfo, TemplateSettings};
use crate::AppState;

/// Current template settings.
#[tauri::command]
pub async fn cmd_templates_get_settings(
    state: State<'_, AppState>,
) -> Result<TemplateSettings, String> {
    Ok(state.templates.settings())
}

/// Store template settings; returns the validated values.
#[tauri::command]
pub async fn cmd_templates_set_settings(
    state: State<'_, AppState>,
    settings: TemplateSettings,
) -> Result<TemplateSettings, String> {
    state
        .templates
        .set_settings(settings)
        .map_err(|e| e.to_string())
}

/// All templates in the templates folder.
#[tauri::command]
pub async fn cmd_templates_list(state: State<'_, AppState>) -> Result<Vec<TemplateInfo>, String> {
    state.templates.list().map_err(|e| e.to_string())
}

/// Source of one template.
#[tauri::command]
pub async fn cmd_templates_read(
    state: State<'_, AppState>,
    path: String,
) -> Result<String, String> {
    state.templates.read(&path).map_err(|e| e.to_string())
}

/// Save a new template without overwriting.
#[tauri::command]
pub async fn cmd_templates_save(
    state: State<'_, AppState>,
    name: String,
    content: String,
) -> Result<TemplateInfo, String> {
    state
        .templates
        .save(&name, &content)
        .map_err(|e| e.to_string())
}

/// Create the missing starter templates.
#[tauri::command]
pub async fn cmd_templates_install_starters(
    state: State<'_, AppState>,
) -> Result<StarterResult, String> {
    state
        .templates
        .install_starters()
        .map_err(|e| e.to_string())
}
