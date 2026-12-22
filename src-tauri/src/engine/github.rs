//! What waits on GitHub for a project: open issues and pull requests, read
//! through the `gh` command line tool with the user's own login.

use std::path::Path;
use std::process::Command;

use serde::{Deserialize, Serialize};

use crate::engine::desktop;
use crate::engine::error::AetherError;

const LIMIT: &str = "12";

/// Whether GitHub can be asked, and if not, why.
#[derive(Debug, Clone, Copy, Serialize, PartialEq)]
#[serde(rename_all = "snake_case")]
pub enum GitHubAccess {
    Ready,
    /// `gh` is not installed.
    NoTool,
    /// `gh` is installed but nobody is signed in.
    SignedOut,
    /// The project has no remote on GitHub.
    NoRemote,
}

/// An open issue or pull request.
#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct GitHubItem {
    pub number: u64,
    pub title: String,
    pub url: String,
    pub author: String,
    /// RFC 3339.
    pub updated_at: String,
    /// Pull requests only.
    pub draft: bool,
    /// Pull requests only: `APPROVED`, `CHANGES_REQUESTED`, `REVIEW_REQUIRED`.
    pub review: Option<String>,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct GitHubOverview {
    pub access: GitHubAccess,
    pub issues: Vec<GitHubItem>,
    pub pulls: Vec<GitHubItem>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawItem {
    number: u64,
    title: String,
    url: String,
    author: Option<RawAuthor>,
    updated_at: String,
    #[serde(default)]
    is_draft: bool,
    #[serde(default)]
    review_decision: Option<String>,
}

#[derive(Deserialize)]
struct RawAuthor {
    #[serde(default)]
    login: String,
}

fn parse_items(json: &str) -> Result<Vec<GitHubItem>, AetherError> {
    let raw: Vec<RawItem> = serde_json::from_str(json).map_err(|e| {
        AetherError::Message(format!("GitHub sent an answer AETHER cannot read ({e})."))
    })?;
    Ok(raw
        .into_iter()
        .map(|r| GitHubItem {
            number: r.number,
            title: r.title,
            url: r.url,
            author: r.author.map(|a| a.login).unwrap_or_default(),
            updated_at: r.updated_at,
            draft: r.is_draft,
            review: r.review_decision.filter(|d| !d.is_empty()),
        })
        .collect())
}

fn gh(dir: &Path, args: &[&str]) -> std::io::Result<std::process::Output> {
    let mut cmd = Command::new("gh");
    desktop::hide_console(&mut cmd);
    cmd.args(args)
        .current_dir(dir)
        .env("GH_PROMPT_DISABLED", "1")
        .env("NO_COLOR", "1")
        .output()
}

/// Open issues and pull requests of the project in `dir`, whose `origin`
/// is `remote`.
pub fn overview(dir: &Path, remote: Option<&str>) -> Result<GitHubOverview, AetherError> {
    let without = |access| GitHubOverview {
        access,
        issues: Vec::new(),
        pulls: Vec::new(),
    };
    if !remote.is_some_and(|r| r.starts_with("https://github.com/")) {
        return Ok(without(GitHubAccess::NoRemote));
    }
    match gh(dir, &["auth", "status"]) {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
            return Ok(without(GitHubAccess::NoTool))
        }
        Err(e) => return Err(AetherError::Io(e)),
        Ok(output) if !output.status.success() => return Ok(without(GitHubAccess::SignedOut)),
        Ok(_) => {}
    }
    let list = |kind: &str, fields: &str| {
        let output = gh(dir, &[kind, "list", "--limit", LIMIT, "--json", fields])?;
        if output.status.success() {
            return parse_items(&String::from_utf8_lossy(&output.stdout));
        }
        let error = String::from_utf8_lossy(&output.stderr).trim().to_owned();
        // A repository can have its issues switched off.
        if error.contains("disabled issues") {
            return Ok(Vec::new());
        }
        Err(AetherError::Message(format!("GitHub: {error}")))
    };
    Ok(GitHubOverview {
        access: GitHubAccess::Ready,
        issues: list("issue", "number,title,url,author,updatedAt")?,
        pulls: list(
            "pr",
            "number,title,url,author,updatedAt,isDraft,reviewDecision",
        )?,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_what_gh_prints() {
        let items = parse_items(
            r#"[{"number":7,"title":"Fix it","url":"https://github.com/a/b/pull/7","author":{"login":"mara"},
                 "updatedAt":"2026-12-01T10:00:00Z","isDraft":true,"reviewDecision":"APPROVED"},
                {"number":8,"title":"Bug","url":"u","author":null,"updatedAt":"x","reviewDecision":""}]"#,
        )
        .expect("parse");
        assert_eq!(items[0].author, "mara");
        assert!(items[0].draft);
        assert_eq!(items[0].review.as_deref(), Some("APPROVED"));
        assert_eq!(items[1].author, "");
        assert_eq!(items[1].review, None);
        assert!(parse_items("nope").is_err());
    }

    #[test]
    fn asks_nobody_without_a_github_remote() {
        let dir = tempfile::tempdir().expect("tempdir");
        for remote in [None, Some("https://gitlab.com/a/b")] {
            let overview = overview(dir.path(), remote).expect("overview");
            assert_eq!(overview.access, GitHubAccess::NoRemote);
        }
    }
}
