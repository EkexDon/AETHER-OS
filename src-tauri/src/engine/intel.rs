//! `intel` — the AI intelligence layer.
//!
//! Three capabilities share this engine:
//!
//! - **Conversation compaction** ([`compaction`]): token estimates, a strict
//!   summarisation prompt, validation of the model output and an extractive
//!   fallback. Compacted sessions are archived by the memory store
//!   ([`MemoryStore::upsert_conversation`](crate::engine::memory_store::MemoryStore::upsert_conversation)),
//!   with the summary in the record's `summary` field.
//! - **Related-note suggestions** ([`suggestions`]): a tf-idf-lite keyword
//!   scorer used when the vector index is empty or Ollama is offline, tag
//!   ranking by keyword co-occurrence and frontmatter-aware tag insertion.
//! - **Approval-gated agent actions** ([`approvals`], [`shell_exec`]): vault
//!   note operations that never hard-delete, shell execution inside allowed
//!   roots with a timeout, and the append-only audit log.
//!
//! State lives under `<app_data>/intel/`: `settings.json` and `audit.jsonl`.

pub mod agent_prompt;
pub mod approvals;
pub mod compaction;
pub mod context;
pub mod shell_exec;
pub mod suggestions;
pub mod tools;
pub mod transcript;

use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard};

use serde::{Deserialize, Serialize};

use crate::engine::error::AetherError;

const SETTINGS_FILE: &str = "settings.json";
const AUDIT_FILE: &str = "audit.jsonl";

/// Smallest accepted compaction threshold (tokens).
pub const MIN_THRESHOLD_TOKENS: u32 = 1_000;
/// Largest accepted compaction threshold (tokens).
pub const MAX_THRESHOLD_TOKENS: u32 = 64_000;
/// Smallest / largest number of recent messages kept verbatim.
pub const KEEP_RECENT_RANGE: (u32, u32) = (2, 20);
/// Smallest / largest shell command timeout in seconds.
pub const TIMEOUT_RANGE_SECS: (u32, u32) = (5, 300);
/// Smallest / largest context window for local models, in tokens.
pub const CONTEXT_TOKENS_RANGE: (u32, u32) = (4_096, 131_072);
/// Fewest / most tool rounds the agent may take for one question.
pub const AGENT_STEPS_RANGE: (u32, u32) = (1, 40);

/// User-tunable settings of the intelligence layer.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct IntelSettings {
    /// Compact the chat automatically once it exceeds the threshold.
    pub auto_compact: bool,
    /// Estimated tokens after which the conversation is compacted.
    pub compact_threshold_tokens: u32,
    /// Most recent messages kept verbatim when compacting.
    pub keep_recent_messages: u32,
    /// Compute related-note suggestions while writing.
    pub related_suggestions: bool,
    /// Let the current model re-rank tag suggestions.
    pub llm_tag_suggestions: bool,
    /// Timeout for agent `run_command` actions.
    pub command_timeout_secs: u32,
    /// Context window requested from Ollama, in tokens. Larger windows let
    /// the agent read more but need more memory.
    pub local_context_tokens: u32,
    /// Tool rounds the agent may take before it has to answer.
    pub agent_max_steps: u32,
}

impl Default for IntelSettings {
    fn default() -> Self {
        Self {
            auto_compact: true,
            compact_threshold_tokens: compaction::DEFAULT_THRESHOLD_TOKENS as u32,
            keep_recent_messages: compaction::DEFAULT_KEEP_RECENT as u32,
            related_suggestions: true,
            llm_tag_suggestions: false,
            command_timeout_secs: shell_exec::DEFAULT_TIMEOUT_SECS as u32,
            local_context_tokens: crate::engine::local_ai::DEFAULT_CONTEXT_TOKENS,
            agent_max_steps: 6,
        }
    }
}

impl IntelSettings {
    /// Clamp every numeric field into its supported range.
    pub fn normalized(mut self) -> Self {
        self.compact_threshold_tokens = self
            .compact_threshold_tokens
            .clamp(MIN_THRESHOLD_TOKENS, MAX_THRESHOLD_TOKENS);
        self.keep_recent_messages = self
            .keep_recent_messages
            .clamp(KEEP_RECENT_RANGE.0, KEEP_RECENT_RANGE.1);
        self.command_timeout_secs = self
            .command_timeout_secs
            .clamp(TIMEOUT_RANGE_SECS.0, TIMEOUT_RANGE_SECS.1);
        self.local_context_tokens = self
            .local_context_tokens
            .clamp(CONTEXT_TOKENS_RANGE.0, CONTEXT_TOKENS_RANGE.1);
        self.agent_max_steps = self
            .agent_max_steps
            .clamp(AGENT_STEPS_RANGE.0, AGENT_STEPS_RANGE.1);
        self
    }
}

/// Engine state shared by the `cmd_intel_*` commands.
pub struct IntelEngine {
    root: PathBuf,
    settings: Mutex<IntelSettings>,
    audit: approvals::AuditLog,
    doc_cache: Mutex<suggestions::DocCache>,
    cancel: tokio::sync::Notify,
    /// The turn the user stopped last.
    stopped_turn: Mutex<String>,
}

impl IntelEngine {
    /// Open (or create) the engine under `root`.
    pub fn new(root: &Path) -> Result<Self, AetherError> {
        std::fs::create_dir_all(root)?;
        let settings = load_settings(&root.join(SETTINGS_FILE));
        Ok(Self {
            root: root.to_path_buf(),
            settings: Mutex::new(settings),
            audit: approvals::AuditLog::new(root.join(AUDIT_FILE)),
            doc_cache: Mutex::new(suggestions::DocCache::default()),
            cancel: tokio::sync::Notify::new(),
            stopped_turn: Mutex::new(String::new()),
        })
    }

    /// Current settings (already normalised).
    pub fn settings(&self) -> IntelSettings {
        lock(&self.settings).clone()
    }

    /// Normalise, persist and apply new settings. Returns what was stored.
    pub fn set_settings(&self, settings: IntelSettings) -> Result<IntelSettings, AetherError> {
        let normalized = settings.normalized();
        let json = serde_json::to_string_pretty(&normalized)
            .map_err(|e| AetherError::InvalidInput(format!("settings serialize: {e}")))?;
        let path = self.root.join(SETTINGS_FILE);
        let tmp = path.with_extension("json.tmp");
        std::fs::write(&tmp, json)?;
        std::fs::rename(&tmp, &path)?;
        *lock(&self.settings) = normalized.clone();
        Ok(normalized)
    }

    /// The append-only agent audit log.
    pub fn audit(&self) -> &approvals::AuditLog {
        &self.audit
    }

    /// Stop one turn of the agent, also when it is between two steps.
    pub fn stop_turn(&self, turn: &str) {
        turn.clone_into(&mut lock(&self.stopped_turn));
        self.cancel.notify_waiters();
    }

    /// Resolves when `turn` was stopped, at once if that already happened.
    pub async fn turn_stopped(&self, turn: &str) {
        loop {
            let notified = self.cancel.notified();
            tokio::pin!(notified);
            // Listen first, then look: a stop in between is not missed.
            notified.as_mut().enable();
            if *lock(&self.stopped_turn) == turn {
                return;
            }
            notified.await;
        }
    }

    /// Per-note keyword statistics, cached by path + mtime.
    pub fn doc_cache(&self) -> MutexGuard<'_, suggestions::DocCache> {
        lock(&self.doc_cache)
    }
}

/// Lock a mutex, recovering the data if a previous holder panicked: none of
/// the guarded values can be left logically inconsistent by a panic.
fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}

/// Read settings from disk; a missing or unreadable file yields defaults so
/// a corrupt file can never keep the app from starting.
fn load_settings(path: &Path) -> IntelSettings {
    match std::fs::read_to_string(path) {
        Ok(content) => match serde_json::from_str::<IntelSettings>(&content) {
            Ok(settings) => settings.normalized(),
            Err(error) => {
                eprintln!("[AETHER] intel settings unreadable, using defaults: {error}");
                IntelSettings::default()
            }
        },
        Err(_) => IntelSettings::default(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn engine() -> (tempfile::TempDir, IntelEngine) {
        let dir = tempfile::tempdir().expect("temp dir");
        let engine = IntelEngine::new(&dir.path().join("intel")).expect("engine");
        (dir, engine)
    }

    #[test]
    fn starts_with_defaults_and_creates_directories() {
        let (dir, engine) = engine();
        assert_eq!(engine.settings(), IntelSettings::default());
        assert_eq!(engine.settings().compact_threshold_tokens, 6_000);
        assert!(dir.path().join("intel").is_dir());
    }

    #[test]
    fn settings_are_normalized_and_persisted() {
        let dir = tempfile::tempdir().expect("temp dir");
        let root = dir.path().join("intel");
        {
            let engine = IntelEngine::new(&root).expect("engine");
            let stored = engine
                .set_settings(IntelSettings {
                    auto_compact: false,
                    compact_threshold_tokens: 10,
                    keep_recent_messages: 99,
                    related_suggestions: false,
                    llm_tag_suggestions: true,
                    command_timeout_secs: 0,
                    local_context_tokens: 100,
                    agent_max_steps: 500,
                })
                .expect("save");
            assert_eq!(stored.local_context_tokens, CONTEXT_TOKENS_RANGE.0);
            assert_eq!(stored.agent_max_steps, AGENT_STEPS_RANGE.1);
            assert_eq!(stored.compact_threshold_tokens, MIN_THRESHOLD_TOKENS);
            assert_eq!(stored.keep_recent_messages, KEEP_RECENT_RANGE.1);
            assert_eq!(stored.command_timeout_secs, TIMEOUT_RANGE_SECS.0);
        }
        let reopened = IntelEngine::new(&root).expect("engine");
        let settings = reopened.settings();
        assert!(!settings.auto_compact);
        assert!(settings.llm_tag_suggestions);
        assert_eq!(settings.compact_threshold_tokens, MIN_THRESHOLD_TOKENS);
    }

    #[test]
    fn settings_written_before_an_option_existed_keep_their_values() {
        let old = r#"{"auto_compact":false,"command_timeout_secs":90}"#;
        let settings: IntelSettings = serde_json::from_str(old).expect("old file");
        assert!(!settings.auto_compact);
        assert_eq!(settings.command_timeout_secs, 90);
        assert_eq!(settings.agent_max_steps, 6);
    }

    #[test]
    fn corrupt_settings_fall_back_to_defaults() {
        let dir = tempfile::tempdir().expect("temp dir");
        let root = dir.path().join("intel");
        std::fs::create_dir_all(&root).expect("mkdir");
        std::fs::write(root.join(SETTINGS_FILE), "{ not json").expect("write");
        let engine = IntelEngine::new(&root).expect("engine");
        assert_eq!(engine.settings(), IntelSettings::default());
    }

    #[test]
    fn partial_settings_files_fill_in_defaults() {
        let dir = tempfile::tempdir().expect("temp dir");
        let root = dir.path().join("intel");
        std::fs::create_dir_all(&root).expect("mkdir");
        std::fs::write(root.join(SETTINGS_FILE), r#"{"auto_compact":false}"#).expect("write");
        let engine = IntelEngine::new(&root).expect("engine");
        let settings = engine.settings();
        assert!(!settings.auto_compact);
        assert_eq!(settings.keep_recent_messages, 4);
    }

    #[tokio::test]
    async fn a_turn_is_stopped_before_or_while_it_waits() {
        let (_dir, engine) = engine();
        engine.stop_turn("a");
        engine.turn_stopped("a").await;
        let waiting = engine.turn_stopped("b");
        let stop = async {
            tokio::task::yield_now().await;
            engine.stop_turn("c");
            tokio::task::yield_now().await;
            engine.stop_turn("b");
        };
        tokio::time::timeout(std::time::Duration::from_secs(5), async {
            tokio::join!(waiting, stop);
        })
        .await
        .expect("stopped");
    }
}
