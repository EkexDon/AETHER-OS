//! Which notes — and which parts of them — go into an agent prompt.
//!
//! The prompt only has room for a handful of notes, so the ones that match
//! the question come first (semantic and keyword rankings fused), and long
//! notes are cut to their opening plus the paragraphs that mention what was
//! asked.

use std::collections::{HashMap, HashSet};

use super::suggestions::{clip_chars, split_frontmatter, tokenize};

/// Most notes put into one prompt when the whole vault is in scope.
pub const MAX_VAULT_NOTES: usize = 8;
/// With this many selected notes or fewer, the user picked them on purpose:
/// all of them are included, whether or not they match the question.
pub const EXPLICIT_SELECTION_MAX: usize = 12;
/// Notes added by recency when nothing matches the question.
pub const RECENT_FALLBACK: usize = 4;
/// Never cut a note below this many characters.
const MIN_NOTE_CHARS: usize = 400;
/// Share of an excerpt reserved for the beginning of the note.
const HEAD_SHARE: f32 = 0.3;
/// Reciprocal-rank-fusion constant.
const RRF_K: f32 = 60.0;

/// Merge several rankings (best first) into one.
pub fn fuse_rankings(rankings: &[Vec<String>]) -> Vec<String> {
    let mut scores: HashMap<&str, f32> = HashMap::new();
    for ranking in rankings {
        for (rank, path) in ranking.iter().enumerate() {
            *scores.entry(path).or_default() += 1.0 / (RRF_K + rank as f32 + 1.0);
        }
    }
    let mut fused: Vec<(&str, f32)> = scores.into_iter().collect();
    fused.sort_by(|a, b| b.1.total_cmp(&a.1).then_with(|| a.0.cmp(b.0)));
    fused.into_iter().map(|(path, _)| path.to_owned()).collect()
}

/// Decide which of the `selected` notes to load, best first.
///
/// `ranked` holds the notes matching the question, `recent` all notes by
/// modification time (newest first). Explicit selections stay complete; for
/// the whole vault only matches are used, or the newest notes without any.
pub fn choose_notes(selected: &[String], ranked: &[String], recent: &[String]) -> Vec<String> {
    let allowed: HashSet<&str> = selected.iter().map(String::as_str).collect();
    let mut chosen: Vec<String> = Vec::new();
    let mut seen: HashSet<&str> = HashSet::new();
    let explicit = selected.len() <= EXPLICIT_SELECTION_MAX;
    let limit = if explicit {
        selected.len()
    } else {
        MAX_VAULT_NOTES
    };
    for path in ranked {
        if chosen.len() < limit && allowed.contains(path.as_str()) && seen.insert(path) {
            chosen.push(path.clone());
        }
    }
    let fallback: Box<dyn Iterator<Item = &String>> = if explicit {
        Box::new(selected.iter())
    } else if chosen.is_empty() {
        Box::new(recent.iter().take(RECENT_FALLBACK))
    } else {
        Box::new(std::iter::empty())
    };
    for path in fallback {
        if chosen.len() < limit && allowed.contains(path.as_str()) && seen.insert(path) {
            chosen.push(path.clone());
        }
    }
    chosen
}

/// Characters each of `count` notes may use of `budget`.
pub fn share_per_note(budget: usize, count: usize) -> usize {
    (budget / count.max(1)).max(MIN_NOTE_CHARS)
}

/// The part of a note that helps with `question`: the whole body when it
/// fits into `max_chars`, otherwise its opening and the paragraphs sharing
/// the most words with the question, in document order.
pub fn excerpt(content: &str, question: &str, max_chars: usize) -> String {
    let (_, body) = split_frontmatter(content);
    let body = body.trim();
    if body.chars().count() <= max_chars {
        return body.to_owned();
    }
    let terms: HashSet<String> = tokenize(question).into_iter().collect();
    let head_chars = (max_chars as f32 * HEAD_SHARE) as usize;
    let head = clip_chars(body, head_chars);
    let mut rest: Vec<(usize, usize, &str)> = body[head.len()..]
        .split("\n\n")
        .enumerate()
        .filter_map(|(index, paragraph)| {
            let paragraph = paragraph.trim();
            let hits: HashSet<String> = tokenize(paragraph)
                .into_iter()
                .filter(|t| terms.contains(t))
                .collect();
            (!hits.is_empty()).then_some((hits.len(), index, paragraph))
        })
        .collect();
    if rest.is_empty() {
        return format!("{}\n[…]", clip_chars(body, max_chars).trim_end());
    }
    rest.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| a.1.cmp(&b.1)));
    let mut left = max_chars.saturating_sub(head_chars);
    let mut picked: Vec<(usize, &str)> = Vec::new();
    for (_, index, paragraph) in rest {
        if left == 0 {
            break;
        }
        let part = clip_chars(paragraph, left);
        left -= part.chars().count();
        picked.push((index, part));
    }
    picked.sort_by_key(|(index, _)| *index);
    let mut out = head.trim_end().to_owned();
    for (_, part) in picked {
        out.push_str("\n[…]\n");
        out.push_str(part);
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn paths(names: &[&str]) -> Vec<String> {
        names.iter().map(|n| (*n).to_owned()).collect()
    }

    #[test]
    fn fusion_prefers_notes_found_by_both_rankings() {
        let fused = fuse_rankings(&[paths(&["a", "b", "c"]), paths(&["b", "d"])]);
        assert_eq!(fused[0], "b");
        assert_eq!(fused.len(), 4);
    }

    #[test]
    fn whole_vault_uses_matches_not_the_alphabet() {
        let all: Vec<String> = (0..50).map(|i| format!("n{i:02}")).collect();
        let chosen = choose_notes(&all, &paths(&["n42", "n17"]), &all);
        assert_eq!(chosen, paths(&["n42", "n17"]));
    }

    #[test]
    fn whole_vault_falls_back_to_recent_notes_and_caps_matches() {
        let all: Vec<String> = (0..50).map(|i| format!("n{i:02}")).collect();
        let recent: Vec<String> = all.iter().rev().cloned().collect();
        assert_eq!(
            choose_notes(&all, &[], &recent),
            paths(&["n49", "n48", "n47", "n46"])
        );
        assert_eq!(choose_notes(&all, &all, &recent).len(), MAX_VAULT_NOTES);
    }

    #[test]
    fn explicit_selection_stays_complete_and_excludes_everything_else() {
        let selected = paths(&["a", "b", "c"]);
        let chosen = choose_notes(&selected, &paths(&["x", "c"]), &paths(&["x"]));
        assert_eq!(chosen, paths(&["c", "a", "b"]));
    }

    #[test]
    fn excerpt_finds_the_answer_deep_inside_a_note() {
        let filler = "Allgemeine Übersicht über das Projekt. ".repeat(60);
        let content = format!(
            "---\ntags: [x]\n---\n# Umzug\n\n{filler}\n\nDie Kaution beträgt 2400 Euro.\n\n{filler}"
        );
        let part = excerpt(&content, "Wie hoch ist die Kaution?", 600);
        assert!(part.contains("2400 Euro"), "{part}");
        assert!(part.starts_with("# Umzug"));
        assert!(!part.contains("tags:"));
        assert!(part.chars().count() < 700);
    }

    #[test]
    fn excerpt_never_splits_characters() {
        let content = "äöü🚀ß".repeat(400);
        for max in 390..410 {
            let part = excerpt(&content, "irrelevant", max);
            assert!(part.chars().count() <= max + 4);
        }
        assert_eq!(excerpt("kurz 🚀", "x", 100), "kurz 🚀");
    }
}
