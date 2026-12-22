/** Projects beyond the local disk (`src-tauri/src/commands/remote_commands.rs`). */
import type { GitHubOverview, GitProgress, ProjectHits, ProjectTemplate } from "../../types";
import { call, listenSafe, type UnlistenFn } from "./core";

/** Event with {@link GitProgress} while git talks to a server. */
export const GIT_PROGRESS_EVENT = "git-progress";

/** Clone into the project folder `parent`; resolves to the new project's path. */
export const gitClone = (url: string, parent: string, id: string) => call<string>("cmd_git_clone", { url, parent, id });
/** Stop a running clone, fetch, pull or push; resolves to whether one ran. */
export const gitCancel = (id: string) => call<boolean>("cmd_git_cancel", { id });
/** Ask the server what is new, without changing files. */
export const gitFetch = (path: string) => call<string>("cmd_git_fetch", { path });
/** Bring in the server's commits; `rebase` puts own commits on top of them. */
export const gitPull = (path: string, rebase: boolean) => call<string>("cmd_git_pull", { path, rebase });
/** Send the current branch to the server. */
export const gitPush = (path: string) => call<string>("cmd_git_push", { path });
/** Start tracking a folder with Git. */
export const gitInit = (path: string) => call<void>("cmd_git_init", { path });
/** The web page of the project's `origin`. */
export const gitWebUrl = (path: string) => call<string | null>("cmd_git_web_url", { path });
/** Open issues and pull requests, through the `gh` tool. */
export const githubOverview = (path: string) => call<GitHubOverview>("cmd_github_overview", { path });
/** Start a new project; resolves to its path. */
export const createProject = (parent: string, name: string, template: ProjectTemplate) =>
  call<string>("cmd_create_project", { parent, name, template });
/** Search the text of a project, respecting `.gitignore`. */
export const searchProject = (path: string, query: string, options: { caseSensitive: boolean; regex: boolean }) =>
  call<ProjectHits>("cmd_search_project", { path, query, ...options });

/** Subscribe to progress of clone, fetch, pull and push. */
export const onGitProgress = (handler: (progress: GitProgress) => void): Promise<UnlistenFn> =>
  listenSafe<GitProgress>(GIT_PROGRESS_EVENT, handler);
