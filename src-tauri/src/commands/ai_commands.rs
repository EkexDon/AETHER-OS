use std::sync::Mutex;

use tauri::{AppHandle, Emitter, State};

use crate::engine::intel::agent_prompt::{self, AgentStep};
use crate::engine::intel::compaction::{self, ConversationContext};
use crate::engine::intel::{context, suggestions};
use crate::engine::onboarding::validate_model_name;
use crate::engine::vault_reader::VaultNote;
use crate::engine::vector_db::VectorMatch;
use crate::AppState;

/// Matches considered per ranking before the prompt budget decides.
const RANKED_NOTES: usize = 24;
/// Semantic matches below this cosine score are noise.
const MIN_CONTEXT_SCORE: f32 = 0.4;

/// The system prompt: instructions, the current date and the memory block
/// (remembered facts and recent conversation topics, without the current
/// conversation, whose summary travels in the user prompt).
fn build_system_prompt(state: &AppState, conversation_id: Option<&str>) -> String {
    let facts = state.memory.load_facts().unwrap_or_default();
    let recent = state.memory.load_recent(6).unwrap_or_default();
    let memory = compaction::build_memory_section(&facts, &recent, conversation_id);
    agent_prompt::system_prompt(chrono::Local::now(), &memory)
}

/// Extract media references from markdown content and append a description
/// so the AI knows what media is present in each note.
fn enrich_with_media(content: &str) -> String {
    let mut media_refs = Vec::new();
    let media_pattern =
        regex::Regex::new(r"!\[([^\]]*)\]\(([^)]+)\)").expect("media regex is a valid pattern");

    for line in content.lines() {
        // Images: ![alt](path)
        for cap in media_pattern.captures_iter(line) {
            let alt = cap.get(1).map(|m| m.as_str()).unwrap_or("");
            let path = cap.get(2).map(|m| m.as_str()).unwrap_or("");
            if path.is_empty() {
                continue;
            }
            let ext = path.rsplit('.').next().unwrap_or("").to_lowercase();
            let kind = match ext.as_str() {
                "pdf" => "PDF document",
                "mp4" | "webm" | "mov" => "video",
                "png" | "jpg" | "jpeg" | "gif" | "webp" | "svg" | "bmp" => "image",
                _ => "embedded file",
            };
            let label = if alt.is_empty() { path } else { alt };
            media_refs.push(format!("  - [{kind}] {label} ({path})"));
        }
    }

    if media_refs.is_empty() {
        return content.to_string();
    }

    format!(
        "{content}\n\n[Media in this note:]\n{}",
        media_refs.join("\n")
    )
}

#[tauri::command]
pub async fn cmd_index_vault(state: State<'_, AppState>) -> Result<IndexingResult, String> {
    let vault_path = state
        .vault
        .detect_vault_path()
        .ok_or_else(|| "No vault path configured.".to_owned())?;

    let notes = state
        .vault
        .scan_vault(&vault_path)
        .map_err(|e| e.to_string())?;

    let mut indexed = 0u32;
    let mut skipped = 0u32;
    let embedding_model = state.ai_config.embedding_model();

    for note in &notes {
        let content = match state.vault.read_note(&note.path) {
            Ok(c) => c,
            Err(_) => {
                skipped += 1;
                continue;
            }
        };

        if content.trim().len() < 10 {
            skipped += 1;
            continue;
        }

        let embedding = match state
            .ai
            .generate_embedding(&content, &embedding_model)
            .await
        {
            Ok(vec) => vec,
            Err(_) => {
                skipped += 1;
                continue;
            }
        };

        if let Err(e) = state
            .vectors
            .upsert_vector(&note.path, embedding, &content)
            .await
        {
            eprintln!("[AETHER] Failed to index {}: {e}", note.path);
            skipped += 1;
            continue;
        }

        indexed += 1;
    }

    Ok(IndexingResult {
        total: notes.len() as u32,
        indexed,
        skipped,
    })
}

#[derive(serde::Serialize)]
pub struct IndexingResult {
    pub total: u32,
    pub indexed: u32,
    pub skipped: u32,
}

#[tauri::command]
pub async fn cmd_semantic_search(
    state: State<'_, AppState>,
    query: String,
    limit: usize,
) -> Result<Vec<VectorMatch>, String> {
    let embedding = state
        .ai
        .generate_embedding(&query, &state.ai_config.embedding_model())
        .await
        .map_err(|e| e.to_string())?;
    state
        .vectors
        .search_similar(embedding, limit.min(100))
        .await
        .map_err(|e| e.to_string())
}

/// What one agent request produced.
#[derive(Debug, Clone, serde::Serialize)]
pub struct AgentReply {
    /// The complete answer (also streamed over `llm-stream-chunk`).
    pub text: String,
    /// Notes whose text was part of the prompt, most relevant first.
    pub context_notes: Vec<String>,
    /// The user stopped the answer; `text` is what had arrived by then.
    pub cancelled: bool,
}

/// Note paths related to `question`, best first: semantic neighbours when
/// the vault is indexed and Ollama answers, fused with keyword matches.
async fn rank_notes(state: &AppState, notes: &[VaultNote], question: &str) -> Vec<String> {
    let mut rankings = Vec::new();
    if state.vectors.dimension().is_some() {
        let model = state.ai_config.embedding_model();
        if let Ok(embedding) = state.ai.generate_embedding(question, &model).await {
            if let Ok(matches) = state.vectors.search_similar(embedding, RANKED_NOTES).await {
                rankings.push(
                    matches
                        .into_iter()
                        .filter(|m| m.score >= MIN_CONTEXT_SCORE)
                        .map(|m| m.id)
                        .collect(),
                );
            }
        }
    }
    let mut cache = state.intel.doc_cache();
    cache.refresh(notes, |path| state.vault.read_note(path).ok());
    rankings.push(
        suggestions::rank_by_keywords(question, &cache.docs(), None, RANKED_NOTES)
            .into_iter()
            .map(|s| s.path)
            .collect(),
    );
    context::fuse_rankings(&rankings)
}

/// Load the notes that fit `question` as one prompt block. Returns the block
/// and the paths used. `selected` limits the choice; empty = whole vault.
async fn note_context(
    state: &AppState,
    selected: &[String],
    question: &str,
    budget_chars: usize,
) -> (String, Vec<String>) {
    let root = state.vault.detect_vault_path().unwrap_or_default();
    let mut notes = state.vault.scan_vault(&root).unwrap_or_default();
    let ranked = rank_notes(state, &notes, question).await;
    notes.sort_by_key(|n| std::cmp::Reverse(n.mtime));
    let recent: Vec<String> = notes.into_iter().map(|n| n.path).collect();
    let selected = if selected.is_empty() {
        &recent
    } else {
        selected
    };
    let chosen = context::choose_notes(selected, &ranked, &recent);

    let share = context::share_per_note(budget_chars, chosen.len());
    let mut left = budget_chars;
    let mut parts = Vec::new();
    let mut used = Vec::new();
    for path in chosen {
        if left == 0 {
            break;
        }
        match state.vault.read_note(&path) {
            Ok(content) => {
                let text = context::excerpt(
                    &enrich_with_media(&content),
                    question,
                    share.min(left.max(200)),
                );
                left = left.saturating_sub(text.chars().count());
                let shown = path
                    .strip_prefix(&root)
                    .unwrap_or(&path)
                    .trim_start_matches(['/', '\\']);
                parts.push(format!("--- Note: {shown} ---\n{text}"));
                used.push(path);
            }
            Err(e) => eprintln!("[AETHER] Failed to read note {path}: {e}"),
        }
    }
    (parts.join("\n\n"), used)
}

/// Stream an answer from the selected provider, collecting it in `collected`.
async fn stream_answer(
    app: &AppHandle,
    state: &AppState,
    system: &str,
    user: &str,
    model: &str,
    provider: Option<&str>,
    collected: &Mutex<String>,
) -> Result<(), String> {
    let on_chunk = |chunk: String| {
        if let Ok(mut text) = collected.lock() {
            text.push_str(&chunk);
        }
        let _ = app.emit("llm-stream-chunk", chunk);
    };
    state
        .stream_chat(provider, system, user, model, on_chunk)
        .await
        .map_err(|e| e.to_string())
}

/// Ask the agent with automatic note retrieval; resolves to the notes used.
#[tauri::command]
pub async fn cmd_agent_query(
    app_handle: AppHandle,
    state: State<'_, AppState>,
    prompt: String,
    model: String,
) -> Result<Vec<String>, String> {
    let reply = cmd_agent_query_with_notes(
        app_handle,
        state,
        prompt,
        Vec::new(),
        model,
        None,
        None,
        None,
    )
    .await?;
    Ok(reply.context_notes)
}

/// Ask the agent. `note_paths` is the scope to pick context notes from (a
/// small selection is used completely, a large one or an empty list by
/// relevance). `conversation` carries the chat window — its compaction
/// summary and the messages after it. `steps` are the tool rounds already
/// taken for this question; the model continues from their results.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn cmd_agent_query_with_notes(
    app_handle: AppHandle,
    state: State<'_, AppState>,
    prompt: String,
    note_paths: Vec<String>,
    model: String,
    provider: Option<String>,
    conversation: Option<ConversationContext>,
    steps: Option<Vec<AgentStep>>,
) -> Result<AgentReply, String> {
    let steps = steps.unwrap_or_default();
    let has_conversation = conversation.as_ref().is_some_and(|c| !c.is_empty());
    let budget = compaction::prompt_budget(
        provider.as_deref(),
        has_conversation,
        !steps.is_empty(),
        state.ai.context_tokens(),
    );
    let collected = Mutex::new(String::new());
    let used = Mutex::new(Vec::new());

    let answer = async {
        let (notes, paths) = note_context(&state, &note_paths, &prompt, budget.notes_chars).await;
        if let Ok(mut used) = used.lock() {
            *used = paths;
        }
        let notes = if notes.is_empty() {
            "(No matching notes. Use search_notes to look for something specific.)".to_owned()
        } else {
            notes
        };
        let mut user_prompt = compaction::build_chat_user_prompt(
            "Notes that may be relevant (excerpts, paths relative to the vault):",
            &notes,
            conversation.as_ref(),
            &budget,
            &prompt,
        );
        let work = agent_prompt::render_steps(&steps, budget.steps_chars);
        if !work.is_empty() {
            user_prompt.push_str("\n\n---\n\n");
            user_prompt.push_str(&work);
        }
        let system_prompt =
            build_system_prompt(&state, conversation.as_ref().and_then(|c| c.id.as_deref()));
        stream_answer(
            &app_handle,
            &state,
            &system_prompt,
            &user_prompt,
            &model,
            provider.as_deref(),
            &collected,
        )
        .await
    };
    let cancelled = tokio::select! {
        result = answer => {
            result?;
            false
        }
        () = state.intel.cancelled() => true,
    };
    Ok(AgentReply {
        text: collected.into_inner().unwrap_or_default(),
        context_notes: used.into_inner().unwrap_or_default(),
        cancelled,
    })
}

/// Stop the answer that is being generated; its command resolves with the
/// text received so far.
#[tauri::command]
pub async fn cmd_agent_cancel(state: State<'_, AppState>) -> Result<(), String> {
    state.intel.cancel_answer();
    Ok(())
}

#[tauri::command]
pub async fn cmd_set_openrouter_key(
    state: State<'_, AppState>,
    key: Option<String>,
) -> Result<bool, String> {
    state
        .ai_config
        .set_openrouter_key(key.as_deref())
        .map_err(|e| e.to_string())?;
    Ok(state.ai_config.openrouter_key().is_some())
}

/// Store (or clear with `None`) the key for Anthropic's own API. Returns
/// whether a key is stored now.
#[tauri::command]
pub async fn cmd_set_claude_key(
    state: State<'_, AppState>,
    key: Option<String>,
) -> Result<bool, String> {
    state
        .ai_config
        .set_claude_key(key.as_deref())
        .map_err(|e| e.to_string())?;
    Ok(state.ai_config.claude_key().is_some())
}

/// The Claude models the stored key may use, newest first. Fails with the
/// reason when Anthropic does not accept the key.
#[tauri::command]
pub async fn cmd_list_claude_models(state: State<'_, AppState>) -> Result<Vec<String>, String> {
    let key = state.ai_config.claude_key().unwrap_or_default();
    state
        .claude
        .list_models(&key)
        .await
        .map_err(|e| e.to_string())
}

/// The Ollama model used for note embeddings (default `nomic-embed-text`).
#[tauri::command]
pub async fn cmd_get_embedding_model(state: State<'_, AppState>) -> Result<String, String> {
    Ok(state.ai_config.embedding_model())
}

/// Store a new embedding model (a valid, non-empty Ollama model name) and
/// return it. Switching models empties the vector index — vectors of
/// different models cannot be compared — so the next `cmd_index_vault`
/// rebuilds it from scratch.
#[tauri::command]
pub async fn cmd_set_embedding_model(
    state: State<'_, AppState>,
    model: String,
) -> Result<String, String> {
    let model = validate_model_name(&model).map_err(|e| e.to_string())?;
    if model == state.ai_config.embedding_model() {
        return Ok(model);
    }
    // Clear first: if saving the model failed afterwards, the index would
    // only need a rebuild; the other order could leave vectors of the old
    // model locked in under the new one.
    state.vectors.clear().map_err(|e| e.to_string())?;
    state
        .ai_config
        .set_embedding_model(&model)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn cmd_list_cloud_models(state: State<'_, AppState>) -> Result<Vec<String>, String> {
    let api_key = state
        .ai_config
        .openrouter_key()
        .ok_or("OpenRouter API key is missing. Set it in Settings → AI Providers.")?;
    state
        .cloud_ai
        .list_models(&api_key)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn cmd_list_local_models(state: State<'_, AppState>) -> Result<Vec<String>, String> {
    state.ai.list_models().await.map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn cmd_get_health(state: State<'_, AppState>) -> Result<SystemHealth, String> {
    let ollama_online = state.ai.check_ollama_status().await;
    let openrouter_configured = state.ai_config.openrouter_key().is_some();
    let claude_configured = state.ai_config.claude_key().is_some();
    let vault_connected = state.vault.detect_vault_path().is_some();

    Ok(SystemHealth {
        ollama_online,
        openrouter_configured,
        claude_configured,
        vault_connected,
    })
}

#[derive(serde::Serialize)]
pub struct SystemHealth {
    pub ollama_online: bool,
    pub openrouter_configured: bool,
    pub claude_configured: bool,
    pub vault_connected: bool,
}
