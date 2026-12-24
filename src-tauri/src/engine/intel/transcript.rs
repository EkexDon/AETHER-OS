//! The conversation the agent works on, with everything it looked up.
//!
//! It only ever grows at the end: Claude ties its thinking to exactly what
//! came before it, and an unchanged beginning is also what makes long
//! conversations cheap (prompt caching). Models that get their tools as text
//! see a shortened copy instead (see [`Transcript::for_text_model`]).
//!
//! The interface keeps it between the steps and hands it back unread.

use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::compaction::clip;
use crate::engine::memory_store::ChatMessageRecord;

/// A tool the model wants to use.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ToolCall {
    pub id: String,
    pub name: String,
    pub input: Value,
}

/// What came of a tool call.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ToolResult {
    pub id: String,
    pub name: String,
    pub content: String,
    #[serde(default)]
    pub is_error: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum Entry {
    User {
        /// Time, what is on the screen, notes that may help. Only the newest
        /// one is still true, so text models get no other.
        context: String,
        text: String,
    },
    Assistant {
        text: String,
        #[serde(default)]
        calls: Vec<ToolCall>,
        /// Claude's message as it came, thinking included. Never read or changed.
        #[serde(default)]
        raw: Option<String>,
    },
    Results {
        items: Vec<ToolResult>,
        /// A word from the app, such as "this is your last step".
        #[serde(default)]
        note: Option<String>,
    },
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct Transcript {
    /// Who the agent is and what it knows of the user, as of the start.
    pub system: String,
    pub entries: Vec<Entry>,
}

/// Shown for a call that never ran, because every call needs an answer.
const NOT_RUN: &str = "Not run: the user stopped before this.";

impl Transcript {
    /// Begin with a chat the model has not seen, messages shortened to
    /// `message_chars`. A conversation starts with the person, always.
    pub fn from_chat(system: String, chat: &[ChatMessageRecord], message_chars: usize) -> Self {
        let entries = chat
            .iter()
            .skip_while(|message| message.role != "user")
            .map(|message| {
                let text = clip(&message.content, message_chars);
                if message.role == "user" {
                    Entry::User {
                        context: String::new(),
                        text,
                    }
                } else {
                    Entry::Assistant {
                        text,
                        calls: Vec::new(),
                        raw: None,
                    }
                }
            })
            .collect();
        Self { system, entries }
    }

    /// Roughly how much a model has to read, in characters.
    pub fn size(&self) -> usize {
        let entries: usize = self
            .entries
            .iter()
            .map(|entry| match entry {
                Entry::User { context, text } => context.len() + text.len(),
                Entry::Assistant { text, raw, .. } => raw.as_ref().map_or(text.len(), String::len),
                Entry::Results { items, .. } => items.iter().map(|i| i.content.len()).sum(),
            })
            .sum();
        self.system.len() + entries
    }

    pub fn push_user(&mut self, context: String, text: String) {
        self.answer_open_calls(Vec::new(), None);
        self.entries.push(Entry::User { context, text });
    }

    /// Add the results of the last calls; calls without one count as not run.
    pub fn answer_open_calls(&mut self, mut results: Vec<ToolResult>, note: Option<String>) {
        if let Some(Entry::Assistant { calls, .. }) = self.entries.last() {
            for call in calls {
                if !results.iter().any(|r| r.id == call.id) {
                    results.push(ToolResult {
                        id: call.id.clone(),
                        name: call.name.clone(),
                        content: NOT_RUN.to_owned(),
                        is_error: true,
                    });
                }
            }
        }
        if !results.is_empty() {
            self.entries.push(Entry::Results {
                items: results,
                note,
            });
        }
    }

    /// The conversation as plain messages (role, text), shortened to about
    /// `budget` characters: old lookups shrink first, then the oldest
    /// messages go. The current question always stays whole.
    pub fn for_text_model(&self, budget: usize) -> Vec<(&'static str, String)> {
        let now = self
            .entries
            .iter()
            .rposition(|e| matches!(e, Entry::User { .. }))
            .unwrap_or(0);
        let render = |index: usize, entry: &Entry, result_chars: usize| match entry {
            Entry::User { context, text } if index == now && !context.is_empty() => {
                ("user", format!("{context}\n\n# The user says\n{text}"))
            }
            Entry::User { text, .. } => ("user", text.clone()),
            Entry::Assistant { text, .. } => ("assistant", text.clone()),
            Entry::Results { items, note } => {
                let share = result_chars / items.len().max(1);
                let mut parts: Vec<String> = items
                    .iter()
                    .map(|i| {
                        format!(
                            "Result of {}:\n{}",
                            i.name,
                            clip(&i.content, share.max(200))
                        )
                    })
                    .collect();
                parts.extend(note.clone());
                ("user", parts.join("\n\n"))
            }
        };

        // The newest results get most of the room, the ones before them less.
        let mut rendered = Vec::new();
        let mut room = budget / 2;
        for (index, entry) in self.entries.iter().enumerate().rev() {
            let chars = if index > now { room.max(400) } else { 400 };
            let message = render(index, entry, chars);
            if index > now && matches!(entry, Entry::Results { .. }) {
                room = room.saturating_sub(message.1.len()) / 2;
            }
            rendered.push((index, message));
        }
        let mut left = budget;
        let mut kept: Vec<(&'static str, String)> = Vec::new();
        for (index, (role, text)) in rendered {
            let size = text.chars().count();
            if index < now && size > left {
                break;
            }
            left = left.saturating_sub(size);
            if text.trim().is_empty() {
                continue;
            }
            // Models expect the roles to take turns.
            match kept.last_mut() {
                Some((last, later)) if *last == role => *later = format!("{text}\n\n{later}"),
                _ => kept.push((role, text)),
            }
        }
        kept.reverse();
        if kept.first().is_some_and(|(role, _)| *role == "assistant") {
            kept.remove(0);
        }
        kept
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn call(id: &str) -> ToolCall {
        ToolCall {
            id: id.into(),
            name: "read_note".into(),
            input: json!({ "path": "A" }),
        }
    }

    fn result(id: &str, content: &str) -> ToolResult {
        ToolResult {
            id: id.into(),
            name: "read_note".into(),
            content: content.into(),
            is_error: false,
        }
    }

    fn assistant(text: &str, calls: Vec<ToolCall>) -> Entry {
        Entry::Assistant {
            text: text.into(),
            calls,
            raw: None,
        }
    }

    #[test]
    fn every_call_gets_an_answer() {
        let mut t = Transcript::default();
        t.push_user("ctx".into(), "Hi".into());
        t.entries
            .push(assistant("Looking", vec![call("a"), call("b")]));
        t.answer_open_calls(vec![result("a", "text")], Some("last step".into()));
        let Some(Entry::Results { items, note }) = t.entries.last() else {
            panic!("results");
        };
        assert_eq!(items.len(), 2);
        assert!(items[1].is_error && items[1].content.starts_with("Not run"));
        assert_eq!(note.as_deref(), Some("last step"));

        // Also when the user goes on without the turn having ended.
        t.entries.push(assistant("Again", vec![call("c")]));
        t.push_user(String::new(), "Never mind".into());
        let n = t.entries.len();
        assert!(matches!(&t.entries[n - 2], Entry::Results { items, .. } if items[0].id == "c"));
        // Nothing to answer, nothing added.
        t.answer_open_calls(vec![], None);
        assert_eq!(t.entries.len(), n);
    }

    #[test]
    fn a_saved_chat_begins_with_the_person() {
        let message = |role: &str, content: &str| ChatMessageRecord {
            role: role.into(),
            content: content.into(),
        };
        let chat = [
            message("assistant", "the end of an old answer"),
            message("user", "Hi"),
            message("assistant", &"x".repeat(50)),
        ];
        let t = Transcript::from_chat("s".into(), &chat, 10);
        assert_eq!(t.entries.len(), 2);
        assert!(matches!(&t.entries[0], Entry::User { text, .. } if text == "Hi"));
        assert!(
            matches!(&t.entries[1], Entry::Assistant { text, .. } if text.chars().count() == 10)
        );
    }

    #[test]
    fn a_text_model_sees_only_the_newest_context_and_turn_taking() {
        let mut t = Transcript::default();
        t.push_user("OLD CONTEXT".into(), "First question".into());
        t.entries.push(assistant("First answer", vec![]));
        t.push_user("NEW CONTEXT".into(), "Second question".into());
        t.entries.push(assistant("Looking", vec![call("a")]));
        t.answer_open_calls(vec![result("a", "the note")], None);
        let messages = t.for_text_model(10_000);
        let roles: Vec<&str> = messages.iter().map(|m| m.0).collect();
        assert_eq!(roles, ["user", "assistant", "user", "assistant", "user"]);
        assert_eq!(messages[0].1, "First question");
        assert!(messages[2].1.starts_with("NEW CONTEXT"));
        assert!(messages[2].1.ends_with("Second question"));
        assert!(messages[4].1.contains("Result of read_note:\nthe note"));
    }

    #[test]
    fn a_small_budget_drops_the_oldest_and_shortens_lookups() {
        let mut t = Transcript::default();
        for n in 0..20 {
            t.push_user(String::new(), format!("Question {n} {}", "x".repeat(200)));
            t.entries.push(assistant(&format!("Answer {n}"), vec![]));
        }
        t.push_user("ctx".into(), "Now".into());
        t.entries.push(assistant("Looking", vec![call("a")]));
        t.answer_open_calls(vec![result("a", &"old ".repeat(2_000))], None);
        t.entries.push(assistant("More", vec![call("b")]));
        t.answer_open_calls(vec![result("b", &"new ".repeat(2_000))], None);
        let messages = t.for_text_model(4_000);
        let total: usize = messages.iter().map(|m| m.1.chars().count()).sum();
        assert!(total < 5_000, "{total}");
        assert_eq!(messages[0].0, "user");
        assert!(!messages[0].1.contains("Question 0 "));
        assert!(messages
            .iter()
            .any(|m| m.1.contains("# The user says\nNow")));
        let chars = |word: &str| {
            messages
                .iter()
                .map(|m| m.1.matches(word).count())
                .sum::<usize>()
        };
        assert!(chars("new ") > chars("old ") && chars("old ") > 0);
    }

    #[test]
    fn it_survives_the_way_through_the_interface() {
        let mut t = Transcript {
            system: "You are".into(),
            ..Transcript::default()
        };
        t.push_user("c".into(), "q".into());
        t.entries.push(Entry::Assistant {
            text: "a".into(),
            calls: vec![call("x")],
            raw: Some(r#"{"z":1,"a":2}"#.into()),
        });
        let json = serde_json::to_string(&t).unwrap();
        assert_eq!(serde_json::from_str::<Transcript>(&json).unwrap(), t);
        assert!(t.size() > 10);
    }
}
