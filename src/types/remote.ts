/** Git over the network, GitHub and project search (`commands/remote_commands.rs`). */

/** Payload of the `git-progress` event. */
export interface GitProgress {
  /** The job: the project's path, or the id given to a clone. */
  id: string;
  /** e.g. `Receiving objects`. */
  text: string;
  percent: number | null;
}

/** Whether GitHub can be asked, and if not, why. */
export type GitHubAccess = "ready" | "no_tool" | "signed_out" | "no_remote";

/** An open issue or pull request. */
export interface GitHubItem {
  number: number;
  title: string;
  url: string;
  author: string;
  /** RFC 3339. */
  updated_at: string;
  draft: boolean;
  /** Pull requests: `APPROVED`, `CHANGES_REQUESTED`, `REVIEW_REQUIRED`. */
  review: string | null;
}

export interface GitHubOverview {
  access: GitHubAccess;
  issues: GitHubItem[];
  pulls: GitHubItem[];
}

/** One line found in a project. */
export interface ProjectHit {
  /** 1-based. */
  line: number;
  /** 1-based. */
  column: number;
  text: string;
  /** The match inside `text`. */
  start: number;
  end: number;
}

export interface ProjectFileHits {
  path: string;
  /** Path inside the project. */
  relative: string;
  hits: ProjectHit[];
}

export interface ProjectHits {
  files: ProjectFileHits[];
  /** The search stopped at its limit. */
  truncated: boolean;
}

/** Starter files a new project can begin with. */
export type ProjectTemplate = "empty" | "python" | "web" | "java" | "c" | "rust" | "latex";
