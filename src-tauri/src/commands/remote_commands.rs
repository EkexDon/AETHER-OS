//! Projects beyond the local disk: clone, fetch, pull, push, GitHub, plus
//! starting a new project and searching one.

use crate::engine::fs_guard::UiPath as _;
use std::path::PathBuf;

use tauri::{AppHandle, Emitter, State};

use crate::commands::ide_commands::workspace;
use crate::engine::error::AetherError;
use crate::engine::git_remote::{self, GitProgress};
use crate::engine::git_repo::GitRepo;
use crate::engine::github::{self, GitHubOverview};
use crate::engine::project_search::{self, ProjectHits, SearchOptions};
use crate::engine::projects;
use crate::AppState;

/// Event with [`GitProgress`] while git talks to a server.
const GIT_PROGRESS_EVENT: &str = "git-progress";

/// Run blocking work off the async runtime.
async fn blocking<T: Send + 'static>(
    work: impl FnOnce() -> Result<T, AetherError> + Send + 'static,
) -> Result<T, AetherError> {
    tauri::async_runtime::spawn_blocking(work)
        .await
        .map_err(|e| AetherError::Message(format!("The work was interrupted ({e}).")))?
}

/// The work tree of the project at `path`, inside the allowed folders.
fn work_tree(state: &State<'_, AppState>, path: &str) -> Result<PathBuf, AetherError> {
    let ws = workspace(state);
    let dir = GitRepo::open(&ws.resolve_existing(path)?)?
        .workdir()?
        .to_path_buf();
    let dir = crate::engine::fs_guard::canonicalize(&dir).unwrap_or(dir);
    if !ws.roots().iter().any(|root| dir.starts_with(root)) {
        return Err(AetherError::InvalidInput(format!(
            "repository root is outside the allowed project directories: {}",
            dir.display()
        )));
    }
    Ok(dir)
}

/// Run git in a project, streaming progress under the job id `path`.
async fn network(
    app: AppHandle,
    state: State<'_, AppState>,
    path: String,
    args: Vec<&'static str>,
) -> Result<String, AetherError> {
    let dir = work_tree(&state, &path)?;
    let jobs = state.git_jobs.clone();
    blocking(move || {
        jobs.run(&path, &dir, &args, |p: GitProgress| {
            let _ = app.emit(GIT_PROGRESS_EVENT, p);
        })
    })
    .await
}

/// Clone a repository into one of the project folders; returns its path.
/// Progress arrives as `git-progress` events under `id`.
#[tauri::command]
pub async fn cmd_git_clone(
    app: AppHandle,
    state: State<'_, AppState>,
    url: String,
    parent: String,
    id: String,
) -> Result<String, AetherError> {
    let url = git_remote::clone_url(&url)?;
    let parent = workspace(&state).resolve_existing(&parent)?;
    let target = git_remote::clone_target(&url, &parent)?;
    let jobs = state.git_jobs.clone();
    blocking(move || {
        let folder = target.ui();
        // git removes what it created when it is stopped or fails.
        jobs.run(
            &id,
            &parent,
            &["clone", "--progress", "--", &url, &folder],
            |p| {
                let _ = app.emit(GIT_PROGRESS_EVENT, p);
            },
        )
        .inspect_err(|_| {
            // Killed, it had no chance to; the folder did not exist before.
            let _ = std::fs::remove_dir_all(&target);
        })?;
        Ok(folder)
    })
    .await
}

/// Stop a running clone, fetch, pull or push.
#[tauri::command]
pub async fn cmd_git_cancel(state: State<'_, AppState>, id: String) -> Result<bool, AetherError> {
    Ok(state.git_jobs.cancel(&id))
}

/// Ask the server what is new, without changing any file.
#[tauri::command]
pub async fn cmd_git_fetch(
    app: AppHandle,
    state: State<'_, AppState>,
    path: String,
) -> Result<String, AetherError> {
    network(app, state, path, vec!["fetch", "--prune", "--progress"]).await
}

/// Bring in the server's commits. With `rebase`, own commits are put on top
/// of them; without, only a plain fast-forward is done.
#[tauri::command]
pub async fn cmd_git_pull(
    app: AppHandle,
    state: State<'_, AppState>,
    path: String,
    rebase: bool,
) -> Result<String, AetherError> {
    let args = if rebase {
        vec!["pull", "--rebase", "--autostash", "--progress"]
    } else {
        vec!["pull", "--ff-only", "--progress"]
    };
    network(app, state, path, args).await
}

/// Send the current branch to the server, creating it there if needed.
#[tauri::command]
pub async fn cmd_git_push(
    app: AppHandle,
    state: State<'_, AppState>,
    path: String,
) -> Result<String, AetherError> {
    network(
        app,
        state,
        path,
        vec!["push", "--progress", "--set-upstream", "origin", "HEAD"],
    )
    .await
}

/// Start tracking a folder with Git; nothing in it changes.
#[tauri::command]
pub async fn cmd_git_init(state: State<'_, AppState>, path: String) -> Result<(), AetherError> {
    let dir = workspace(&state).resolve_existing(&path)?;
    projects::init_repository(&dir)
}

/// The web page of the project's `origin`, if it has one.
#[tauri::command]
pub async fn cmd_git_web_url(
    state: State<'_, AppState>,
    path: String,
) -> Result<Option<String>, AetherError> {
    let dir = work_tree(&state, &path)?;
    Ok(origin_page(&dir))
}

fn origin_page(dir: &std::path::Path) -> Option<String> {
    let repo = git2::Repository::open(dir).ok()?;
    let remote = repo.find_remote("origin").ok()?;
    git_remote::web_url(remote.url().ok()?)
}

/// Open issues and pull requests, through the `gh` command line tool.
#[tauri::command]
pub async fn cmd_github_overview(
    state: State<'_, AppState>,
    path: String,
) -> Result<GitHubOverview, AetherError> {
    let dir = work_tree(&state, &path)?;
    blocking(move || github::overview(&dir, origin_page(&dir).as_deref())).await
}

/// Start a new project folder with starter files and an empty repository.
#[tauri::command]
pub async fn cmd_create_project(
    state: State<'_, AppState>,
    parent: String,
    name: String,
    template: String,
) -> Result<String, AetherError> {
    let parent = workspace(&state).resolve_existing(&parent)?;
    let dir = projects::create_project(&parent, &name, &template)?;
    Ok(dir.ui())
}

/// Search the text of a project.
#[tauri::command]
pub async fn cmd_search_project(
    state: State<'_, AppState>,
    path: String,
    query: String,
    case_sensitive: bool,
    regex: bool,
) -> Result<ProjectHits, AetherError> {
    let root = workspace(&state).resolve_existing(&path)?;
    let options = SearchOptions {
        case_sensitive,
        regex,
    };
    blocking(move || project_search::search_project(&root, &query, options)).await
}
