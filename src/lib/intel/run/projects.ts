import type { Project } from "../../../types";
import {
  getProjectDirs,
  gitDiffFile,
  gitLog,
  gitPull,
  gitPush,
  gitStatus,
  ideCreateFile,
  ideListDir,
  ideReadFile,
  ideRoots,
  ideTrash,
  ideWriteFile,
  intelGitCommit,
  intelRunCommand,
  scanProjects,
  searchProject,
} from "../../ipc";
import { diffLines, hasChanges } from "../../history/diff";
import { isDirty, useIdeStore } from "../../ideStore";
import { toSlashes } from "../../paths";
import { useAetherStore } from "../../store";
import { nameOf, numbered, plural, replaceOnce, type Runners } from "./common";

const MAX_COMMAND_CHARS = 8_000;
const MAX_DIFF_CHARS = 14_000;
const MAX_HITS = 40;

/** Files that hold passwords and keys: the agent neither reads nor writes them. */
export function isSecretFile(path: string): boolean {
  const name = toSlashes(path).split("/").pop()?.toLowerCase() ?? "";
  return (
    (/^\.env(\.|$)/.test(name) && !/\.(example|sample|template)$/.test(name)) ||
    /\.(pem|key|p12|pfx|kdbx|keystore|jks|asc|gpg)$/.test(name) ||
    /^(id_(rsa|dsa|ecdsa|ed25519)|\.npmrc|\.netrc|\.pypirc|\.git-credentials|credentials(\.json)?|secrets?\.(json|ya?ml|toml))$/.test(name) ||
    /\/\.(ssh|aws|gnupg|kube)\//.test(toSlashes(path))
  );
}

export function refuseSecrets(path: string): void {
  if (isSecretFile(path)) throw new Error(`${nameOf(path)} may hold passwords or keys, so it stays closed for you.`);
}

async function findProject(target: string): Promise<Project> {
  const projects = await scanProjects(await getProjectDirs());
  const wanted = toSlashes(target.trim()).replace(/\/+$/, "").toLowerCase();
  const found =
    projects.find((p) => toSlashes(p.path).toLowerCase() === wanted) ??
    projects.find((p) => p.name.toLowerCase() === wanted) ??
    projects.find((p) => p.name.toLowerCase().includes(wanted));
  if (found) return found;
  const names = projects.slice(0, 20).map((p) => p.name).join(", ");
  throw new Error(`There is no project "${target}". ${names ? `Projects: ${names}.` : "No folder with projects is connected yet."}`);
}

const inside = (path: string, folder: string) => {
  const p = toSlashes(path);
  const f = toSlashes(folder).replace(/\/+$/, "");
  return p === f || p.startsWith(`${f}/`);
};

/** Is the file in a connected code folder (and not one of the notes)? */
async function inProjects(path: string): Promise<boolean> {
  const vault = useAetherStore.getState().vaultPath;
  const roots = (await ideRoots()).filter((root) => !vault || !inside(root, vault));
  return roots.some((root) => inside(path, root));
}

/** How to build and test, read from the usual files. */
async function scripts(path: string, files: ReadonlySet<string>): Promise<string[]> {
  const read = (name: string) => (files.has(name) ? ideReadFile(`${path}/${name}`).catch(() => "") : Promise.resolve(""));
  const [npm, make] = await Promise.all([read("package.json"), read("Makefile")]);
  const out: string[] = [];
  try {
    const { scripts: named } = JSON.parse(npm || "{}") as { scripts?: Record<string, string> };
    out.push(...Object.entries(named ?? {}).slice(0, 15).map(([name, command]) => `npm run ${name}: ${command.slice(0, 80)}`));
  } catch {
    // A broken package.json is for the person to see, not a reason to stop.
  }
  out.push(...[...make.matchAll(/^([a-zA-Z][\w-]*):/gm)].slice(0, 10).map((m) => `make ${m[1]}`));
  if (files.has("Cargo.toml")) out.push("cargo build", "cargo test");
  if (files.has("pyproject.toml") || files.has("requirements.txt")) out.push("pytest");
  if (files.has("go.mod")) out.push("go build ./...", "go test ./...");
  return out;
}

async function fileDiff(root: string, file: string, staged: boolean): Promise<string> {
  const diff = await gitDiffFile(root, file, staged);
  if (diff.is_binary) return `### ${file}\n(not a text file)`;
  const lines = diffLines(diff.old_content ?? "", diff.new_content ?? "");
  if (!hasChanges(lines)) return "";
  const sign = { equal: " ", add: "+", remove: "-" } as const;
  // Changed lines with two lines around them.
  const near = lines.map((_, i) => lines.slice(Math.max(0, i - 2), i + 3).some((l) => l.kind !== "equal"));
  const body = lines.flatMap((line, i) => (near[i] ? [`${sign[line.kind]}${line.text}`] : near[i - 1] ? ["…"] : []));
  return `### ${file}\n${body.join("\n")}`;
}

/** Keep the start and the (usually more telling) end of long output. */
function clipMiddle(text: string, max: number): string {
  if (text.length <= max) return text;
  const head = Math.floor(max / 3);
  return `${text.slice(0, head)}\n… ${text.length - max} characters left out …\n${text.slice(-(max - head))}`;
}

/** What `edit_file` would write; also used for the preview before it is approved. */
export async function planFileEdit(path: string, find: string, replace: string): Promise<{ before: string | null; after: string }> {
  refuseSecrets(path);
  if (/(^|\/)\.git(\/|$)/.test(toSlashes(path))) throw new Error("Files inside .git cannot be changed.");
  if (!(await inProjects(path))) throw new Error("Only files in a connected code folder can be changed. For notes use edit_note.");
  if (useIdeStore.getState().tabs.some((t) => toSlashes(t.path) === toSlashes(path) && isDirty(t))) {
    throw new Error("This file is open in the editor with changes that are not saved yet.");
  }
  const before = await ideReadFile(path).catch(() => null);
  if (!find) {
    if (before !== null) throw new Error("The file exists already. Say in find what to replace.");
    return { before: null, after: replace };
  }
  if (before === null) throw new Error("There is no such text file. To create it, leave find empty.");
  return { before, after: replaceOnce(before, find, replace) };
}

export const projectTools: Runners<
  "project_info" | "search_code" | "read_file" | "git_diff" | "edit_file" | "run_command" | "git_commit" | "git_pull" | "git_push"
> = {
  project_info: async (action) => {
    if (!action.project) {
      const projects = await scanProjects(await getProjectDirs());
      const rows = projects.slice(0, 40).map((p) => `- ${p.name} (${p.language}) ${p.path}${p.git_status ? `, ${p.git_status}` : ""}`);
      return { message: "Looked at your projects", data: rows.join("\n") || "No folder with projects is connected yet." };
    }
    const project = await findProject(action.project);
    const [status, log, entries] = await Promise.all([
      gitStatus(project.path).catch(() => null),
      gitLog(project.path, 6).catch(() => []),
      ideListDir(project.path),
    ]);
    const changed = status?.entries ?? [];
    const run = await scripts(project.path, new Set(entries.filter((e) => !e.is_dir).map((e) => e.name)));
    return {
      message: `Looked at ${project.name}`,
      data: [
        `${project.name} (${project.language}) in ${project.path}`,
        status ? `Branch ${status.branch}, ${status.ahead} to push, ${status.behind} to pull` : "No Git repository",
        changed.length ? `Changed files (${changed.length}):\n${changed.slice(0, 30).map((e) => `- ${e.path} (${e.unstaged ?? e.staged})`).join("\n")}` : "Nothing changed since the last commit",
        log.length ? `Last commits:\n${log.map((c) => `- ${c.summary}`).join("\n")}` : "",
        `Top level: ${entries.slice(0, 60).map((e) => (e.is_dir ? `${e.name}/` : e.name)).join(", ")}`,
        run.length ? `Commands:\n${run.map((r) => `- ${r}`).join("\n")}` : "",
      ]
        .filter(Boolean)
        .join("\n\n"),
    };
  },

  search_code: async (action) => {
    const project = await findProject(action.project);
    const found = await searchProject(project.path, action.query, { caseSensitive: false, regex: false });
    const files = found.files.filter((f) => !isSecretFile(f.path));
    const rows = files.flatMap((f) => f.hits.slice(0, 6).map((h) => `${f.path}:${h.line}: ${h.text.trim().slice(0, 200)}`));
    return {
      message: `Searched ${project.name} for “${action.query}”`,
      data: rows.length ? `${rows.slice(0, MAX_HITS).join("\n")}${rows.length > MAX_HITS || found.truncated ? "\n… more. Search for something longer." : ""}` : "Nothing found.",
    };
  },

  read_file: async (action) => {
    refuseSecrets(action.path);
    if (!(await inProjects(action.path))) throw new Error("This is not in a code project. For a note use read_note, for other files read_document.");
    const text = await ideReadFile(action.path);
    return { message: `Read ${nameOf(action.path)}`, data: `${action.path}\n${numbered(text, action.from_line)}`, foreign: true };
  },

  git_diff: async (action) => {
    const project = await findProject(action.project);
    const { entries } = await gitStatus(project.path);
    const wanted = entries.filter((e) => (!action.file || toSlashes(action.file).endsWith(e.path)) && !isSecretFile(e.path));
    const parts: string[] = [];
    for (const entry of wanted.slice(0, 15)) {
      if (entry.staged) parts.push(await fileDiff(project.path, entry.path, true));
      if (entry.unstaged) parts.push(await fileDiff(project.path, entry.path, false));
    }
    const text = parts.filter(Boolean).join("\n\n");
    const more = wanted.length > 15 ? `\n\n… and ${wanted.length - 15} more files` : "";
    return { message: `Looked at the changes in ${project.name}`, data: text ? clipMiddle(text, MAX_DIFF_CHARS) + more : "Nothing changed." };
  },

  edit_file: async (action) => {
    const { before, after } = await planFileEdit(action.path, action.find, action.replace);
    const save = async (text: string) => {
      await ideWriteFile(action.path, text);
      useIdeStore.getState().reload(action.path, text);
    };
    if (before === null) await ideCreateFile(action.path, after);
    else await save(after);
    return {
      message: `${before === null ? "Created" : "Changed"} ${action.path.split(/[\\/]/).pop()}`,
      undo: async () => {
        if ((await ideReadFile(action.path)) !== after) throw new Error("The file was changed since.");
        if (before === null) await ideTrash(action.path);
        else await save(before);
      },
    };
  },

  run_command: async (action) => {
    const output = await intelRunCommand(action.command, action.cwd ?? null);
    const how = output.timed_out ? "stopped after the time limit" : output.exit_code === 0 ? "" : `ended with code ${output.exit_code ?? "?"}`;
    const text = [output.stdout, output.stderr].map((t) => t.trim()).filter(Boolean).join("\n--- stderr ---\n");
    const command = action.command.split("\n")[0].slice(0, 60);
    return {
      message: `Ran ${command}${how ? `, which ${how}` : ""}`,
      output,
      data: `In ${output.cwd}: exit code ${output.exit_code ?? "none"}${output.timed_out ? " (time limit)" : ""}\n${clipMiddle(text, MAX_COMMAND_CHARS) || "(no output)"}`,
      foreign: true,
    };
  },

  git_commit: async (action) => {
    const project = await findProject(action.project_path);
    const commit = await intelGitCommit(project.path, action.message);
    return { message: `Committed ${plural(commit.files.length, "file")} in ${project.name}`, data: `Committed ${commit.commit_id.slice(0, 7)} on ${commit.branch}: ${commit.files.join(", ")}` };
  },

  git_pull: async (action) => {
    const project = await findProject(action.project);
    return { message: `Got the newest commits of ${project.name}`, data: (await gitPull(project.path, false)) || "Up to date." };
  },

  git_push: async (action) => {
    const project = await findProject(action.project);
    return { message: `Uploaded the commits of ${project.name}`, data: (await gitPush(project.path)) || "Uploaded." };
  },
};
