//! Keeping links intact when files change their path.
//!
//! One rule covers every case: resolve each link as it was before the
//! change (old location of the note, old file list), then ask whether the
//! same text, read from the note's new location against the new file list,
//! still reaches the same file. Only if it does not is it rewritten.
//! Resolution mirrors the app (`src/lib/markdown/links.ts`): wikilinks by
//! case-insensitive name or path suffix (shallowest wins), Markdown links
//! relative to the note's folder, then to the vault root.
//!
//! Front matter, fenced code and inline code are never touched, and only the
//! bytes of a link target are replaced.

use std::collections::HashMap;

use super::{join_rel, name_of, parent_of};

/// Extensions of attachments that are also looked up in `attachments/` and
/// `assets/` folders (mirrors `src/lib/markdown/assets.ts`).
const MEDIA: &[&str] = &[
    "png", "jpg", "jpeg", "gif", "webp", "svg", "bmp", "mp4", "webm", "mov", "mp3", "m4a", "wav",
    "pdf",
];
const ATTACHMENT_FOLDERS: [&str; 2] = ["attachments", "assets"];

/// True for `.md` files (any letter case).
pub(super) fn is_note(rel: &str) -> bool {
    strip_md(rel).len() != rel.len()
}

/// `name` without a trailing `.md` (any letter case).
pub(super) fn strip_md(name: &str) -> &str {
    name.len()
        .checked_sub(3)
        .and_then(|i| Some((name.get(..i)?, name.get(i..)?)))
        .filter(|(_, ext)| ext.eq_ignore_ascii_case(".md"))
        .map_or(name, |(stem, _)| stem)
}

/// The files of one state of the vault.
struct Files {
    /// Notes in scan order (by lowercased name); decides ties.
    notes: Vec<String>,
    by_name: HashMap<String, Vec<usize>>,
    /// Lowercased path → path, for every file.
    by_path: HashMap<String, String>,
}

impl Files {
    fn new(mut notes: Vec<String>, assets: impl Iterator<Item = String>) -> Self {
        notes.sort_by_cached_key(|rel| strip_md(name_of(rel)).to_lowercase());
        let mut by_name: HashMap<String, Vec<usize>> = HashMap::new();
        for (i, rel) in notes.iter().enumerate() {
            by_name
                .entry(strip_md(name_of(rel)).to_lowercase())
                .or_default()
                .push(i);
        }
        let by_path = notes
            .iter()
            .cloned()
            .chain(assets)
            .map(|rel| (rel.to_lowercase(), rel))
            .collect();
        Self {
            notes,
            by_name,
            by_path,
        }
    }

    /// The notes a wikilink target reaches: the winner first, then others at
    /// the same depth.
    fn wiki(&self, target: &str) -> Vec<&str> {
        let wanted = strip_md(target.trim()).to_lowercase();
        if wanted.is_empty() {
            return Vec::new();
        }
        let mut matches: Vec<usize> = self.by_name.get(&wanted).cloned().unwrap_or_default();
        if wanted.contains('/') {
            let suffix = format!("/{wanted}");
            matches.extend(self.notes.iter().enumerate().filter_map(|(i, rel)| {
                let path = strip_md(rel).to_lowercase();
                (path == wanted || path.ends_with(&suffix)).then_some(i)
            }));
        }
        let depth = |i: &usize| self.notes[*i].matches('/').count();
        let Some(min) = matches.iter().map(depth).min() else {
            return Vec::new();
        };
        matches.retain(|i| depth(i) == min);
        matches.sort_unstable();
        matches
            .into_iter()
            .map(|i| self.notes[i].as_str())
            .collect()
    }

    /// The file a path written in a note of `folder` points to.
    fn file(&self, folder: &str, path: &str) -> Option<(&str, Via)> {
        let find = |base: &str| {
            let rel = normalize(base)?.to_lowercase();
            self.by_path
                .get(&rel)
                .or_else(|| self.by_path.get(&format!("{rel}.md")))
                .map(String::as_str)
        };
        if let Some(rooted) = path.strip_prefix('/') {
            return find(rooted).map(|f| (f, Via::Root));
        }
        if !folder.is_empty() {
            if let Some(found) = find(&format!("{folder}/{path}")) {
                return Some((found, Via::Relative));
            }
        }
        if let Some(found) = find(path) {
            return Some((found, Via::Root));
        }
        let name = name_of(path);
        if !is_media(name) {
            return None;
        }
        let mut level = folder;
        loop {
            for sub in ATTACHMENT_FOLDERS {
                if let Some(found) = find(&join_rel(level, &format!("{sub}/{name}"))) {
                    return Some((found, Via::Attachment));
                }
            }
            if level.is_empty() {
                return None;
            }
            level = parent_of(level);
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Via {
    Relative,
    Root,
    Attachment,
}

fn is_media(name: &str) -> bool {
    name.rsplit_once('.')
        .is_some_and(|(_, ext)| MEDIA.contains(&ext.to_ascii_lowercase().as_str()))
}

/// Resolve `.` and `..`; `None` when the path leaves the vault.
fn normalize(path: &str) -> Option<String> {
    let mut out: Vec<&str> = Vec::new();
    for part in path.split('/') {
        match part {
            "" | "." => {}
            ".." => {
                out.pop()?;
            }
            p => out.push(p),
        }
    }
    (!out.is_empty()).then(|| out.join("/"))
}

/// The relative path from `folder` to the file `to`.
fn relative(folder: &str, to: &str) -> String {
    let from: Vec<&str> = folder.split('/').filter(|p| !p.is_empty()).collect();
    let to: Vec<&str> = to.split('/').collect();
    let common = from
        .iter()
        .zip(&to[..to.len() - 1])
        .take_while(|(a, b)| a == b)
        .count();
    let mut out = vec![".."; from.len() - common];
    out.extend(&to[common..]);
    out.join("/")
}

/// The effect of one rename or move on all links.
pub(super) struct Plan {
    old: Files,
    new: Files,
    /// Old path → new path, for files that move.
    moved: HashMap<String, String>,
    /// New paths of those files.
    arrived: Vec<String>,
}

/// A replacement of a byte range of a note.
struct Edit {
    start: usize,
    end: usize,
    text: String,
}

impl Plan {
    pub(super) fn new(
        notes: &[String],
        assets: &[String],
        new_path: &dyn Fn(&str) -> String,
    ) -> Self {
        let moved: HashMap<String, String> = notes
            .iter()
            .chain(assets)
            .filter_map(|rel| {
                let to = new_path(rel);
                (to != *rel).then(|| (rel.clone(), to))
            })
            .collect();
        Self {
            old: Files::new(notes.to_vec(), assets.iter().cloned()),
            new: Files::new(
                notes.iter().map(|n| new_path(n)).collect(),
                assets.iter().map(|a| new_path(a)),
            ),
            arrived: moved.values().cloned().collect(),
            moved,
        }
    }

    /// The new content of the note that was at `old_rel` and is now at
    /// `new_rel`, with the number of changed links; `None` when unchanged.
    pub(super) fn rewrite(
        &self,
        old_rel: &str,
        new_rel: &str,
        content: &str,
    ) -> Option<(String, usize)> {
        let mask = code_mask(content);
        let (old_folder, new_folder) = (parent_of(old_rel), parent_of(new_rel));
        let bytes = content.as_bytes();
        let mut edits: Vec<Edit> = Vec::new();
        let mut at = 0;
        while at + 1 < bytes.len() {
            if !mask[at] && &bytes[at..at + 2] == b"[[" && !escaped(bytes, at) {
                if let Some(next) =
                    self.wikilink(content, at + 2, old_folder, new_folder, &mut edits)
                {
                    at = next;
                    continue;
                }
            } else if !mask[at]
                && (&bytes[at..at + 2] == b"]("
                    || (&bytes[at..at + 2] == b"]:" && is_reference_definition(content, at)))
            {
                self.markdown_link(content, at + 2, old_folder, new_folder, &mut edits);
            }
            at += 1;
        }
        if edits.is_empty() {
            return None;
        }
        let count = edits.len();
        let mut out = String::with_capacity(content.len() + 32);
        let mut done = 0;
        for edit in edits {
            out.push_str(&content[done..edit.start]);
            out.push_str(&edit.text);
            done = edit.end;
        }
        out.push_str(&content[done..]);
        Some((out, count))
    }

    fn new_path_of<'a>(&'a self, old: &'a str) -> &'a str {
        self.moved.get(old).map_or(old, String::as_str)
    }

    /// Does `target` still (unambiguously enough) reach the note `goal`?
    fn wiki_reaches(&self, target: &str, goal: &str) -> bool {
        let found = self.new.wiki(target);
        found.first() == Some(&goal)
            && (found.len() == 1 || !found.iter().any(|f| self.arrived.iter().any(|a| a == f)))
    }

    /// Handle `[[…]]` whose inside starts at `start`; returns where the link
    /// ends.
    fn wikilink(
        &self,
        content: &str,
        start: usize,
        old_folder: &str,
        new_folder: &str,
        edits: &mut Vec<Edit>,
    ) -> Option<usize> {
        let rest = &content[start..];
        let line = &rest[..rest.find('\n').unwrap_or(rest.len())];
        let inner = &line[..line.find("]]")?];
        if inner.contains(['[', ']']) {
            return None;
        }
        let end = start + inner.len() + 2;
        // Inside tables the alias separator is written `\|`.
        let main = match inner.find('|') {
            Some(bar) => inner[..bar].strip_suffix('\\').unwrap_or(&inner[..bar]),
            None => inner,
        };
        let mut head = &main[..main.find('#').unwrap_or(main.len())];
        let resolves =
            |t: &str| !self.old.wiki(t).is_empty() || self.old.file(old_folder, t.trim()).is_some();
        if let Some(caret) = head.find('^') {
            if !resolves(head) {
                head = &head[..caret];
            }
        }
        let target = head.trim();
        if target.is_empty() {
            return Some(end);
        }
        let offset = start + (head.len() - head.trim_start().len());
        let replacement = match self.old.wiki(target).first() {
            Some(old) => self.new_wiki_target(target, self.new_path_of(old)),
            // Embedded files get a vault path: wikilinks have no `../` style.
            None => self.old.file(old_folder, target).and_then(|(old, _)| {
                self.new_file_target(target, self.new_path_of(old), Via::Root, new_folder)
            }),
        };
        if let Some(text) = replacement {
            edits.push(Edit {
                start: offset,
                end: offset + target.len(),
                text,
            });
        }
        Some(end)
    }

    /// The new text of a wikilink target that must reach `goal`, or `None`
    /// when the old text still does.
    fn new_wiki_target(&self, target: &str, goal: &str) -> Option<String> {
        if self.wiki_reaches(target, goal) {
            return None;
        }
        let stripped = strip_md(target);
        let full = strip_md(goal);
        // Keep the style: as many path segments as were written.
        let parts: Vec<&str> = full.split('/').collect();
        let keep = stripped.split('/').count().min(parts.len());
        let short = parts[parts.len() - keep..].join("/");
        let mut text = if self.wiki_reaches(&short, goal) {
            short
        } else {
            full.to_owned()
        };
        if stripped.len() != target.len() {
            text.push_str(&target[stripped.len()..]);
        }
        (text != target).then_some(text)
    }

    /// The new text of a path to the file `goal`, or `None` when the old
    /// text still reaches it.
    fn new_file_target(
        &self,
        path: &str,
        goal: &str,
        via: Via,
        new_folder: &str,
    ) -> Option<String> {
        let reaches = |p: &str| self.new.file(new_folder, p).map(|(f, _)| f) == Some(goal);
        if reaches(path) {
            return None;
        }
        let written = if is_note(goal) && !is_note(path) {
            strip_md(goal)
        } else {
            goal
        };
        let candidate = match via {
            Via::Relative => {
                let rel = relative(new_folder, written);
                if path.starts_with("./") && !rel.starts_with("..") {
                    format!("./{rel}")
                } else {
                    rel
                }
            }
            Via::Root if path.starts_with('/') => format!("/{written}"),
            Via::Root | Via::Attachment => written.to_owned(),
        };
        Some(if reaches(&candidate) {
            candidate
        } else {
            format!("/{written}")
        })
    }

    /// Handle the destination of `[x](…)` or `[x]: …` starting at `from`.
    fn markdown_link(
        &self,
        content: &str,
        from: usize,
        old_folder: &str,
        new_folder: &str,
        edits: &mut Vec<Edit>,
    ) {
        let rest = &content[from..];
        let line = &rest[..rest.find(['\n', '\r']).unwrap_or(rest.len())];
        let indent = line.len() - line.trim_start().len();
        let line = &line[indent..];
        let (start, dest, angled) = if let Some(inner) = line.strip_prefix('<') {
            let Some(close) = inner.find('>') else { return };
            (from + indent + 1, &inner[..close], true)
        } else {
            let mut depth = 0usize;
            let mut len = line.len();
            for (i, c) in line.char_indices() {
                match c {
                    '(' => depth += 1,
                    ')' if depth > 0 => depth -= 1,
                    ')' | ' ' | '\t' => {
                        len = i;
                        break;
                    }
                    _ => {}
                }
            }
            // `[x](my note.md)` is not a link: only `)` or a title may follow.
            let after = line[len..].trim_start();
            if !(after.is_empty() || after.starts_with([')', '"', '\'', '('])) {
                return;
            }
            (from + indent, &line[..len], false)
        };
        let raw = &dest[..dest.find(['#', '?']).unwrap_or(dest.len())];
        if raw.is_empty() || raw.starts_with("//") || raw.contains('\\') || has_scheme(raw) {
            return;
        }
        let path = percent_decode(raw);
        let Some((old, via)) = self.old.file(old_folder, &path) else {
            return;
        };
        let goal = self.new_path_of(old);
        if let Some(new) = self.new_file_target(&path, goal, via, new_folder) {
            edits.push(Edit {
                start,
                end: start + raw.len(),
                text: if angled { new } else { encode(&new, raw) },
            });
        }
    }
}

fn escaped(bytes: &[u8], at: usize) -> bool {
    bytes[..at]
        .iter()
        .rev()
        .take_while(|b| **b == b'\\')
        .count()
        % 2
        == 1
}

/// Is the `]:` at `at` the end of the label of `[label]: destination`?
fn is_reference_definition(content: &str, at: usize) -> bool {
    let line_start = content[..at].rfind('\n').map_or(0, |i| i + 1);
    let label = content[line_start..at].trim_start_matches('\u{feff}');
    let trimmed = label.trim_start_matches(' ');
    label.len() - trimmed.len() <= 3
        && trimmed.starts_with('[')
        && !trimmed.starts_with("[[")
        && !trimmed.starts_with("[^")
        && !trimmed[1..].contains(['[', ']'])
}

fn has_scheme(dest: &str) -> bool {
    dest.split_once(':').is_some_and(|(scheme, _)| {
        scheme.starts_with(|c: char| c.is_ascii_alphabetic())
            && scheme
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || "+.-".contains(c))
    })
}

fn percent_decode(raw: &str) -> String {
    let bytes = raw.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        let hex = |b: u8| (b as char).to_digit(16);
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let (Some(a), Some(b)) = (hex(bytes[i + 1]), hex(bytes[i + 2])) {
                out.push((a * 16 + b) as u8);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8(out).unwrap_or_else(|_| raw.to_owned())
}

/// Encode a new destination the way the old one was written.
fn encode(path: &str, old: &str) -> String {
    let encoded_unicode = old
        .as_bytes()
        .windows(2)
        .any(|w| w[0] == b'%' && matches!(w[1], b'8'..=b'9' | b'A'..=b'F' | b'a'..=b'f'));
    let mut out = String::new();
    for c in path.chars() {
        if " ()%#?<>".contains(c) || (encoded_unicode && !c.is_ascii()) {
            let mut buf = [0u8; 4];
            for b in c.encode_utf8(&mut buf).bytes() {
                out.push_str(&format!("%{b:02X}"));
            }
        } else {
            out.push(c);
        }
    }
    out
}

/// One flag per byte: true inside front matter, fenced code and inline code.
fn code_mask(content: &str) -> Vec<bool> {
    let mut mask = vec![false; content.len()];
    let mut offset = 0;
    let mut lines = content.split_inclusive('\n').peekable();

    // Front matter.
    let is_rule = |l: &str, dots: bool| {
        let l = l.trim_start_matches('\u{feff}').trim_end();
        l == "---" || (dots && l == "...")
    };
    if lines.peek().is_some_and(|l| is_rule(l, false)) {
        let mut end = 0;
        for (i, line) in content.split_inclusive('\n').enumerate() {
            end += line.len();
            if i > 0 && is_rule(line, true) {
                mask[..end].fill(true);
                while offset < end {
                    offset += lines.next().map_or(end, str::len);
                }
                break;
            }
        }
    }

    let mut fence: Option<(u8, usize)> = None;
    // Start of the current paragraph: inline code cannot leave it.
    let mut block: Option<usize> = None;
    for line in lines {
        let (start, end) = (offset, offset + line.len());
        offset = end;
        let mut text = line.trim_start_matches('\u{feff}').trim();
        while let Some(quoted) = text.strip_prefix('>') {
            text = quoted.trim_start();
        }
        let item = list_item(text);
        let body = item.unwrap_or(text);
        let first = body.bytes().next().unwrap_or(0);
        let run = body.bytes().take_while(|b| *b == first).count();
        if let Some((ch, len)) = fence {
            mask[start..end].fill(true);
            if first == ch && run >= len && body[run..].trim().is_empty() {
                fence = None;
            }
            continue;
        }
        let opens = run >= 3 && (first == b'~' || (first == b'`' && !body[run..].contains('`')));
        let heading = text.starts_with('#');
        if opens || text.is_empty() || heading || item.is_some() || text.starts_with('|') {
            if let Some(from) = block.take() {
                mask_inline_code(content, from, start, &mut mask);
            }
        }
        if opens {
            mask[start..end].fill(true);
            fence = Some((first, run));
        } else if heading {
            mask_inline_code(content, start, end, &mut mask);
        } else if !text.is_empty() {
            block.get_or_insert(start);
        }
    }
    if let Some(from) = block {
        mask_inline_code(content, from, content.len(), &mut mask);
    }
    mask
}

/// The text after a list marker, if `text` is a list item.
fn list_item(text: &str) -> Option<&str> {
    let rest = match text.strip_prefix(['-', '*', '+']) {
        Some(rest) => rest,
        None => {
            let digits = text.bytes().take_while(u8::is_ascii_digit).count();
            if digits == 0 {
                return None;
            }
            text[digits..].strip_prefix(['.', ')'])?
        }
    };
    rest.starts_with(' ').then(|| rest.trim_start())
}

/// Mark the `` `code` `` spans between `from` and `to`.
fn mask_inline_code(content: &str, from: usize, to: usize, mask: &mut [bool]) {
    let bytes = &content.as_bytes()[..to];
    let run = |i: usize| bytes[i..].iter().take_while(|b| **b == b'`').count();
    let mut i = from;
    while i < to {
        if bytes[i] != b'`' || escaped(bytes, i) {
            i += 1;
            continue;
        }
        let len = run(i);
        let mut j = i + len;
        let close = loop {
            if j >= to {
                break None;
            }
            if bytes[j] == b'`' {
                if run(j) == len {
                    break Some(j + len);
                }
                j += run(j);
            } else {
                j += 1;
            }
        };
        match close {
            Some(end) => {
                mask[i..end].fill(true);
                i = end;
            }
            None => i += len,
        }
    }
}
