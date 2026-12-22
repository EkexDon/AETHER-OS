//! Tauri commands of the Study workspace (`engine/study.rs`). Scanning the
//! vault and writing progress run on the blocking pool.

use std::sync::Arc;

use chrono::{DateTime, FixedOffset, Local};
use tauri::State;

use crate::engine::error::AetherError;
use crate::engine::study::fsrs::Rating;
use crate::engine::study::{
    AddedCards, CardState, NewCard, StudyCard, StudyEngine, StudyOverview, StudyQueue,
    StudySettings,
};
use crate::engine::vault_reader::VaultReader;
use crate::AppState;

async fn blocking<T, F>(state: &State<'_, AppState>, job: F) -> Result<T, String>
where
    T: Send + 'static,
    F: FnOnce(&VaultReader, &StudyEngine, DateTime<FixedOffset>) -> Result<T, AetherError>
        + Send
        + 'static,
{
    let vault: Arc<VaultReader> = state.vault.clone();
    let engine: Arc<StudyEngine> = state.study.clone();
    tauri::async_runtime::spawn_blocking(move || job(&vault, &engine, Local::now().fixed_offset()))
        .await
        .map_err(|e| format!("study worker failed: {e}"))?
        .map_err(|e| e.to_string())
}

/// Decks, today's counts, streak, forecast and heatmap.
#[tauri::command]
pub async fn cmd_study_overview(state: State<'_, AppState>) -> Result<StudyOverview, String> {
    blocking(&state, |v, e, now| e.overview(v, now)).await
}

/// Cards to study now, for one deck or all.
#[tauri::command]
pub async fn cmd_study_queue(
    state: State<'_, AppState>,
    deck: Option<String>,
) -> Result<StudyQueue, String> {
    blocking(&state, move |v, e, now| e.queue(v, deck.as_deref(), now)).await
}

/// All cards of a deck or of the vault.
#[tauri::command]
pub async fn cmd_study_browse(
    state: State<'_, AppState>,
    deck: Option<String>,
) -> Result<Vec<StudyCard>, String> {
    blocking(&state, move |v, e, now| e.browse(v, deck.as_deref(), now)).await
}

/// Record an answer; returns the card's new schedule.
#[tauri::command]
pub async fn cmd_study_rate(
    state: State<'_, AppState>,
    id: String,
    rating: Rating,
) -> Result<CardState, String> {
    blocking(&state, move |v, e, now| e.rate(v, &id, rating, now)).await
}

/// Undo today's last rating; returns the affected card id.
#[tauri::command]
pub async fn cmd_study_undo(state: State<'_, AppState>) -> Result<Option<String>, String> {
    blocking(&state, |_, e, now| e.undo(now)).await
}

/// Suspend or unsuspend a card.
#[tauri::command]
pub async fn cmd_study_suspend(
    state: State<'_, AppState>,
    id: String,
    suspended: bool,
) -> Result<(), String> {
    blocking(&state, move |_, e, _| e.set_suspended(&id, suspended)).await
}

/// Study settings.
#[tauri::command]
pub async fn cmd_study_get_settings(state: State<'_, AppState>) -> Result<StudySettings, String> {
    blocking(&state, |_, e, _| Ok(e.settings())).await
}

/// Validate and save study settings.
#[tauri::command]
pub async fn cmd_study_set_settings(
    state: State<'_, AppState>,
    settings: StudySettings,
) -> Result<StudySettings, String> {
    blocking(&state, move |_, e, _| e.set_settings(settings)).await
}

/// Append one card to a note (or `Flashcards.md`).
#[tauri::command]
pub async fn cmd_study_add_card(
    state: State<'_, AppState>,
    note_path: Option<String>,
    front: String,
    back: String,
) -> Result<AddedCards, String> {
    blocking(&state, move |v, e, _| {
        e.add_cards(v, note_path.as_deref(), &[NewCard { front, back }])
    })
    .await
}

/// Append several cards in one write.
#[tauri::command]
pub async fn cmd_study_add_cards(
    state: State<'_, AppState>,
    note_path: Option<String>,
    cards: Vec<NewCard>,
) -> Result<AddedCards, String> {
    blocking(&state, move |v, e, _| {
        e.add_cards(v, note_path.as_deref(), &cards)
    })
    .await
}
