//! Note templates: plain Markdown files in a vault folder (`Templates/` by
//! default).
//!
//! The UI renders templates itself (`src/lib/templates/render.ts`); the
//! renderer here exists for daily notes, which are created in Rust. Both are
//! checked against `src/lib/templates/__fixtures__`.

use std::io::Write;
use std::path::{Component, Path, PathBuf};
use std::sync::Arc;

use chrono::{Datelike, Duration, NaiveDateTime};
use serde::{Deserialize, Serialize};

use super::error::AetherError;
use super::fs_guard;
use super::vault_reader::VaultReader;

/// Settings file inside the app data folder.
const SETTINGS_FILE: &str = "templates.json";
/// Larger files are not treated as templates.
const MAX_TEMPLATE_BYTES: u64 = 256 * 1024;
const MAX_TEMPLATES: usize = 500;
const MAX_DEPTH: usize = 4;

/// Starter templates (file name, content), shared with the browser mock.
const STARTERS: [(&str, &str); 6] = [
    (
        "Meeting",
        include_str!("../../../src/lib/templates/starters/meeting.md"),
    ),
    (
        "Daily note",
        include_str!("../../../src/lib/templates/starters/daily.md"),
    ),
    (
        "Project",
        include_str!("../../../src/lib/templates/starters/project.md"),
    ),
    (
        "Weekly review",
        include_str!("../../../src/lib/templates/starters/weekly-review.md"),
    ),
    (
        "Book or article",
        include_str!("../../../src/lib/templates/starters/book-article.md"),
    ),
    (
        "Decision",
        include_str!("../../../src/lib/templates/starters/decision.md"),
    ),
];

fn invalid(msg: impl Into<String>) -> AetherError {
    AetherError::InvalidInput(msg.into())
}

/// User settings of the templates feature.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct TemplateSettings {
    /// Vault-relative templates folder.
    pub folder: String,
    /// Vault-relative template for new daily notes, if any.
    pub daily_template: Option<String>,
}

impl Default for TemplateSettings {
    fn default() -> Self {
        Self {
            folder: "Templates".to_owned(),
            daily_template: None,
        }
    }
}

/// One template file.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct TemplateInfo {
    /// Vault-relative path with `/` separators.
    pub path: String,
    /// Path below the templates folder without `.md`.
    pub name: String,
}

/// Outcome of installing the starter templates.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct StarterResult {
    pub created: Vec<String>,
    pub skipped: Vec<String>,
}

/// A vault-relative path made of plain, visible components only.
fn clean_rel(input: &str) -> Result<String, AetherError> {
    let normal = input.trim().replace('\\', "/");
    let trimmed = normal.trim_end_matches('/');
    let mut parts = Vec::new();
    for component in Path::new(trimmed).components() {
        match component {
            Component::Normal(part) => {
                let part = part.to_string_lossy();
                if part.starts_with('.') {
                    return Err(invalid(format!("hidden folders are not allowed: {input}")));
                }
                parts.push(part.into_owned());
            }
            _ => return Err(invalid(format!("path must stay inside the vault: {input}"))),
        }
    }
    if parts.is_empty() {
        return Err(invalid("choose a folder inside the vault"));
    }
    Ok(parts.join("/"))
}

/// Settings from `<config_dir>/templates.json`; defaults when missing or broken.
fn read_settings(config_dir: &Path) -> TemplateSettings {
    std::fs::read_to_string(config_dir.join(SETTINGS_FILE))
        .ok()
        .and_then(|text| serde_json::from_str(&text).ok())
        .unwrap_or_default()
}

/// Prefix (`Templates/`) of vault-relative paths that are templates.
pub fn folder_prefix(config_dir: &Path) -> Option<String> {
    let folder = clean_rel(&read_settings(config_dir).folder).ok()?;
    (!folder.is_empty()).then(|| format!("{folder}/"))
}

/// Read a template file, refusing anything that resolves outside `root`.
fn read_template(root: &Path, rel: &str) -> Result<String, AetherError> {
    let rel = clean_rel(rel)?;
    if !rel.to_lowercase().ends_with(".md") {
        return Err(invalid("a template must be a Markdown file"));
    }
    let root = std::fs::canonicalize(root)?;
    let path = fs_guard::resolve_within(&root, &root.join(&rel))?;
    let meta =
        std::fs::metadata(&path).map_err(|_| invalid(format!("template not found: {rel}")))?;
    if !meta.is_file() || meta.len() > MAX_TEMPLATE_BYTES {
        return Err(invalid(format!("not a usable template: {rel}")));
    }
    Ok(std::fs::read_to_string(path)?)
}

/// Write a new file completely or not at all, never replacing an existing one.
/// Returns `false` when the target already exists.
fn create_new_file(path: &Path, content: &str) -> Result<bool, AetherError> {
    if std::fs::symlink_metadata(path).is_ok() {
        return Ok(false);
    }
    let tmp = path.with_extension(format!("tmp-{}", uuid::Uuid::new_v4()));
    let written = (|| -> std::io::Result<()> {
        let mut file = std::fs::File::create(&tmp)?;
        file.write_all(content.as_bytes())?;
        file.sync_all()?;
        std::fs::rename(&tmp, path)
    })();
    if written.is_err() {
        let _ = std::fs::remove_file(&tmp);
    }
    written?;
    Ok(true)
}

fn iso_date(t: NaiveDateTime) -> String {
    t.format("%Y-%m-%d").to_string()
}

/// Moment-style formatting: `YYYY GGGG MMMM MM DD dddd HH mm WW`; `[text]` is literal.
fn format_date(t: NaiveDateTime, format: &str) -> String {
    const TOKENS: [(&str, &str); 9] = [
        ("YYYY", "%Y"),
        ("GGGG", "%G"),
        ("MMMM", "%B"),
        ("MM", "%m"),
        ("dddd", "%A"),
        ("DD", "%d"),
        ("HH", "%H"),
        ("mm", "%M"),
        ("WW", "%V"),
    ];
    let mut out = String::new();
    let mut rest = format;
    while let Some(first) = rest.chars().next() {
        if let Some(inner) = rest.strip_prefix('[') {
            if let Some(end) = inner.find(']') {
                out.push_str(&inner[..end]);
                rest = &inner[end + 1..];
                continue;
            }
        }
        if let Some((token, spec)) = TOKENS.iter().find(|(token, _)| rest.starts_with(token)) {
            out.push_str(&t.format(spec).to_string());
            rest = &rest[token.len()..];
        } else {
            out.push(first);
            rest = &rest[first.len_utf8()..];
        }
    }
    out
}

fn variable(name: &str, title: &str, now: NaiveDateTime) -> Option<String> {
    Some(match name {
        "title" => title.to_owned(),
        "date" => iso_date(now),
        "time" => now.format("%H:%M").to_string(),
        "yesterday" => iso_date(now - Duration::days(1)),
        "tomorrow" => iso_date(now + Duration::days(1)),
        "cursor" => String::new(),
        _ => match name.strip_prefix("date:") {
            Some(format) if !format.is_empty() => format_date(now, format),
            _ => return None,
        },
    })
}

/// Fill in every known `{{variable}}`; unknown ones stay exactly as written.
pub fn render(source: &str, title: &str, now: NaiveDateTime) -> String {
    let mut out = String::with_capacity(source.len());
    let mut rest = source;
    while let Some(start) = rest.find("{{") {
        out.push_str(&rest[..start]);
        let body = &rest[start + 2..];
        let end = body.find(['{', '}', '\n']);
        match end {
            Some(end) if body[end..].starts_with("}}") => {
                let name = &body[..end];
                match variable(name, title, now) {
                    Some(value) => out.push_str(&value),
                    None => out.push_str(&rest[start..start + end + 4]),
                }
                rest = &body[end + 2..];
            }
            _ => {
                out.push('{');
                rest = &rest[start + 1..];
            }
        }
    }
    out.push_str(rest);
    out
}

/// Content of a new daily note for `day` from the configured template, or
/// `None` when no template is set or it cannot be used.
pub fn daily_content(
    config_dir: &Path,
    vault: &Path,
    note_rel: &str,
    day: chrono::NaiveDate,
) -> Option<String> {
    let template = read_settings(config_dir).daily_template?;
    let source = read_template(vault, &template).ok()?;
    let title = Path::new(note_rel)
        .file_stem()?
        .to_string_lossy()
        .into_owned();
    let now = day.and_time(chrono::Local::now().time());
    debug_assert_eq!(now.day(), day.day());
    let text = render(&source, &title, now);
    (!text.trim().is_empty()).then_some(text)
}

/// Template settings and files.
pub struct TemplatesEngine {
    config_dir: PathBuf,
    vault: Arc<VaultReader>,
}

impl TemplatesEngine {
    pub fn new(config_dir: &Path, vault: Arc<VaultReader>) -> Self {
        Self {
            config_dir: config_dir.to_path_buf(),
            vault,
        }
    }

    pub fn settings(&self) -> TemplateSettings {
        read_settings(&self.config_dir)
    }

    /// Validate and store settings; returns what was stored.
    pub fn set_settings(
        &self,
        settings: TemplateSettings,
    ) -> Result<TemplateSettings, AetherError> {
        let daily_template = match settings.daily_template.as_deref().map(str::trim) {
            None | Some("") => None,
            Some(path) => Some(clean_rel(path)?),
        };
        let clean = TemplateSettings {
            folder: clean_rel(&settings.folder)?,
            daily_template,
        };
        std::fs::create_dir_all(&self.config_dir)?;
        let target = self.config_dir.join(SETTINGS_FILE);
        let tmp = self.config_dir.join(format!("{SETTINGS_FILE}.tmp"));
        let json = serde_json::to_vec_pretty(&clean).map_err(|e| invalid(e.to_string()))?;
        std::fs::write(&tmp, json)?;
        std::fs::rename(&tmp, target)?;
        Ok(clean)
    }

    fn root(&self) -> Result<PathBuf, AetherError> {
        let vault = self
            .vault
            .detect_vault_path()
            .ok_or_else(|| AetherError::Vault("no vault path configured".into()))?;
        Ok(std::fs::canonicalize(vault)?)
    }

    /// Every template, sorted by name. An absent folder is an empty list.
    pub fn list(&self) -> Result<Vec<TemplateInfo>, AetherError> {
        let root = self.root()?;
        let folder = clean_rel(&self.settings().folder)?;
        let base = fs_guard::resolve_within(&root, &root.join(&folder))?;
        let mut found = Vec::new();
        collect(&root, &base, &folder, "", 0, &mut found);
        found.sort_by_key(|t| t.name.to_lowercase());
        Ok(found)
    }

    /// Source of one template (vault-relative path).
    pub fn read(&self, rel: &str) -> Result<String, AetherError> {
        read_template(&self.root()?, rel)
    }

    /// The templates folder, created inside the vault if needed.
    fn ensure_folder(&self) -> Result<(PathBuf, String), AetherError> {
        let root = self.root()?;
        let folder = clean_rel(&self.settings().folder)?;
        let dir = fs_guard::create_dir_all_within(&root, &root.join(&folder))?;
        Ok((dir, folder))
    }

    /// Store `content` as a new template called `name`.
    pub fn save(&self, name: &str, content: &str) -> Result<TemplateInfo, AetherError> {
        let name = name.trim();
        let name = name.strip_suffix(".md").unwrap_or(name).trim();
        if name.is_empty()
            || name.starts_with('.')
            || name
                .chars()
                .any(|c| c.is_control() || "/\\:*?\"<>|".contains(c))
        {
            return Err(invalid(
                "template names must not be empty, start with a dot or contain / \\ : * ? \" < > |",
            ));
        }
        if content.len() as u64 > MAX_TEMPLATE_BYTES {
            return Err(invalid("this note is too large to be a template"));
        }
        let (dir, folder) = self.ensure_folder()?;
        if !create_new_file(&dir.join(format!("{name}.md")), content)? {
            return Err(invalid(format!(
                "a template named \"{name}\" already exists"
            )));
        }
        Ok(TemplateInfo {
            path: format!("{folder}/{name}.md"),
            name: name.to_owned(),
        })
    }

    /// Create the starter templates that do not exist yet.
    pub fn install_starters(&self) -> Result<StarterResult, AetherError> {
        let (dir, _) = self.ensure_folder()?;
        let mut result = StarterResult {
            created: Vec::new(),
            skipped: Vec::new(),
        };
        for (name, content) in STARTERS {
            if create_new_file(&dir.join(format!("{name}.md")), content)? {
                result.created.push(name.to_owned());
            } else {
                result.skipped.push(name.to_owned());
            }
        }
        Ok(result)
    }
}

/// Walk `dir`, skipping hidden entries and anything that leaves the vault.
fn collect(
    root: &Path,
    dir: &Path,
    folder: &str,
    prefix: &str,
    depth: usize,
    out: &mut Vec<TemplateInfo>,
) {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        if out.len() >= MAX_TEMPLATES {
            return;
        }
        let file_name = entry.file_name().to_string_lossy().into_owned();
        if file_name.starts_with('.') {
            continue;
        }
        let Ok(path) = fs_guard::resolve_within(root, &entry.path()) else {
            continue;
        };
        if path.is_dir() {
            if depth < MAX_DEPTH {
                let nested = format!("{prefix}{file_name}/");
                collect(root, &path, folder, &nested, depth + 1, out);
            }
        } else if let Some(stem) = file_name.strip_suffix(".md") {
            out.push(TemplateInfo {
                path: format!("{folder}/{prefix}{file_name}"),
                name: format!("{prefix}{stem}"),
            });
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use chrono::NaiveDate;

    fn setup() -> (
        tempfile::TempDir,
        PathBuf,
        TemplatesEngine,
        Arc<VaultReader>,
    ) {
        let tmp = tempfile::tempdir().expect("tempdir");
        let vault = tmp.path().join("vault");
        let config = tmp.path().join("config");
        std::fs::create_dir_all(&vault).expect("vault");
        std::fs::create_dir_all(&config).expect("config");
        let reader = Arc::new(VaultReader::new(&config).expect("reader"));
        reader
            .set_vault_path(&vault.to_string_lossy())
            .expect("set vault");
        let engine = TemplatesEngine::new(&config, Arc::clone(&reader));
        (tmp, vault, engine, reader)
    }

    fn settings(daily: &str) -> TemplateSettings {
        TemplateSettings {
            folder: "Templates".into(),
            daily_template: Some(daily.into()),
        }
    }

    #[test]
    fn renderer_matches_the_golden_fixture() {
        let now = NaiveDate::from_ymd_opt(2027, 1, 1)
            .and_then(|d| d.and_hms_opt(9, 5, 0))
            .expect("date");
        let source = include_str!("../../../src/lib/templates/__fixtures__/render.md");
        let expected = include_str!("../../../src/lib/templates/__fixtures__/render.expected.md");
        assert_eq!(render(source, "Büro 🎉", now), expected);
    }

    #[test]
    fn starters_are_created_once_and_never_overwritten() {
        let (_tmp, vault, engine, _) = setup();
        std::fs::create_dir_all(vault.join("Templates")).expect("dir");
        std::fs::write(vault.join("Templates/Meeting.md"), "mine").expect("write");
        let first = engine.install_starters().expect("install");
        assert_eq!(first.created.len(), 5);
        assert_eq!(first.skipped, ["Meeting"]);
        assert_eq!(engine.read("Templates/Meeting.md").expect("read"), "mine");
        assert_eq!(engine.list().expect("list").len(), 6);
        assert!(engine.install_starters().expect("again").created.is_empty());
    }

    #[test]
    // The part with links only runs on Unix.
    #[cfg_attr(not(unix), allow(unused_variables))]
    fn rejects_paths_and_names_that_leave_the_vault() {
        let (tmp, vault, engine, _) = setup();
        std::fs::write(tmp.path().join("secret.md"), "secret").expect("write");
        for bad in ["../secret.md", "/etc/passwd.md", ".git/x.md"] {
            assert!(engine.read(bad).is_err(), "{bad}");
        }
        for bad in ["../x", "a/b", ".hidden", ""] {
            assert!(engine.save(bad, "x").is_err(), "{bad}");
        }
        assert!(engine.set_settings(settings("../secret.md")).is_err());
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(tmp.path(), vault.join("Templates")).expect("link");
            assert!(engine.list().is_err());
            assert!(engine.install_starters().is_err());
            assert!(engine.read("Templates/secret.md").is_err());
        }
    }

    #[test]
    fn save_refuses_to_replace_a_template() {
        let (_tmp, _vault, engine, _) = setup();
        engine.save("Ünïque 🎉", "one").expect("save");
        assert!(engine.save("Ünïque 🎉", "two").is_err());
        assert_eq!(engine.read("Templates/Ünïque 🎉.md").expect("read"), "one");
    }

    #[test]
    fn new_daily_notes_use_the_template_and_existing_ones_stay() {
        let (_tmp, vault, engine, reader) = setup();
        engine
            .save("Daily", "# {{title}}\n\n{{yesterday}} {{cursor}}\n")
            .expect("save");
        engine
            .set_settings(settings("Templates/Daily.md"))
            .expect("settings");
        let path = reader
            .get_or_create_daily_note("2026-08-05")
            .expect("daily");
        assert_eq!(
            std::fs::read_to_string(&path).expect("read"),
            "# 2026-08-05\n\n2026-08-04 \n"
        );
        std::fs::write(&path, "edited").expect("edit");
        reader
            .get_or_create_daily_note("2026-08-05")
            .expect("again");
        assert_eq!(std::fs::read_to_string(&path).expect("read"), "edited");

        std::fs::remove_file(vault.join("Templates/Daily.md")).expect("remove");
        let next = reader.get_or_create_daily_note("2026-08-06").expect("next");
        assert_eq!(
            std::fs::read_to_string(next).expect("read"),
            "# 2026-08-06\n\n"
        );
    }
}
