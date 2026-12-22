/** Mock handlers for `commands/remote_commands.rs`. */
import type { GitHubItem, GitHubOverview, ProjectFileHits, ProjectHits } from "../../types";
import { MOCK_PROJECTS_ROOT } from "./fixtures/workspace";
import { mockFs } from "./fsStore";
import { addMockRepo, changeMockSync, repoStatus } from "./git";
import { argBool, argString, basename, mockEvents, normalizePath, registerReset, sleep, type MockHandlerMap } from "./runtime";

const running = new Map<string, { cancelled: boolean }>();
registerReset(() => running.clear());

/** Play git's progress for a job; rejects when it is stopped. */
async function progress(id: string, steps: string[]): Promise<void> {
  if (running.has(id)) throw new Error("Git is still busy with this project.");
  const job = { cancelled: false };
  running.set(id, job);
  try {
    for (const text of steps) {
      for (const percent of [12, 58, 100]) {
        await sleep(110);
        if (job.cancelled) throw new Error("Stopped.");
        mockEvents.emit("git-progress", { id, text, percent });
      }
    }
  } finally {
    running.delete(id);
  }
}

const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();
const item = (number: number, title: string, author: string, days: number, rest: Partial<GitHubItem> = {}): GitHubItem => ({
  number,
  title,
  author,
  url: `https://github.com/demo/aether-demo-app/issues/${number}`,
  updated_at: daysAgo(days),
  draft: false,
  review: null,
  ...rest,
});

const STARTERS: Record<string, Record<string, string>> = {
  empty: {},
  python: { "main.py": 'def main():\n    print("Hello")\n', "requirements.txt": "" },
  web: { "index.html": "<!doctype html>\n", "style.css": "", "main.js": "" },
  java: { "Main.java": "public class Main {}\n" },
  c: { "main.c": "int main(void) { return 0; }\n", Makefile: "main: main.c\n" },
  rust: { "Cargo.toml": '[package]\nname = "app"\n', "src/main.rs": "fn main() {}\n" },
  latex: { "main.tex": "\\documentclass{article}\n" },
};

export const remoteHandlers: MockHandlerMap = {
  cmd_git_clone: async (args) => {
    const url = argString(args, "url").trim();
    const name = url.replace(/\/$/, "").split(/[/:]/).pop()?.replace(/\.git$/, "");
    if (!name || url.includes(" ")) throw new Error(`“${url}” is no repository address. Paste a link such as https://github.com/owner/repo.`);
    const root = `${normalizePath(argString(args, "parent"))}/${name}`;
    if (mockFs.isDir(root)) throw new Error(`There is already a folder “${name}”.`);
    await progress(argString(args, "id"), ["Counting objects", "Receiving objects", "Resolving deltas"]);
    addMockRepo(root, { "README.md": `# ${name}\n\nCloned from ${url}\n`, "src/main.rs": "fn main() {}\n", "Cargo.toml": "[package]\n" }, "Initial commit");
    return root;
  },
  cmd_git_cancel: (args) => {
    const job = running.get(argString(args, "id"));
    if (job) job.cancelled = true;
    return job !== undefined;
  },
  cmd_git_fetch: async (args) => {
    await progress(argString(args, "path"), ["Receiving objects"]);
    return "";
  },
  cmd_git_pull: async (args) => {
    const path = argString(args, "path");
    const { ahead, behind } = repoStatus(path);
    if (ahead > 0 && behind > 0 && !argBool(args, "rebase")) {
      throw new Error("Your branch and the server's have both moved on. Pull with rebase to put your commits on top.");
    }
    await progress(path, ["Receiving objects", "Resolving deltas"]);
    changeMockSync(path, { behind: 0 });
    return "";
  },
  cmd_git_push: async (args) => {
    const path = argString(args, "path");
    if (repoStatus(path).behind > 0) throw new Error("The server has commits you do not have yet. Pull first, then push.");
    await progress(path, ["Writing objects"]);
    changeMockSync(path, { ahead: 0 });
    return "";
  },
  cmd_git_init: (args) => addMockRepo(argString(args, "path"), {}, null),
  cmd_git_web_url: (args) => {
    const { root } = { root: repoStatus(argString(args, "path")) && normalizePath(argString(args, "path")) };
    return `https://github.com/demo/${basename(root)}`;
  },
  cmd_github_overview: async (args): Promise<GitHubOverview> => {
    await sleep(300);
    if (basename(argString(args, "path")) !== "aether-demo-app") return { access: "ready", issues: [], pulls: [] };
    return {
      access: "ready",
      issues: [item(31, "Timer drifts when the laptop sleeps", "mara", 1), item(28, "Add a dark theme", "jonas", 4), item(19, "Document the keyboard shortcuts", "lena", 12)],
      pulls: [item(33, "Keep the timer running in the background", "mara", 0.2, { review: "REVIEW_REQUIRED" }), item(30, "Try the new icon set", "demo", 3, { draft: true })],
    };
  },
  cmd_create_project: (args) => {
    const name = argString(args, "name").trim();
    if (!name || /[/\\:]/.test(name) || name.startsWith(".")) throw new Error("Choose a name without slashes or special characters.");
    const root = `${normalizePath(argString(args, "parent"))}/${name}`;
    if (mockFs.isDir(root)) throw new Error(`There is already a folder “${name}”.`);
    const files = { "README.md": `# ${name}\n`, ".gitignore": ".DS_Store\n", ...STARTERS[argString(args, "template")] };
    addMockRepo(root, files, null);
    return root;
  },
  cmd_search_project: (args): ProjectHits => {
    const query = argString(args, "query");
    if (!query.trim()) return { files: [], truncated: false };
    let pattern: RegExp;
    try {
      pattern = new RegExp(argBool(args, "regex") ? query : query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), argBool(args, "caseSensitive") ? "" : "i");
    } catch {
      throw new Error("This is no valid regular expression.");
    }
    const root = normalizePath(argString(args, "path")) || MOCK_PROJECTS_ROOT;
    const files: ProjectFileHits[] = [];
    for (const [relative, content] of [...mockFs.filesUnder(root)].sort(([a], [b]) => a.localeCompare(b))) {
      const hits = content.split("\n").flatMap((raw, i) => {
        const text = raw.trimStart();
        const match = pattern.exec(text);
        if (!match || !match[0]) return [];
        return [{ line: i + 1, column: raw.length - text.length + match.index + 1, text, start: match.index, end: match.index + match[0].length }];
      });
      if (hits.length > 0) files.push({ path: `${root}/${relative}`, relative, hits });
    }
    return { files, truncated: false };
  },
};
