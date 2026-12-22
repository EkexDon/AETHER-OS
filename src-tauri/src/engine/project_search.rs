//! Find in project: text search over a code folder. Follows `.gitignore`,
//! skips binaries and huge files.

use crate::engine::fs_guard::UiPath as _;
use std::path::Path;

use ignore::WalkBuilder;
use regex::RegexBuilder;
use serde::Serialize;

use crate::engine::error::AetherError;

/// Hits at which a search stops; more would not be read anyway.
const MAX_HITS: usize = 500;
const MAX_FILE_BYTES: u64 = 1024 * 1024;
/// Characters kept of a long line, around the match.
const MAX_LINE: usize = 240;

/// One matching line.
#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct SearchHit {
    /// 1-based.
    pub line: usize,
    /// 1-based column of the match in the file, in UTF-16 units like Monaco.
    pub column: usize,
    /// The line, shortened around the match.
    pub text: String,
    /// Where the match sits in `text`, in UTF-16 units.
    pub start: usize,
    pub end: usize,
}

/// The matching lines of one file.
#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct FileHits {
    pub path: String,
    /// Path inside the project.
    pub relative: String,
    pub hits: Vec<SearchHit>,
}

/// The result of a search; `truncated` when it stopped at the limit.
#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct ProjectHits {
    pub files: Vec<FileHits>,
    pub truncated: bool,
}

/// How to read the query.
#[derive(Debug, Clone, Copy, Default)]
pub struct SearchOptions {
    pub case_sensitive: bool,
    pub regex: bool,
}

/// Search every text file below `root` line by line.
pub fn search_project(
    root: &Path,
    query: &str,
    options: SearchOptions,
) -> Result<ProjectHits, AetherError> {
    let mut result = ProjectHits {
        files: Vec::new(),
        truncated: false,
    };
    if query.trim().is_empty() {
        return Ok(result);
    }
    let pattern = if options.regex {
        query.to_owned()
    } else {
        regex::escape(query)
    };
    let regex = RegexBuilder::new(&pattern)
        .case_insensitive(!options.case_sensitive)
        .size_limit(1 << 20)
        .build()
        .map_err(|_| AetherError::Message("This is no valid regular expression.".into()))?;

    let walker = WalkBuilder::new(root)
        .hidden(false)
        .require_git(false)
        .max_filesize(Some(MAX_FILE_BYTES))
        .filter_entry(|e| {
            !matches!(
                e.file_name().to_str(),
                Some(".git" | "node_modules" | "target")
            )
        })
        .sort_by_file_path(Path::cmp)
        .build();
    let mut left = MAX_HITS;
    for entry in walker.filter_map(|e| e.ok()) {
        if !entry.file_type().is_some_and(|t| t.is_file()) {
            continue;
        }
        let Ok(bytes) = std::fs::read(entry.path()) else {
            continue;
        };
        if bytes.contains(&0) {
            continue;
        }
        let Ok(content) = String::from_utf8(bytes) else {
            continue;
        };
        let mut hits = Vec::new();
        for (index, line) in content.lines().enumerate() {
            let Some(found) = regex.find(line).filter(|m| !m.is_empty()) else {
                continue;
            };
            if left == 0 {
                result.truncated = true;
                break;
            }
            left -= 1;
            hits.push(hit(index + 1, line, found.start(), found.end()));
        }
        if !hits.is_empty() {
            result.files.push(FileHits {
                path: entry.path().ui(),
                relative: entry
                    .path()
                    .strip_prefix(root)
                    .unwrap_or(entry.path())
                    .to_string_lossy()
                    .replace('\\', "/"),
                hits,
            });
        }
        if result.truncated {
            break;
        }
    }
    Ok(result)
}

fn utf16(text: &str) -> usize {
    text.encode_utf16().count()
}

fn hit(line: usize, text: &str, start: usize, end: usize) -> SearchHit {
    let before: Vec<char> = text[..start].chars().collect();
    let matched: String = text[start..end].chars().take(MAX_LINE).collect();
    // Keep the match in view: at most a third of the room goes before it.
    let kept = before.len().min(MAX_LINE / 3);
    let mut prefix: String = before[before.len() - kept..].iter().collect();
    prefix = if kept < before.len() {
        format!("…{prefix}")
    } else {
        prefix.trim_start().to_owned()
    };
    let suffix: String = text[end..].chars().take(MAX_LINE - kept).collect();
    let from = utf16(&prefix);
    SearchHit {
        line,
        column: utf16(&text[..start]) + 1,
        start: from,
        end: from + utf16(&matched),
        text: format!("{prefix}{matched}{}", suffix.trim_end()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn project(files: &[(&str, &str)]) -> tempfile::TempDir {
        let dir = tempfile::tempdir().expect("tempdir");
        for (path, text) in files {
            let path = dir.path().join(path);
            std::fs::create_dir_all(path.parent().expect("parent")).expect("mkdir");
            std::fs::write(path, text).expect("write");
        }
        dir
    }

    fn found(dir: &tempfile::TempDir, query: &str, options: SearchOptions) -> Vec<(String, usize)> {
        search_project(dir.path(), query, options)
            .expect("search")
            .files
            .into_iter()
            .flat_map(|f| {
                f.hits
                    .into_iter()
                    .map(move |h| (f.relative.clone(), h.line))
            })
            .collect()
    }

    #[test]
    fn finds_lines_and_respects_gitignore() {
        let dir = project(&[
            (".gitignore", "out/\n"),
            (
                "src/main.rs",
                "fn main() {\n    greet();\n}\nfn Greet() {}\n",
            ),
            ("out/main.rs", "greet"),
            ("node_modules/x.js", "greet"),
            ("logo.bin", "greet\0"),
        ]);
        let default = SearchOptions::default();
        let main = |line| ("src/main.rs".to_owned(), line);
        assert_eq!(found(&dir, "greet", default), vec![main(2), main(4)]);
        let exact = SearchOptions {
            case_sensitive: true,
            ..default
        };
        assert_eq!(found(&dir, "greet", exact), vec![main(2)]);
        // Special characters are plain text unless a pattern is asked for.
        assert_eq!(found(&dir, "main()", default), vec![main(1)]);
        let regex = SearchOptions {
            regex: true,
            ..default
        };
        assert_eq!(found(&dir, r"^fn \w+", regex), vec![main(1), main(4)]);
        assert!(search_project(dir.path(), "(", regex).is_err());
        assert!(found(&dir, "  ", default).is_empty());
    }

    #[test]
    fn marks_the_match_in_long_and_wide_lines() {
        let long = format!("{}needle{}", "ä".repeat(300), "x".repeat(400));
        let hit = &search_project(
            project(&[("a.txt", &format!("\t😀 needle\n{long}"))]).path(),
            "needle",
            SearchOptions::default(),
        )
        .expect("search")
        .files[0]
            .hits
            .clone();
        let marked = |h: &SearchHit| {
            String::from_utf16(&h.text.encode_utf16().collect::<Vec<_>>()[h.start..h.end])
                .expect("utf16")
        };
        assert_eq!(hit[0].column, 5); // tab, emoji (two units), space
        assert_eq!(hit[0].text, "😀 needle");
        assert_eq!(marked(&hit[0]), "needle");
        assert_eq!(marked(&hit[1]), "needle");
        assert_eq!(hit[1].column, 301);
        assert!(hit[1].text.starts_with('…') && hit[1].text.chars().count() < 260);
    }

    #[test]
    fn stops_at_the_limit() {
        let dir = project(&[("a.txt", &"x\n".repeat(MAX_HITS + 5))]);
        let result = search_project(dir.path(), "x", SearchOptions::default()).expect("search");
        assert_eq!(result.files[0].hits.len(), MAX_HITS);
        assert!(result.truncated);
    }
}
