import type { FileEntry } from "../../../types";
import type { ViewMode } from "../../../views/modes";
import {
  agentOpenUrl,
  controlState,
  createFolder,
  filePlaces,
  filesEnabled,
  findFiles,
  getClip,
  getSystemMetrics,
  launchApp,
  listClips,
  listFiles,
  moveFiles,
  readTextFile,
  searchApps,
  setAwake,
  setVolume,
} from "../../ipc";
import { fileSize as formatBytes } from "../../finder/format";
import { toSlashes } from "../../paths";
import { useAetherStore } from "../../store";
import { useShellStore } from "../../../shell/shellStore";
import { dayOf } from "../eventTimes";
import { nameOf, notePath, numbered, openNote, plural, short, type Runners } from "./common";
import { refuseSecrets } from "./projects";

const MAX_FILES = 30;
const MAX_CLIP_CHARS = 8_000;

const PLACES: Record<string, ViewMode> = {
  today: "dashboard",
  planner: "planner",
  focus: "focus",
  notes: "editor",
  flashcards: "study",
  calendar: "calendar",
  tasks: "tasks",
  projects: "projects",
  editor: "ide",
  terminal: "terminal",
  files: "files",
  web: "browser",
  system: "tools",
};

async function needFiles(): Promise<void> {
  if (!(await filesEnabled())) throw new Error("Access to the files of the computer is switched off. The user can switch it on in Files.");
}

/** A folder by its name in the sidebar (Downloads …) or by its path. */
async function findFolder(target: string): Promise<string> {
  const places = await filePlaces();
  const wanted = toSlashes(target.trim()).replace(/\/+$/, "");
  const place = places.find((p) => p.name.toLowerCase() === wanted.toLowerCase());
  if (place) return place.path;
  if (/^(\/|[A-Za-z]:\/)/.test(wanted)) return wanted;
  const [first, ...rest] = wanted.split("/");
  const start = places.find((p) => p.name.toLowerCase() === first.toLowerCase());
  if (start && rest.length > 0) return `${toSlashes(start.path)}/${rest.join("/")}`;
  throw new Error(`There is no folder "${target}". Folders: ${places.map((p) => p.name).join(", ")}.`);
}

export const computerTools: Runners<
  "find_files" | "read_document" | "move_files" | "computer_status" | "computer_set" | "open_app" | "open_url" | "read_clipboard" | "show"
> = {
  find_files: async (action) => {
    await needFiles();
    const query = action.query?.trim() ?? "";
    const folder = action.folder ? await findFolder(action.folder) : null;
    let found: FileEntry[];
    if (!query) {
      if (!folder) throw new Error("Give a part of the name, or a folder to look into.");
      found = (await listFiles(folder, false)).entries;
    } else {
      const roots = folder ? [folder] : (await filePlaces()).map((p) => p.path);
      const lists = await Promise.all(roots.map((root) => findFiles(root, query).catch(() => [] as FileEntry[])));
      found = [...new Map(lists.flat().map((f) => [f.path, f])).values()];
    }
    const since = action.days ? Date.now() / 1000 - action.days * 86_400 : 0;
    const files = found.filter((f) => f.modified >= since).sort((a, b) => b.modified - a.modified);
    const rows = files
      .slice(0, MAX_FILES)
      .map((f) => `- ${f.path}${f.kind === "folder" ? "/" : `, ${formatBytes(f.size)}`}, ${dayOf(new Date(f.modified * 1000))}`);
    if (files.length > MAX_FILES) rows.push(`… and ${files.length - MAX_FILES} more`);
    return {
      message: query ? `Found ${plural(files.length, "file")} for “${query}”` : `Looked into ${nameOf(folder!)}`,
      data: rows.join("\n") || "Nothing found.",
    };
  },

  read_document: async (action) => {
    await needFiles();
    refuseSecrets(action.path);
    const text = await readTextFile(action.path);
    if (text === null) throw new Error("This is not a text file, or it is too large.");
    return { message: `Read ${nameOf(action.path)}`, data: `${action.path}\n${numbered(text, action.from_line)}`, foreign: true };
  },

  move_files: async (action) => {
    await needFiles();
    const into = toSlashes(action.into.trim()).replace(/\/+$/, "");
    let folder = await findFolder(into).catch(() => null);
    const parent = into.slice(0, into.lastIndexOf("/"));
    const exists = folder && (await listFiles(folder, false).then(() => true, () => false));
    if (!exists) {
      if (!parent) throw new Error(`There is no folder "${action.into}". Give the whole path of the new folder.`);
      folder = await createFolder(await findFolder(parent), into.slice(parent.length + 1));
    }
    const target = folder!;
    const moved = await moveFiles(action.paths, target);
    return {
      message: `Moved ${plural(moved.length, "file")} to ${nameOf(target)}`,
      data: `Moved:\n${moved.map((p) => `- ${p}`).join("\n")}`,
      open: () => useAetherStore.getState().setView("files"),
      undo: async () => {
        const back = new Map<string, string[]>();
        action.paths.forEach((from, i) => {
          const home = from.slice(0, Math.max(from.lastIndexOf("/"), from.lastIndexOf("\\")));
          back.set(home, [...(back.get(home) ?? []), moved[i]]);
        });
        for (const [home, paths] of back) await moveFiles(paths, home);
      },
    };
  },

  computer_status: async () => {
    const [m, controls] = await Promise.all([getSystemMetrics(), controlState().catch(() => null)]);
    const top = (by: "cpu_usage" | "memory") => [...m.processes].sort((a, b) => b[by] - a[by]).slice(0, 5);
    const cores = Math.max(1, m.cpus.length);
    return {
      message: "Looked at the computer",
      data: [
        `Processor: ${Math.round(m.overall_cpu)} % busy`,
        `Memory: ${formatBytes(m.memory.used)} of ${formatBytes(m.memory.total)} used`,
        ...m.disks.slice(0, 3).map((d) => `Disk ${d.name || d.mount_point}: ${formatBytes(d.available)} of ${formatBytes(d.total)} free`),
        m.battery ? `Battery: ${Math.round(m.battery.percent)} %${m.battery.charging ? ", charging" : ""}` : "",
        `Running for ${Math.floor(m.uptime / 3600)} hours`,
        controls?.volume ? `Volume: ${controls.volume.muted ? "muted" : `${controls.volume.level} %`}` : "",
        `Most processor: ${top("cpu_usage").map((p) => `${p.name} ${Math.round(p.cpu_usage / cores)} %`).join(", ")}`,
        `Most memory: ${top("memory").map((p) => `${p.name} ${formatBytes(p.memory)}`).join(", ")}`,
      ]
        .filter(Boolean)
        .join("\n"),
    };
  },

  computer_set: async (action) => {
    const before = await controlState();
    const did: string[] = [];
    if (action.volume !== undefined) {
      if (!before.volume) throw new Error("The volume cannot be changed on this computer.");
      const level = Math.min(100, Math.max(0, action.volume));
      await setVolume(level, false);
      did.push(`set the volume to ${level} %`);
    }
    if (action.awake !== undefined) {
      if (before.awake === null) throw new Error("This computer cannot be kept awake from here.");
      await setAwake(action.awake);
      did.push(action.awake ? "keep the computer awake" : "let the computer sleep again");
    }
    if (did.length === 0) throw new Error("There is nothing to set: give volume or awake.");
    const text = did.join(" and ");
    return {
      message: text[0].toUpperCase() + text.slice(1),
      undo: async () => {
        if (action.volume !== undefined && before.volume) await setVolume(before.volume.level, before.volume.muted);
        if (action.awake !== undefined && before.awake !== null) await setAwake(before.awake);
      },
    };
  },

  open_app: async (action) => {
    const apps = await searchApps();
    const wanted = action.name.trim().toLowerCase();
    const app =
      apps.find((a) => a.name.toLowerCase() === wanted) ??
      apps.filter((a) => a.name.toLowerCase().includes(wanted)).sort((a, b) => a.name.length - b.name.length)[0];
    if (!app) throw new Error(`There is no program called "${action.name}" on this computer.`);
    await launchApp(app.path);
    return { message: `Started ${app.name}` };
  },

  open_url: async ({ url }) => {
    await agentOpenUrl(url);
    return { message: `Opened ${short(url.replace(/^https?:\/\/(www\.)?/, "").replace(/\/$/, ""), 60)}` };
  },

  read_clipboard: async (action) => {
    const clips = await listClips({ query: action.query ?? null, limit: action.query ? 5 : 1 });
    const texts = await Promise.all(clips.map((c) => getClip(c.id)));
    const rows = texts.map((c) => `[${dayOf(new Date(c.last_copied_at))}] ${c.kind === "image" ? "(a picture)" : c.content.slice(0, MAX_CLIP_CHARS)}`);
    return { message: "Looked at the clipboard", data: rows.join("\n\n") || "The clipboard history has nothing like that.", foreign: true };
  },

  show: async (action) => {
    if (action.note) {
      const path = await notePath(action.note);
      openNote(path);
      return { message: `Opened “${nameOf(path)}”` };
    }
    const place = action.place ?? "today";
    if (place === "settings") useShellStore.getState().openSettings();
    else useAetherStore.getState().setView(PLACES[place]);
    return { message: `Opened ${place[0].toUpperCase()}${place.slice(1)}` };
  },
};
