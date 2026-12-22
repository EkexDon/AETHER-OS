//! Flashcard syntax parser (compatible with the Obsidian Spaced Repetition
//! plugin). Pure functions: note text in, cards out.
//!
//! * `Question :: Answer` — one card
//! * `Front ::: Back` — two cards (both directions)
//! * question lines, a line with only `?` (or `??` for both directions),
//!   answer lines up to the next blank line
//! * `==cloze==` — only in notes or paragraphs tagged `#flashcards`
//!
//! Front matter, fenced code, inline code and HTML comments never start a
//! card; `study: false` in the front matter excludes a note.

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

/// How a card was written; part of its identity.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum CardKind {
    /// Front → back.
    Basic,
    /// The back → front half of a two-way card.
    Reverse,
    /// A hidden `==span==`.
    Cloze,
}

impl CardKind {
    fn tag(self) -> &'static str {
        match self {
            CardKind::Basic => "b",
            CardKind::Reverse => "r",
            CardKind::Cloze => "c",
        }
    }
}

/// One flashcard found in a note.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ParsedCard {
    /// Stable identity: hash of kind + normalised front. Duplicates are
    /// disambiguated by the collector.
    pub id: String,
    /// Card flavour.
    pub kind: CardKind,
    /// Question (Markdown).
    pub front: String,
    /// Answer (Markdown).
    pub back: String,
    /// Deck name.
    pub deck: String,
    /// Zero-based line of the card in the note.
    pub line: usize,
}

/// Identity of a card, independent of note, position and answer.
pub fn card_id(kind: CardKind, front: &str) -> String {
    let normalised = front
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .to_lowercase();
    let mut hasher = Sha256::new();
    hasher.update(kind.tag());
    hasher.update([0]);
    hasher.update(normalised);
    hex::encode(&hasher.finalize()[..8])
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Class {
    /// Ordinary text: may hold card syntax.
    Text,
    /// Part of a fenced code block: kept verbatim, never parsed.
    Code,
    /// Ends a paragraph (blank line, heading, front matter).
    Break,
}

struct Line<'a> {
    raw: &'a str,
    /// `raw` with inline code and comments overwritten byte for byte, so
    /// separator offsets found here are valid in `raw`.
    mask: String,
    class: Class,
}

/// Fence opener/closer at the start of a line (after `>` quote markers).
fn fence_of(line: &str) -> Option<(char, usize, &str)> {
    let t = line.trim_start_matches([' ', '\t', '>']);
    let ch = t.chars().next().filter(|c| matches!(c, '`' | '~'))?;
    let len = t.chars().take_while(|c| *c == ch).count();
    if len < 3 {
        return None;
    }
    let rest = &t[len..];
    (ch == '~' || !rest.contains('`')).then_some((ch, len, rest))
}

/// Overwrite inline code spans and `<!-- -->` comments with `x` / spaces.
fn mask_inline(line: &str, in_comment: &mut bool) -> (String, String) {
    let bytes = line.as_bytes();
    let mut mask = bytes.to_vec();
    let mut visible = bytes.to_vec();
    let mut i = 0;
    while i < bytes.len() {
        if *in_comment || bytes[i..].starts_with(b"<!--") {
            let from = if *in_comment { i } else { i + 4 };
            let end = line
                .get(from..)
                .and_then(|r| r.find("-->"))
                .map(|p| from + p + 3);
            *in_comment = end.is_none();
            let end = end.unwrap_or(bytes.len());
            mask[i..end].fill(b' ');
            visible[i..end].fill(b' ');
            i = end;
        } else if bytes[i] == b'`' {
            let run = bytes[i..].iter().take_while(|b| **b == b'`').count();
            // The span closes at the next run of exactly the same length.
            let mut j = i + run;
            let mut close = None;
            while j < bytes.len() {
                if bytes[j] == b'`' {
                    let n = bytes[j..].iter().take_while(|b| **b == b'`').count();
                    if n == run {
                        close = Some(j + n);
                        break;
                    }
                    j += n;
                } else {
                    j += 1;
                }
            }
            match close {
                Some(end) => {
                    mask[i..end].fill(b'x');
                    i = end;
                }
                None => i += run,
            }
        } else {
            i += 1;
        }
    }
    // Only whole characters are overwritten, so both stay valid UTF-8.
    (
        String::from_utf8_lossy(&mask).into_owned(),
        String::from_utf8_lossy(&visible).into_owned(),
    )
}

fn is_heading(line: &str) -> bool {
    let t = line.trim_start();
    let hashes = t.chars().take_while(|c| *c == '#').count();
    (1..=6).contains(&hashes) && t[hashes..].starts_with([' ', '\t'])
}

/// Front matter end line (exclusive), if the note starts with a closed block.
fn front_matter_len(lines: &[&str]) -> usize {
    if lines.first().map(|l| l.trim_end()) != Some("---") {
        return 0;
    }
    lines
        .iter()
        .enumerate()
        .skip(1)
        .find(|(_, l)| matches!(l.trim_end(), "---" | "..."))
        .map_or(0, |(i, _)| i + 1)
}

/// `flashcards` or `flashcards/sub…` (without `#`): the deck part.
fn deck_of_tag(tag: &str) -> Option<Option<String>> {
    let tag = tag.trim_start_matches('#').trim_end_matches('/');
    let lower = tag.to_ascii_lowercase();
    if lower == "flashcards" {
        Some(None)
    } else if lower.starts_with("flashcards/") {
        Some(Some(tag["flashcards/".len()..].to_owned()))
    } else {
        None
    }
}

/// `#flashcards` tags in a masked line as `(start, end, deck)` byte ranges.
fn flashcard_tags(mask: &str) -> Vec<(usize, usize, Option<String>)> {
    let mut out = Vec::new();
    for (start, _) in mask.match_indices('#') {
        if mask[..start]
            .chars()
            .next_back()
            .is_some_and(|c| !c.is_whitespace())
        {
            continue;
        }
        let len = mask[start + 1..]
            .find(|c: char| !(c.is_alphanumeric() || matches!(c, '-' | '_' | '/')))
            .unwrap_or(mask.len() - start - 1);
        let end = start + 1 + len;
        if let Some(deck) = deck_of_tag(&mask[start..end]) {
            out.push((start, end, deck));
        }
    }
    out
}

/// Note-level information from the front matter.
struct Meta {
    excluded: bool,
    tagged: bool,
    deck: Option<String>,
}

fn read_meta(front: &[&str]) -> Meta {
    let mut meta = Meta {
        excluded: false,
        tagged: false,
        deck: None,
    };
    let mut in_tags = false;
    for line in front {
        let trimmed = line.trim();
        let values = if let Some((key, value)) = line.split_once(':') {
            let key = key.trim();
            in_tags = matches!(key, "tags" | "tag");
            if key == "study" {
                meta.excluded = value
                    .trim()
                    .trim_matches(['"', '\''])
                    .eq_ignore_ascii_case("false");
            }
            if in_tags {
                value
            } else {
                continue;
            }
        } else if in_tags && trimmed.starts_with('-') {
            &trimmed[1..]
        } else {
            continue;
        };
        for tag in values.split([',', ' ', '[', ']', '"', '\'']) {
            if let Some(deck) = deck_of_tag(tag) {
                meta.tagged = true;
                meta.deck = meta.deck.or(deck);
            }
        }
    }
    meta
}

/// Remove flashcard tags and surrounding blanks from one card line.
fn clean(raw: &str, mask: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    let mut last = 0;
    for (start, end, _) in flashcard_tags(mask) {
        out.push_str(&raw[last..start]);
        last = end;
    }
    out.push_str(&raw[last..]);
    out.trim_end().to_owned()
}

/// Strip list, quote, checkbox and heading markers from a one-line front.
fn strip_markers(s: &str) -> &str {
    let mut t = s.trim_start_matches([' ', '\t', '>']);
    if let Some(rest) = ["- ", "* ", "+ "].iter().find_map(|m| t.strip_prefix(m)) {
        t = rest.trim_start();
        if let Some(rest) = ["[ ] ", "[x] ", "[X] "]
            .iter()
            .find_map(|m| t.strip_prefix(m))
        {
            t = rest;
        }
    } else {
        let digits = t.chars().take_while(char::is_ascii_digit).count();
        if digits > 0 {
            if let Some(rest) = t[digits..]
                .strip_prefix(". ")
                .or_else(|| t[digits..].strip_prefix(") "))
            {
                t = rest;
            }
        }
    }
    t.trim()
}

fn is_list_item(line: &str) -> bool {
    let t = line.trim_start_matches([' ', '\t', '>']);
    strip_markers(t) != t.trim()
}

/// `(separator start, separator length)` of a single-line card.
fn separator(mask: &str) -> Option<(usize, usize)> {
    let bytes = mask.as_bytes();
    let blank = |i: usize| bytes.get(i).is_some_and(|b| matches!(b, b' ' | b'\t'));
    for (i, _) in mask.match_indices("::") {
        let len = if bytes.get(i + 2) == Some(&b':') {
            3
        } else {
            2
        };
        if i > 0 && blank(i - 1) && blank(i + len) {
            return Some((i, len));
        }
    }
    None
}

/// Byte ranges of `==cloze==` spans (markers included).
fn cloze_spans(mask: &str) -> Vec<(usize, usize)> {
    // URLs often contain `==`; blank them out first.
    let mut bytes = mask.as_bytes().to_vec();
    for (i, _) in mask.match_indices("://") {
        let end = mask[i..]
            .find(|c: char| c.is_whitespace() || c == ')')
            .map_or(mask.len(), |p| i + p);
        bytes[i..end].fill(b'x');
    }
    let mut out = Vec::new();
    let mut i = 0;
    let space = |b: u8| matches!(b, b' ' | b'\t' | b'\n' | b'=');
    while i + 4 < bytes.len() {
        if &bytes[i..i + 2] == b"==" && !space(bytes[i + 2]) {
            let close = (i + 3..bytes.len() - 1)
                .find(|&j| &bytes[j..j + 2] == b"==")
                .filter(|&j| !matches!(bytes[j - 1], b' ' | b'\t' | b'\n'));
            if let Some(j) = close {
                out.push((i, j + 2));
                i = j + 2;
                continue;
            }
        }
        i += 1;
    }
    out
}

struct Builder<'a> {
    cards: Vec<ParsedCard>,
    note_name: &'a str,
}

impl Builder<'_> {
    fn push(&mut self, kind: CardKind, front: String, back: String, deck: &str, line: usize) {
        let front = front.trim_matches('\n').trim_end().to_owned();
        let back = back.trim_matches('\n').trim_end().to_owned();
        if front.trim().is_empty() || back.trim().is_empty() {
            return;
        }
        let deck = if deck.is_empty() {
            self.note_name
        } else {
            deck
        };
        self.cards.push(ParsedCard {
            id: card_id(kind, &front),
            kind,
            front,
            back,
            deck: deck.to_owned(),
            line,
        });
    }

    fn pair(&mut self, both: bool, front: String, back: String, deck: &str, line: usize) {
        if both {
            self.push(CardKind::Basic, front.clone(), back.clone(), deck, line);
            self.push(CardKind::Reverse, back, front, deck, line);
        } else {
            self.push(CardKind::Basic, front, back, deck, line);
        }
    }

    /// One cloze unit (a paragraph or a list item): a card per hidden span.
    fn cloze(&mut self, lines: &[Line<'_>], deck: &str, first_line: usize) {
        let mut text = String::new();
        let mut mask = String::new();
        for line in lines {
            let raw = clean(line.raw, &line.mask);
            if raw.trim().is_empty() {
                continue;
            }
            let masked = if line.class == Class::Code {
                "x".repeat(raw.len())
            } else {
                clean(&line.mask, &line.mask)
            };
            if !text.is_empty() {
                text.push('\n');
                mask.push('\n');
            }
            text.push_str(&raw);
            mask.push_str(&masked);
        }
        let spans = cloze_spans(&mask);
        for hidden in 0..spans.len() {
            let render = |answer: bool| {
                let mut out = String::new();
                let mut last = 0;
                for (i, &(start, end)) in spans.iter().enumerate() {
                    out.push_str(&text[last..start]);
                    let inner = &text[start + 2..end - 2];
                    match (i == hidden, answer) {
                        (true, false) => out.push_str("[…]"),
                        (true, true) => {
                            out.push_str("**");
                            out.push_str(inner);
                            out.push_str("**");
                        }
                        _ => out.push_str(inner),
                    }
                    last = end;
                }
                out.push_str(&text[last..]);
                out
            };
            let line = first_line + text[..spans[hidden].0].matches('\n').count();
            self.push(CardKind::Cloze, render(false), render(true), deck, line);
        }
    }
}

/// All cards of one note, in document order.
pub fn parse_note(content: &str, note_name: &str) -> Vec<ParsedCard> {
    let content = content.strip_prefix('\u{feff}').unwrap_or(content);
    let raw_lines: Vec<&str> = content
        .split('\n')
        .map(|l| l.strip_suffix('\r').unwrap_or(l))
        .collect();
    let front_len = front_matter_len(&raw_lines);
    let meta = read_meta(&raw_lines[..front_len]);
    if meta.excluded {
        return Vec::new();
    }

    let mut lines = Vec::with_capacity(raw_lines.len());
    let mut fence: Option<(char, usize)> = None;
    let mut in_comment = false;
    for (i, raw) in raw_lines.iter().copied().enumerate() {
        let mut mask = String::new();
        let mut visible = raw;
        let class = if i < front_len {
            Class::Break
        } else if let Some((ch, len)) = fence {
            if fence_of(raw)
                .is_some_and(|(c, n, rest)| c == ch && n >= len && rest.trim().is_empty())
            {
                fence = None;
            }
            Class::Code
        } else if let Some((ch, len, _)) = fence_of(raw).filter(|_| !in_comment) {
            fence = Some((ch, len));
            Class::Code
        } else {
            let (masked, shown) = mask_inline(raw, &mut in_comment);
            mask = masked;
            // Comments (e.g. the SR plugin's `<!--SR:…-->`) are not card text.
            let shown_len = shown.trim_end().len();
            if shown != raw
                && raw
                    .get(shown_len..)
                    .is_some_and(|r| r.starts_with("<!--") || r.trim_start().starts_with("<!--"))
            {
                visible = &raw[..shown_len];
                mask.truncate(shown_len);
            }
            if mask.trim().is_empty() || is_heading(&mask) {
                Class::Break
            } else {
                Class::Text
            }
        };
        if class != Class::Text {
            mask = "x".repeat(visible.len());
        }
        lines.push(Line {
            raw: visible,
            mask,
            class,
        });
    }

    // Note-level tag: a line holding nothing but tags, one of them ours.
    let mut note_tagged = meta.tagged;
    let mut first_deck = meta.deck.clone();
    for line in lines.iter().filter(|l| l.class == Class::Text) {
        let tags = flashcard_tags(&line.mask);
        if !tags.is_empty() && line.mask.split_whitespace().all(|w| w.starts_with('#')) {
            note_tagged = true;
        }
        first_deck = first_deck.or_else(|| tags.into_iter().find_map(|t| t.2));
    }

    let mut builder = Builder {
        cards: Vec::new(),
        note_name,
    };
    // Deck of the most recent deck tag above the current block.
    let mut running_deck: Option<String> = None;
    let mut start = 0;
    while start < lines.len() {
        if lines[start].class == Class::Break {
            start += 1;
            continue;
        }
        let end = lines[start..]
            .iter()
            .position(|l| l.class == Class::Break)
            .map_or(lines.len(), |p| start + p);
        let block = &lines[start..end];
        let block_deck = block
            .iter()
            .filter(|l| l.class == Class::Text)
            .flat_map(|l| flashcard_tags(&l.mask))
            .find_map(|t| t.2);
        let tagged = note_tagged
            || block
                .iter()
                .any(|l| l.class == Class::Text && !flashcard_tags(&l.mask).is_empty());
        let deck = block_deck
            .clone()
            .or_else(|| running_deck.clone())
            .or_else(|| first_deck.clone())
            .unwrap_or_default();
        parse_block(&mut builder, block, start, &deck, tagged);
        running_deck = block_deck.or(running_deck);
        start = end;
    }
    builder.cards
}

fn parse_block(b: &mut Builder<'_>, block: &[Line<'_>], offset: usize, deck: &str, tagged: bool) {
    let marker = block
        .iter()
        .position(|l| l.class == Class::Text && matches!(clean(l.raw, &l.mask).trim(), "?" | "??"));
    let head = &block[..marker.unwrap_or(block.len())];
    // Single-line cards; whatever follows the last one is the question of a
    // multi-line card (or cloze text).
    let mut rest_from = 0;
    for (i, line) in head.iter().enumerate() {
        if line.class != Class::Text {
            continue;
        }
        let Some((at, len)) = separator(&line.mask) else {
            continue;
        };
        rest_from = i + 1;
        if line.mask.trim_start().starts_with('|') {
            continue;
        }
        let front = clean(&line.raw[..at], &line.mask[..at]);
        let back = clean(&line.raw[at + len..], &line.mask[at + len..]);
        b.pair(
            len == 3,
            strip_markers(&front).to_owned(),
            back.trim().to_owned(),
            deck,
            offset + i,
        );
    }
    let join = |lines: &[Line<'_>]| {
        lines
            .iter()
            .filter_map(|l| {
                if l.class == Class::Code {
                    Some(l.raw.to_owned())
                } else {
                    Some(clean(l.raw, &l.mask)).filter(|t| !t.is_empty())
                }
            })
            .collect::<Vec<_>>()
            .join("\n")
    };
    if let Some(m) = marker {
        let both = clean(block[m].raw, &block[m].mask).trim() == "??";
        let question = &head[rest_from..];
        // A tag-only first line is not part of the question.
        let skip = question
            .iter()
            .take_while(|l| clean(l.raw, &l.mask).trim().is_empty())
            .count();
        b.pair(
            both,
            join(&question[skip..]),
            join(&block[m + 1..]),
            deck,
            offset + rest_from + skip,
        );
    } else if tagged {
        let rest = &block[rest_from..];
        let list = rest
            .iter()
            .all(|l| is_list_item(l.raw) || clean(l.raw, &l.mask).trim().is_empty());
        if list {
            for (i, line) in rest.iter().enumerate() {
                b.cloze(std::slice::from_ref(line), deck, offset + rest_from + i);
            }
        } else {
            let skip = rest
                .iter()
                .take_while(|l| clean(l.raw, &l.mask).trim().is_empty())
                .count();
            b.cloze(&rest[skip..], deck, offset + rest_from + skip);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn parse(s: &str) -> Vec<ParsedCard> {
        parse_note(s, "Note")
    }

    fn pairs(s: &str) -> Vec<(String, String)> {
        parse(s).into_iter().map(|c| (c.front, c.back)).collect()
    }

    fn p(a: &str, b: &str) -> (String, String) {
        (a.into(), b.into())
    }

    #[test]
    fn single_line_and_reversed() {
        assert_eq!(
            pairs("- Hauptstadt 🇩🇪 :: Berlin\n\nHund ::: dog"),
            vec![
                p("Hauptstadt 🇩🇪", "Berlin"),
                p("Hund", "dog"),
                p("dog", "Hund")
            ]
        );
        let c = parse("Hund ::: dog");
        assert_eq!((c[0].kind, c[1].kind), (CardKind::Basic, CardKind::Reverse));
    }

    #[test]
    fn no_false_cards() {
        for s in [
            "use std::vec::Vec;",
            "a::b and http://x.de/::y",
            "key:: dataview",
            "`a :: b` inline",
            "```\nq :: a\n```",
            "~~~rust\nq\n?\na\n~~~",
            "```\nunclosed :: fence",
            "---\nalias: a :: b\n---\n",
            "<!-- q :: a -->",
            "<!--\nq :: a\n-->",
            "| a :: b |",
            "::: warning\ntext\n:::",
            "What?\n\n?\n",
            "a ==highlight== only",
        ] {
            assert!(parse(s).is_empty(), "{s:?} -> {:?}", parse(s));
        }
    }

    #[test]
    fn study_false_excludes_the_note() {
        assert!(parse("---\nstudy: false\n---\nq :: a").is_empty());
        assert_eq!(parse("---\nstudy: true\n---\nq :: a").len(), 1);
    }

    #[test]
    fn multi_line_with_code_and_both_directions() {
        let c = parse("Intro :: x\nWhat does this do?\n```rs\nlet a = 1;\n\n```\n?\nIt binds `a`.\nDone.\n\nnext\n??\nprevious");
        assert_eq!(c.len(), 4);
        assert_eq!(c[1].front, "What does this do?\n```rs\nlet a = 1;\n\n```");
        assert_eq!(c[1].back, "It binds `a`.\nDone.");
        assert_eq!(c[1].line, 1);
        assert_eq!(
            (c[2].front.as_str(), c[3].front.as_str()),
            ("next", "previous")
        );
    }

    #[test]
    fn cloze_only_when_tagged() {
        let c = parse("The ==mitochondria== is the ==powerhouse==. #flashcards/bio");
        assert_eq!(c.len(), 2);
        assert_eq!(c[0].front, "The […] is the powerhouse.");
        assert_eq!(c[0].back, "The **mitochondria** is the powerhouse.");
        assert_eq!(c[0].deck, "bio");
        assert_ne!(c[0].id, c[1].id);
        assert!(parse("The ==mitochondria== matters.").is_empty());
        assert_eq!(parse("---\ntags: [flashcards]\n---\nA ==b== c").len(), 1);
        assert_eq!(parse("#flashcards\n\n- one ==1==\n- two ==2==").len(), 2);
        assert!(parse("#flashcards\n\nif a == b and c == d, `==x==`, http://a?q==b==").is_empty());
        assert_eq!(parse("untagged ==a==\n\n#flashcards ==b==").len(), 1);
    }

    #[test]
    fn decks_come_from_tags_or_note_name() {
        let c = parse("q1 :: a\n\n#flashcards/lang/es\n\nq2 :: a\n\nq3 :: a #flashcards/math");
        let decks: Vec<&str> = c.iter().map(|c| c.deck.as_str()).collect();
        assert_eq!(decks, ["lang/es", "lang/es", "math"]);
        assert_eq!(c[2].back, "a");
        assert_eq!(parse("#flashcards\nq :: a")[0].deck, "Note");
        assert_eq!(
            parse("---\ntags:\n  - flashcards/geo\n---\nq :: a")[0].deck,
            "geo"
        );
    }

    #[test]
    fn comments_from_the_sr_plugin_are_dropped() {
        assert_eq!(
            pairs("q :: a <!--SR:!2026-01-01,3,250-->"),
            vec![p("q", "a")]
        );
        assert_eq!(pairs("q\n?\na\n<!--SR:!2026-01-01-->"), vec![p("q", "a")]);
    }

    #[test]
    fn identity_ignores_position_answer_and_case() {
        let a = parse("Was ist Ä? :: eins");
        let b = parse("# T\n\nmore\n\n-  was   ist ä? :: zwei #flashcards/x");
        assert_eq!(a[0].id, b[0].id);
        assert_ne!(a[0].id, parse("Was ist Ö? :: eins")[0].id);
    }

    #[test]
    fn crlf_and_bom() {
        assert_eq!(pairs("\u{feff}q :: a\r\n"), vec![p("q", "a")]);
    }
}
