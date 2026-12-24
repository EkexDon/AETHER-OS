use tauri::State;

use crate::engine::memory_store::{ChatMessageRecord, Conversation, MemoryFact};
use crate::engine::routines::Routine;
use crate::AppState;

#[tauri::command]
pub async fn cmd_save_conversation(
    state: State<'_, AppState>,
    messages: Vec<ChatMessageRecord>,
    context_notes: Vec<String>,
) -> Result<Conversation, String> {
    state
        .memory
        .save_conversation(messages, context_notes)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn cmd_get_recent_conversations(
    state: State<'_, AppState>,
    limit: Option<usize>,
) -> Result<Vec<Conversation>, String> {
    state
        .memory
        .load_recent(limit.unwrap_or(20))
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn cmd_delete_conversation(state: State<'_, AppState>, id: String) -> Result<(), String> {
    state
        .memory
        .delete_conversation(&id)
        .map_err(|e| e.to_string())
}

/// Remember something about the person; returns all facts, the new one last.
#[tauri::command]
pub async fn cmd_save_memory_fact(
    state: State<'_, AppState>,
    fact: String,
    category: String,
    until: Option<String>,
) -> Result<Vec<MemoryFact>, String> {
    state
        .memory
        .save_fact(&fact, &category, until.as_deref())
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn cmd_get_memory_facts(state: State<'_, AppState>) -> Result<Vec<MemoryFact>, String> {
    state.memory.load_facts().map_err(|e| e.to_string())
}

/// Correct a fact; returns how it was.
#[tauri::command]
pub async fn cmd_update_memory_fact(
    state: State<'_, AppState>,
    id: String,
    fact: String,
) -> Result<MemoryFact, String> {
    state
        .memory
        .update_fact(&id, &fact)
        .map_err(|e| e.to_string())
}

/// Forget a fact; returns it.
#[tauri::command]
pub async fn cmd_delete_memory_fact(
    state: State<'_, AppState>,
    id: String,
) -> Result<MemoryFact, String> {
    state.memory.delete_fact(&id).map_err(|e| e.to_string())
}

/// The agent's routines with their last results.
#[tauri::command]
pub async fn cmd_list_routines(state: State<'_, AppState>) -> Result<Vec<Routine>, String> {
    state.routines.list().map_err(|e| e.to_string())
}

/// Add a routine (empty id) or change one.
#[tauri::command]
pub async fn cmd_save_routine(
    state: State<'_, AppState>,
    routine: Routine,
) -> Result<Routine, String> {
    state.routines.save(routine).map_err(|e| e.to_string())
}

/// Remove a routine; returns it.
#[tauri::command]
pub async fn cmd_remove_routine(state: State<'_, AppState>, id: String) -> Result<Routine, String> {
    state.routines.remove(&id).map_err(|e| e.to_string())
}
