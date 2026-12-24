//! The agent's tools, from one list: `tools.json`.
//!
//! The interface reads the same file for approvals and for checking what a
//! model sent (`src/lib/intel/tools.ts`), so a tool cannot mean one thing
//! here and another there. A field name ending in `?` is optional.

use std::sync::LazyLock;

use serde::Deserialize;
use serde_json::{json, Map, Value};

use crate::engine::agent_actions::ActionRisk;

/// One tool a model can use.
#[derive(Debug, Deserialize)]
pub struct Tool {
    pub name: String,
    pub about: String,
    pub risk: ActionRisk,
    /// Also offered to models with a small context window.
    pub core: bool,
    input: Map<String, Value>,
}

static TOOLS: LazyLock<Vec<Tool>> = LazyLock::new(|| {
    serde_json::from_str(include_str!("tools.json")).expect("tools.json is checked by the tests")
});

/// Every tool, or the short list for small models.
pub fn offered(only_core: bool) -> impl Iterator<Item = &'static Tool> {
    TOOLS.iter().filter(move |tool| tool.core || !only_core)
}

/// How careful to be with a tool; one that is not on the list is dangerous.
pub fn risk_of(name: &str) -> ActionRisk {
    TOOLS
        .iter()
        .find(|tool| tool.name == name)
        .map_or(ActionRisk::Dangerous, |tool| tool.risk)
}

fn items_schema(items: &Value) -> Value {
    match items {
        Value::Object(fields) => {
            let properties: Map<String, Value> = fields
                .iter()
                .map(|(name, kind)| (name.clone(), json!({ "type": kind })))
                .collect();
            let required: Vec<&String> = fields.keys().collect();
            json!({ "type": "object", "properties": properties, "required": required })
        }
        kind => json!({ "type": kind }),
    }
}

fn field_schema(field: &Value) -> Value {
    let mut schema = Map::new();
    let kind = field.get("type").and_then(Value::as_str);
    schema.insert("type".to_owned(), json!(kind.unwrap_or("string")));
    if let Some(values) = field.get("enum") {
        schema.insert("enum".to_owned(), values.clone());
    }
    if let Some(items) = field.get("items") {
        schema.insert("items".to_owned(), items_schema(items));
    }
    if let Some(about) = field.get("about") {
        schema.insert("description".to_owned(), about.clone());
    }
    Value::Object(schema)
}

impl Tool {
    /// The input as JSON Schema, for models with real tool calls.
    pub fn schema(&self) -> Value {
        let mut properties = Map::new();
        let mut required = Vec::new();
        for (name, field) in &self.input {
            let plain = name.trim_end_matches('?');
            properties.insert(plain.to_owned(), field_schema(field));
            if plain.len() == name.len() {
                required.push(plain);
            }
        }
        json!({ "type": "object", "properties": properties, "required": required })
    }

    /// One line for models that write their calls as text.
    pub fn line(&self) -> String {
        let fields: Vec<String> = self
            .input
            .iter()
            .map(|(name, field)| match field.get("enum") {
                Some(Value::Array(values)) => {
                    let values: Vec<&str> = values.iter().filter_map(Value::as_str).collect();
                    format!("{name}: {}", values.join("|"))
                }
                _ => match (field.get("items"), field.get("about")) {
                    (Some(Value::Object(item)), _) => {
                        let parts: Vec<&str> = item.keys().map(String::as_str).collect();
                        format!("{name}: [{{{}}}]", parts.join(", "))
                    }
                    (Some(_), Some(Value::String(about))) => format!("{name}: {about}"),
                    (Some(_), _) => format!("{name}: [\"…\"]"),
                    (None, Some(Value::String(about))) => format!("{name}: {about}"),
                    _ => name.clone(),
                },
            })
            .collect();
        let approval = match self.risk {
            ActionRisk::Safe => "",
            _ => " Needs the user's approval.",
        };
        if fields.is_empty() {
            format!("- `{}` — {}{approval}", self.name, self.about)
        } else {
            format!(
                "- `{} {{ {} }}` — {}{approval}",
                self.name,
                fields.join(", "),
                self.about
            )
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_tool_is_complete_and_unique() {
        let mut names: Vec<&str> = offered(false).map(|t| t.name.as_str()).collect();
        assert!(names.len() > 35);
        for tool in offered(false) {
            assert!(!tool.about.is_empty(), "{}", tool.name);
            assert!(tool
                .name
                .chars()
                .all(|c| c.is_ascii_lowercase() || c == '_'));
            for (name, field) in &tool.input {
                let known = field.get("enum").is_some()
                    || matches!(
                        field.get("type").and_then(Value::as_str),
                        Some("string" | "integer" | "boolean" | "array")
                    );
                assert!(known, "{}.{name}", tool.name);
            }
        }
        names.sort_unstable();
        names.dedup();
        assert_eq!(names.len(), offered(false).count());
    }

    #[test]
    fn small_models_get_a_short_list_of_harmless_tools() {
        let core: Vec<&Tool> = offered(true).collect();
        assert!((12..=22).contains(&core.len()), "{}", core.len());
        assert!(core.iter().all(|tool| tool.risk == ActionRisk::Safe));
    }

    #[test]
    fn a_schema_marks_what_is_required() {
        let tool = |name: &str| offered(false).find(|t| t.name == name).expect("tool");
        let task = tool("create_task").schema();
        assert_eq!(task["required"], json!(["title"]));
        assert_eq!(task["properties"]["priority"]["enum"][4], "urgent");
        assert_eq!(
            tool("make_flashcards").schema()["properties"]["cards"]["items"]["required"],
            json!(["front", "back"])
        );
        assert_eq!(tool("computer_status").schema()["properties"], json!({}));
        let line = tool("list_tasks").line();
        assert!(
            line.starts_with("- `list_tasks { scope?: overdue|today|"),
            "{line}"
        );
        assert!(tool("run_command").line().ends_with("approval."));
    }

    #[test]
    fn an_unknown_tool_is_dangerous() {
        assert_eq!(risk_of("read_note"), ActionRisk::Safe);
        assert_eq!(risk_of("format_disk"), ActionRisk::Dangerous);
    }
}
