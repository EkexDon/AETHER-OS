//! Links and tags read straight from the notes.
//!
//! The graph and the vault statistics used to depend on an index file only
//! the NoPes app writes (`.nopes/index.json`); without it every vault looked
//! unlinked. This module derives the same facts from the Markdown itself.

use std::collections::{HashMap, HashSet};

use super::intel::suggestions::extract_tags;
use super::vault_reader::VaultNote;

/// The target of a `[[wikilink]]` body: alias, heading, block reference and
/// `.md` removed. Empty for links inside the same note (`[[#Heading]]`).
pub fn link_target(inner: &str) -> &str {
    let target = inner.split(['|', '#', '^']).next().unwrap_or("").trim();
    // Tables escape the alias separator: [[Note\|alias]].
    let target = target.trim_end_matches('\\').trim();
    match target.get(target.len().saturating_sub(3)..) {
        Some(ext) if ext.eq_ignore_ascii_case(".md") => target[..target.len() - 3].trim(),
        _ => target,
    }
}

/// Wikilink and embed targets of a note in document order, without the ones
/// inside fenced or inline code.
pub fn link_targets(content: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut fence: Option<(char, usize)> = None;
    for line in content.lines() {
        let trimmed = line.trim_start();
        let marker = trimmed.chars().next().filter(|c| *c == '`' || *c == '~');
        let run = marker.map_or(0, |m| trimmed.chars().take_while(|c| *c == m).count());
        match (fence, marker) {
            (Some((open, len)), Some(m)) if m == open && run >= len => {
                fence = None;
                continue;
            }
            (Some(_), _) => continue,
            (None, Some(m)) if run >= 3 => {
                fence = Some((m, run));
                continue;
            }
            _ => {}
        }
        let line = without_inline_code(line);
        let mut rest = line.as_str();
        while let Some(start) = rest.find("[[") {
            let after = &rest[start + 2..];
            let Some(end) = after.find("]]") else { break };
            let target = link_target(&after[..end]);
            if !target.is_empty() {
                out.push(target.to_owned());
            }
            rest = &after[end + 2..];
        }
    }
    out
}

/// The line with `code spans` blanked out; an unpaired backtick is text.
fn without_inline_code(line: &str) -> String {
    if !line.contains('`') {
        return line.to_owned();
    }
    let parts: Vec<&str> = line.split('`').collect();
    let mut out = String::with_capacity(line.len());
    for (index, part) in parts.iter().enumerate() {
        let closed = index + 1 < parts.len();
        if index % 2 == 0 || !closed {
            out.push_str(part);
        } else {
            out.push(' ');
        }
    }
    out
}

/// Resolves link targets to note paths like the editor does: by name,
/// case-insensitively; targets with folders must match the end of the path.
pub struct LinkResolver {
    by_name: HashMap<String, Vec<(String, String)>>,
}

impl LinkResolver {
    /// Index `notes` by their lower-cased name.
    pub fn new(notes: &[VaultNote]) -> Self {
        let mut by_name: HashMap<String, Vec<(String, String)>> = HashMap::new();
        for note in notes {
            let mut comparable = note.path.replace('\\', "/").to_lowercase();
            if comparable.ends_with(".md") {
                comparable.truncate(comparable.len() - 3);
            }
            by_name
                .entry(note.name.to_lowercase())
                .or_default()
                .push((comparable, note.path.clone()));
        }
        Self { by_name }
    }

    /// The note a link target points to, if it exists.
    pub fn resolve(&self, target: &str) -> Option<&str> {
        let target = target.replace('\\', "/").to_lowercase();
        let target = target.trim_matches('/');
        let name = target.rsplit('/').next()?;
        let candidates = self.by_name.get(name)?;
        if name.len() == target.len() {
            return candidates.first().map(|(_, path)| path.as_str());
        }
        let suffix = format!("/{target}");
        candidates
            .iter()
            .find(|(comparable, _)| comparable.ends_with(&suffix))
            .map(|(_, path)| path.as_str())
    }
}

/// What the graph and the statistics need to know about one note.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct NoteFacts {
    pub tags: Vec<String>,
    pub links: Vec<String>,
}

impl NoteFacts {
    /// Read tags and links from a note's Markdown.
    pub fn read(content: &str) -> Self {
        Self {
            tags: extract_tags(content),
            links: link_targets(content),
        }
    }
}

/// Unique directed links between existing notes, without self-links, in the
/// order of `facts` (pairs of note path and facts).
pub fn edges(facts: &[(String, NoteFacts)], resolver: &LinkResolver) -> Vec<(String, String)> {
    let mut seen: HashSet<(&str, &str)> = HashSet::new();
    let mut out = Vec::new();
    for (source, note) in facts {
        for link in &note.links {
            let Some(target) = resolver.resolve(link) else {
                continue;
            };
            if target != source && seen.insert((source, target)) {
                out.push((source.clone(), target.to_owned()));
            }
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn note(path: &str) -> VaultNote {
        let name = path.rsplit('/').next().unwrap_or(path);
        VaultNote {
            path: path.to_owned(),
            name: name.trim_end_matches(".md").to_owned(),
            mtime: 0,
        }
    }

    #[test]
    fn reads_every_link_form_but_not_code() {
        let content =
            "[[Plan]] ![[bild.png|300]] [[Über uns#Team|wir]] [[a/Plan.md]] [[Plan^x1]]\n\
            | [[Tabelle\\|T]] | [[#Lokal]] |\n`[[Code]]` und [[Danach]]\n```md\n[[Zaun]]\n```\n\
            ein ` einzelner [[Tick]]\n~~~~\n~~~\n[[Drin]]\n~~~~\n[[Ende]]";
        assert_eq!(
            link_targets(content),
            [
                "Plan",
                "bild.png",
                "Über uns",
                "a/Plan",
                "Plan",
                "Tabelle",
                "Danach",
                "Tick",
                "Ende"
            ]
        );
    }

    #[test]
    fn short_and_multibyte_targets_do_not_panic() {
        for target in ["ü", "äö", "🚀", "", "md", ".md", "x🚀"] {
            let _ = link_target(target);
        }
        assert_eq!(link_target("Notiz.MD"), "Notiz");
    }

    #[test]
    fn resolves_names_paths_and_duplicates() {
        let notes = [
            note("/v/a/Plan.md"),
            note("/v/b/Plan.md"),
            note("/v/Über.md"),
        ];
        let resolver = LinkResolver::new(&notes);
        assert_eq!(resolver.resolve("plan"), Some("/v/a/Plan.md"));
        assert_eq!(resolver.resolve("B/plan"), Some("/v/b/Plan.md"));
        assert_eq!(resolver.resolve("über"), Some("/v/Über.md"));
        assert_eq!(resolver.resolve("c/Plan"), None);
        assert_eq!(resolver.resolve("Fehlt"), None);
    }

    #[test]
    fn edges_are_unique_and_skip_self_and_missing_targets() {
        let resolver = LinkResolver::new(&[note("/v/A.md"), note("/v/B.md")]);
        let facts = [
            (
                "/v/A.md".to_owned(),
                NoteFacts::read("[[B]] [[A]] [[b]] [[C]] [[B|x]]"),
            ),
            ("/v/B.md".to_owned(), NoteFacts::read("[[A]] #tag")),
        ];
        let pair = |a: &str, b: &str| (a.to_owned(), b.to_owned());
        assert_eq!(
            edges(&facts, &resolver),
            [pair("/v/A.md", "/v/B.md"), pair("/v/B.md", "/v/A.md")]
        );
        assert_eq!(facts[1].1.tags, ["tag"]);
    }
}
