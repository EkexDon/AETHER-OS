//! What the agent does through Rust: notes, commands, commits, tasks.
//!
//! The full list of its tools, with how careful to be with each, is
//! `intel/tools.json`; most of them run in the interface through the commands
//! every view uses (`src/lib/intel/executeAction.ts`).

use serde::{Deserialize, Serialize};

use crate::engine::error::AetherError;
use crate::engine::vault_reader::VaultReader;

/// A tool call this side carries out or describes before it is approved.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "action", rename_all = "snake_case")]
pub enum AgentAction {
    /// Create a new note (the title becomes the file name).
    CreateNote { title: String, content: String },
    /// Append to an existing note (absolute path inside the vault).
    AppendNote { path: String, content: String },
    /// Append a timestamped bullet to today's daily note.
    AppendDaily { content: String },
    /// Run a shell command (`sh -lc`) inside a project root or the vault.
    RunCommand {
        command: String,
        #[serde(default)]
        cwd: Option<String>,
    },
    /// Move a note to `<vault>/.trash/` (never a hard delete).
    DeleteNote { path: String },
    /// Move or rename a note.
    MoveNote { from: String, to: String },
    /// Stage all changes (when nothing is staged) and commit them.
    GitCommit {
        project_path: String,
        message: String,
    },
    /// Create a task (`project_id` may be an id or a board name; without one
    /// it goes to an "Inbox" board).
    CreateTask {
        #[serde(default)]
        project_id: Option<String>,
        title: String,
        #[serde(default)]
        description: Option<String>,
        #[serde(default)]
        priority: Option<String>,
        #[serde(default)]
        due_date: Option<String>,
    },
    /// Delete a calendar event; only described here.
    DeleteCalendarEvent { id: String },
}

/// How much user involvement a tool needs before it runs.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ActionRisk {
    /// Looks something up, adds something, or can be undone: runs at once.
    Safe,
    /// Changes what cannot simply be put back, or reads something private:
    /// needs one approval.
    Confirm,
    /// Executes code, removes data or sends it away: needs an approval every
    /// time; "always allow" rules for it end with the app.
    Dangerous,
}

/// The name of the tool.
pub fn action_kind(action: &AgentAction) -> &'static str {
    match action {
        AgentAction::CreateNote { .. } => "create_note",
        AgentAction::AppendNote { .. } => "append_note",
        AgentAction::AppendDaily { .. } => "append_daily",
        AgentAction::RunCommand { .. } => "run_command",
        AgentAction::DeleteNote { .. } => "delete_note",
        AgentAction::MoveNote { .. } => "move_note",
        AgentAction::GitCommit { .. } => "git_commit",
        AgentAction::CreateTask { .. } => "create_task",
        AgentAction::DeleteCalendarEvent { .. } => "delete_calendar_event",
    }
}

/// One line for the activity log.
pub fn describe_action(action: &AgentAction) -> String {
    match action {
        AgentAction::CreateNote { title, .. } => format!("Create note \"{title}\""),
        AgentAction::AppendNote { path, .. } => format!("Append to note {path}"),
        AgentAction::AppendDaily { content } => {
            format!("Add to daily note: {}", truncate(content, 60))
        }
        AgentAction::RunCommand { command, cwd } => match cwd {
            Some(dir) if !dir.trim().is_empty() => {
                format!("Run `{}` in {}", truncate(command, 80), truncate(dir, 60))
            }
            _ => format!("Run `{}` in the vault", truncate(command, 80)),
        },
        AgentAction::DeleteNote { path } => format!("Move note {} to trash", truncate(path, 80)),
        AgentAction::MoveNote { from, to } => {
            format!("Move note {} → {}", truncate(from, 60), truncate(to, 60))
        }
        AgentAction::GitCommit {
            project_path,
            message,
        } => format!(
            "Commit in {}: {}",
            truncate(project_path, 60),
            truncate(message.lines().next().unwrap_or(""), 60)
        ),
        AgentAction::CreateTask { title, .. } => format!("Create task \"{}\"", truncate(title, 60)),
        AgentAction::DeleteCalendarEvent { id } => format!("Delete calendar event {id}"),
    }
}

/// Carry out one of the note actions. Everything else has its own command.
pub fn execute_action(reader: &VaultReader, action: &AgentAction) -> Result<String, AetherError> {
    match action {
        AgentAction::CreateNote { title, content } => {
            let path = reader.create_note(title, content)?;
            Ok(format!("Created note: {path}"))
        }
        AgentAction::AppendNote { path, content } => {
            reader.append_note(path, content)?;
            Ok(format!("Appended to: {path}"))
        }
        AgentAction::AppendDaily { content } => {
            let path = reader.append_daily_note(content)?;
            Ok(format!("Added to daily note: {path}"))
        }
        _ => Err(AetherError::InvalidInput(format!(
            "{} has its own command",
            action_kind(action)
        ))),
    }
}

fn truncate(s: &str, max: usize) -> String {
    let s = s.trim();
    if s.chars().count() <= max {
        s.to_string()
    } else {
        format!("{}…", s.chars().take(max).collect::<String>())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::engine::intel::tools::{self, risk_of};
    use crate::engine::vault_reader::VaultReader;

    fn reader_with_vault() -> (tempfile::TempDir, tempfile::TempDir, VaultReader) {
        let config = tempfile::tempdir().expect("config dir");
        let vault = tempfile::tempdir().expect("vault dir");
        let reader = VaultReader::new(config.path()).expect("reader");
        reader
            .set_vault_path(vault.path().to_str().expect("utf8"))
            .expect("set vault");
        (config, vault, reader)
    }

    fn parse(json: &str) -> AgentAction {
        serde_json::from_str(json).expect(json)
    }

    const ALL: [&str; 9] = [
        r##"{"action":"create_note","title":"Test","content":"# Hi"}"##,
        r#"{"action":"append_note","path":"a.md","content":"x"}"#,
        r#"{"action":"append_daily","content":"Logged"}"#,
        r#"{"action":"run_command","command":"npm test","cwd":"/p"}"#,
        r#"{"action":"delete_note","path":"a.md"}"#,
        r#"{"action":"move_note","from":"a.md","to":"b.md"}"#,
        r#"{"action":"git_commit","project_path":"/p","message":"Fix\n\nmore"}"#,
        r#"{"action":"create_task","title":"Call mum"}"#,
        r#"{"action":"delete_calendar_event","id":"e1"}"#,
    ];

    #[test]
    fn every_action_is_a_known_tool_with_a_description() {
        for json in ALL {
            let action = parse(json);
            let kind = action_kind(&action);
            assert!(json.contains(&format!("\"{kind}\"")));
            assert!(tools::offered(false).any(|t| t.name == kind), "{kind}");
            let words = describe_action(&action);
            assert!(!words.is_empty() && !words.contains('\n'), "{words}");
        }
        assert_eq!(risk_of(action_kind(&parse(ALL[0]))), ActionRisk::Safe);
        assert_eq!(risk_of(action_kind(&parse(ALL[5]))), ActionRisk::Confirm);
        assert_eq!(risk_of(action_kind(&parse(ALL[3]))), ActionRisk::Dangerous);
    }

    #[test]
    fn note_actions_write_to_the_vault() {
        let (_config, vault, reader) = reader_with_vault();
        let message = execute_action(&reader, &parse(ALL[0])).expect("create");
        assert!(message.starts_with("Created note:"));
        let text = std::fs::read_to_string(vault.path().join("Test.md")).expect("note");
        assert!(text.contains("# Hi"));
        assert!(execute_action(&reader, &parse(ALL[2]))
            .expect("daily")
            .contains("daily note"));
    }

    #[test]
    fn everything_else_is_refused_here() {
        let (_config, _vault, reader) = reader_with_vault();
        for json in &ALL[3..] {
            assert!(execute_action(&reader, &parse(json)).is_err(), "{json}");
        }
    }
}
