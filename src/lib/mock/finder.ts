/** Mock handlers for `commands/file_manager_commands.rs`: a small home folder in memory. */
import type { FileEntry, FileFacts, FileKind, FileListing, FilePlace } from "../../types";
import { argBool, argString, argStringArray, basename, dirname, isWithin, normalizePath, registerReset, sleep, type MockHandlerMap } from "./runtime";

const HOME = "/Users/demo";
interface Node {
  kind: FileKind;
  size: number;
  modified: number;
  text?: string;
}
let tree = new Map<string, Node>();
let enabled = false;
let added: string[] = [];

const KINDS: [RegExp, FileKind][] = [
  [/\.(png|jpe?g|gif|webp|svg|heic)$/i, "image"],
  [/\.(mp4|mov|webm)$/i, "video"],
  [/\.(mp3|m4a|wav|flac)$/i, "audio"],
  [/\.pdf$/i, "pdf"],
  [/\.(zip|dmg|tar|gz)$/i, "archive"],
  [/\.(docx?|pages|key|pptx|xlsx)$/i, "document"],
  [/\.(md|txt|csv|json|py|rs|ts|tsx|tex|c|java)$/i, "text"],
];
const kindOf = (name: string): FileKind => KINDS.find(([r]) => r.test(name))?.[1] ?? "other";

function add(path: string, days: number, size = 24_000, text?: string): void {
  const full = `${HOME}/${path}`;
  const modified = Math.floor(Date.now() / 1000 - days * 86_400);
  for (let dir = dirname(full); isWithin(dir, HOME) && dir !== HOME; dir = dirname(dir)) {
    if (!tree.has(dir)) tree.set(dir, { kind: "folder", size: 0, modified });
  }
  tree.set(full, { kind: kindOf(full), size, modified, text });
}

function seed(): void {
  tree = new Map([[HOME, { kind: "folder", size: 0, modified: 0 }]]);
  enabled = false;
  added = [];
  const pictures = ["Müggelsee", "Tempelhofer Feld", "Desk setup", "Whiteboard", "Hike", "Aurora", "Library", "Coffee", "Night train", "Harbour", "Birthday", "Conference"];
  pictures.forEach((name, i) => add(`Pictures/${2026 - Math.floor(i / 8)}/${name}.jpg`, i * 6 + 1, 2_400_000 + i * 91_000));
  ["Screenshot 1", "Screenshot 2", "Screenshot 10"].forEach((name, i) => add(`Desktop/${name}.png`, i, 340_000));
  add("Desktop/Todo.txt", 0.2, 120, "Buy oat milk\nReturn library books\nCall Jonas\n");
  for (const [name, days] of [["Lecture 1", 60], ["Lecture 2", 53], ["Lecture 10", 9], ["Exercise 3", 2]] as const) add(`Documents/Uni/Algorithms/${name}.pdf`, days, 1_800_000);
  add("Documents/Uni/Algorithms/solution.py", 1, 640, "def merge_sort(items):\n    if len(items) < 2:\n        return items\n    mid = len(items) // 2\n    left, right = merge_sort(items[:mid]), merge_sort(items[mid:])\n    result = []\n    while left and right:\n        result.append((left if left[0] <= right[0] else right).pop(0))\n    return result + left + right\n");
  add("Documents/Uni/Thesis/main.tex", 3, 48_000, "\\documentclass{article}\n\\title{RAG for personal knowledge}\n\\begin{document}\n\\maketitle\n\\end{document}\n");
  add("Documents/Uni/Thesis/Figures/architecture.svg", 5, 18_000);
  add("Documents/Uni/Thesis/README.md", 4, 900, "# Thesis\n\nBuild with `latexmk -pdf main.tex`.\n\n- [x] Outline\n- [ ] Evaluation\n");
  add("Documents/Umzug/Mietvertrag.pdf", 20, 910_000);
  add("Documents/Umzug/Kosten.xlsx", 12, 22_000);
  add("Documents/CV.pdf", 40, 180_000);
  add("Downloads/dataset.zip", 2, 184_000_000);
  add("Downloads/paper-attention.pdf", 6, 2_200_000);
  add("Downloads/node-v24.dmg", 15, 96_000_000);
  for (const [name, days] of [["Night Drive", 30], ["Rain on Glass", 28], ["Slow Orbit", 21], ["Paper Lanterns", 12], ["First Light", 4]] as const) add(`Music/Focus/${name}.mp3`, days, 7_400_000);
  add("Movies/Demo recording.mp4", 8, 64_000_000);
}
seed();
registerReset(seed);

const PLACES: [string, string, string][] = [
  ["Home", "", "home"],
  ["Desktop", "/Desktop", "desktop"],
  ["Documents", "/Documents", "documents"],
  ["Downloads", "/Downloads", "downloads"],
  ["Pictures", "/Pictures", "pictures"],
  ["Music", "/Music", "music"],
  ["Movies", "/Movies", "movies"],
];
const places = (): FilePlace[] => [
  ...PLACES.map(([name, path, icon]) => ({ name, path: `${HOME}${path}`, icon })),
  ...added.map((path) => ({ name: basename(path), path, icon: "added" })),
];

const entry = (path: string): FileEntry => {
  const node = tree.get(path);
  if (!node) throw new Error(`“${basename(path)}” is not there any more.`);
  return { name: basename(path), path, kind: node.kind, size: node.size, modified: node.modified };
};
const guard = () => {
  if (!enabled) throw new Error("File access is switched off.");
};
const below = (path: string) => [...tree.keys()].filter((p) => p !== path && isWithin(p, path));
const item = (path: string): string => {
  guard();
  const p = normalizePath(path);
  entry(p);
  if (places().some((place) => place.path === p)) throw new Error(`“${basename(p)}” has to stay where it is.`);
  return p;
};
const validName = (name: string) => {
  const trimmed = name.trim();
  if (!trimmed || /[/\\:]/.test(trimmed)) throw new Error("A name cannot be empty or contain / \\ or :");
  return trimmed;
};
function transfer(from: string, to: string, keep: boolean): void {
  for (const path of [from, ...below(from)]) {
    const node = tree.get(path);
    if (!node) continue;
    tree.set(`${to}${path.slice(from.length)}`, { ...node });
    if (!keep) tree.delete(path);
  }
}
function freeName(folder: string, name: string): string {
  if (!tree.has(`${folder}/${name}`)) return `${folder}/${name}`;
  const dot = name.lastIndexOf(".");
  const [stem, ext] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ""];
  let n = 2;
  while (tree.has(`${folder}/${stem} ${n}${ext}`)) n++;
  return `${folder}/${stem} ${n}${ext}`;
}

/** A small landscape, different for every name, in place of a photo. */
function picture(name: string): string {
  let h = 0;
  for (const c of name) h = (h * 31 + c.charCodeAt(0)) % 360;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 440"><defs><linearGradient id="s" x2="0" y2="1"><stop stop-color="hsl(${h} 70% 38%)"/><stop offset=".6" stop-color="hsl(${(h + 40) % 360} 75% 66%)"/><stop offset="1" stop-color="hsl(${(h + 70) % 360} 85% 82%)"/></linearGradient></defs><rect width="640" height="440" fill="url(#s)"/><circle cx="${120 + (h % 400)}" cy="${120 + (h % 90)}" r="38" fill="#fff" opacity=".85"/><path d="M0 330 Q160 ${220 + (h % 60)} 320 320 T640 290 V440 H0Z" fill="hsl(${(h + 190) % 360} 35% 32%)"/><path d="M0 390 Q200 ${300 + (h % 50)} 420 380 T640 360 V440 H0Z" fill="hsl(${(h + 200) % 360} 40% 20%)"/></svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

/** Two seconds of a quiet chord, so the player has something to play. */
function tone(name: string): string {
  const rate = 8000;
  const length = rate * 12;
  const bytes = new Uint8Array(44 + length);
  const view = new DataView(bytes.buffer);
  const text = (at: number, s: string) => [...s].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)));
  text(0, "RIFF");
  view.setUint32(4, 36 + length, true);
  text(8, "WAVEfmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, rate, true);
  view.setUint32(28, rate, true);
  view.setUint16(32, 1, true);
  view.setUint16(34, 8, true);
  text(36, "data");
  view.setUint32(40, length, true);
  const base = 180 + (name.length % 7) * 22;
  for (let i = 0; i < length; i++) {
    const t = i / rate;
    const chord = [1, 1.25, 1.5].reduce((sum, r) => sum + Math.sin(2 * Math.PI * base * r * t), 0) / 3;
    bytes[44 + i] = 128 + Math.round(chord * 22 * Math.min(1, t, 12 - t));
  }
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return `data:audio/wav;base64,${btoa(binary)}`;
}

export const finderHandlers: MockHandlerMap = {
  cmd_fm_enabled: () => enabled,
  cmd_fm_enable: async () => {
    await sleep(150);
    enabled = true;
    return true;
  },
  cmd_fm_disable: () => void (enabled = false),
  cmd_fm_places: () => places(),
  cmd_fm_add_place: (args) => {
    const path = normalizePath(argString(args, "path"));
    if (!added.includes(path)) added.push(path);
    if (!tree.has(path)) tree.set(path, { kind: "folder", size: 0, modified: Math.floor(Date.now() / 1000) });
    return places();
  },
  cmd_fm_remove_place: (args) => {
    added = added.filter((p) => p !== argString(args, "path"));
    return places();
  },
  cmd_fm_list: (args): FileListing => {
    guard();
    const path = normalizePath(argString(args, "path"));
    if (entry(path).kind !== "folder") throw new Error(`“${basename(path)}” is no folder.`);
    const start = places().filter((p) => p.path === path || isWithin(path, p.path)).sort((a, b) => b.path.length - a.path.length)[0];
    const trail = start ? [start] : [];
    let step = start?.path ?? path;
    for (const name of path.slice(step.length).split("/").filter(Boolean)) {
      step = `${step}/${name}`;
      trail.push({ name, path: step, icon: "folder" });
    }
    const hidden = argBool(args, "hidden");
    const entries = below(path)
      .filter((p) => dirname(p) === path && (hidden || !basename(p).startsWith(".")))
      .map(entry)
      .sort((a, b) => Number(b.kind === "folder") - Number(a.kind === "folder") || a.name.localeCompare(b.name, "en", { numeric: true }));
    return { path, trail, entries, truncated: false };
  },
  cmd_fm_find: (args) => {
    guard();
    const words = argString(args, "query").toLowerCase().split(/\s+/).filter(Boolean);
    if (words.length === 0) return [];
    return below(normalizePath(argString(args, "path")))
      .filter((p) => words.every((w) => basename(p).toLowerCase().includes(w)))
      .map(entry)
      .sort((a, b) => b.modified - a.modified);
  },
  cmd_fm_collect: (args) => {
    guard();
    const kind = argString(args, "kind");
    return [...tree.keys()].map(entry).filter((e) => e.kind === kind).sort((a, b) => b.modified - a.modified);
  },
  cmd_fm_facts: (args): FileFacts => {
    guard();
    const all = argStringArray(args, "paths").flatMap((p) => [p, ...below(p)]).map(entry);
    const files = all.filter((e) => e.kind !== "folder");
    return { files: files.length, folders: all.length - files.length, bytes: files.reduce((n, f) => n + f.size, 0), partial: false };
  },
  cmd_fm_create_folder: (args) => {
    guard();
    const path = `${normalizePath(argString(args, "parent"))}/${validName(argString(args, "name"))}`;
    if (tree.has(path)) throw new Error(`“${basename(path)}” is already there.`);
    tree.set(path, { kind: "folder", size: 0, modified: Math.floor(Date.now() / 1000) });
    return path;
  },
  cmd_fm_create_file: (args) => {
    guard();
    const path = `${normalizePath(argString(args, "parent"))}/${validName(argString(args, "name"))}`;
    if (tree.has(path)) throw new Error(`“${basename(path)}” is already there.`);
    tree.set(path, { kind: kindOf(path), size: 0, modified: Math.floor(Date.now() / 1000), text: "" });
    return path;
  },
  cmd_fm_compress: (args) => {
    const paths = argStringArray(args, "paths").map(item);
    const name = paths.length === 1 ? `${basename(paths[0])}.zip` : "Archive.zip";
    const to = freeName(dirname(paths[0]), name);
    const size = paths.flatMap((p) => [p, ...below(p)]).reduce((n, p) => n + (tree.get(p)?.size ?? 0), 0);
    tree.set(to, { kind: "archive", size, modified: Math.floor(Date.now() / 1000) });
    return to;
  },
  cmd_fm_rename: (args) => {
    const from = item(argString(args, "path"));
    const to = `${dirname(from)}/${validName(argString(args, "name"))}`;
    if (to === from) return from;
    if (tree.has(to)) throw new Error(`“${basename(to)}” is already there.`);
    transfer(from, to, false);
    const node = tree.get(to);
    if (node && node.kind !== "folder") node.kind = kindOf(to);
    return to;
  },
  cmd_fm_move: (args) => {
    const folder = normalizePath(argString(args, "folder"));
    const paths = argStringArray(args, "paths").map(item).filter((p) => dirname(p) !== folder);
    for (const p of paths) {
      if (p === folder || isWithin(folder, p)) throw new Error(`“${basename(p)}” cannot be moved into itself.`);
      if (tree.has(`${folder}/${basename(p)}`)) throw new Error(`There is already “${basename(p)}” in that folder.`);
    }
    return paths.map((p) => {
      transfer(p, `${folder}/${basename(p)}`, false);
      return `${folder}/${basename(p)}`;
    });
  },
  cmd_fm_copy: (args) => {
    const folder = normalizePath(argString(args, "folder"));
    return argStringArray(args, "paths").map((path) => {
      const from = item(path);
      if (from === folder || isWithin(folder, from)) throw new Error(`“${basename(from)}” cannot be copied into itself.`);
      const to = freeName(folder, basename(from));
      transfer(from, to, true);
      return to;
    });
  },
  cmd_fm_trash: (args) => {
    for (const path of argStringArray(args, "paths").map(item)) for (const p of [path, ...below(path)]) tree.delete(p);
  },
  cmd_fm_read_text: (args) => {
    guard();
    return tree.get(normalizePath(argString(args, "path")))?.text ?? "";
  },
  cmd_fm_write_text: (args) => {
    guard();
    const node = tree.get(normalizePath(argString(args, "path")));
    if (!node) throw new Error("This is not there any more.");
    if ((node.text ?? "") !== argString(args, "before")) throw new Error("Another program changed this file. Close the preview and look again.");
    node.text = argString(args, "text");
  },
  cmd_fm_allow_media: (args) => {
    guard();
    const { name, kind } = entry(normalizePath(argString(args, "path")));
    if (kind === "audio") return tone(name);
    if (kind === "pdf") return `data:text/html,${encodeURIComponent(`<body style="font:16px Georgia;margin:12%;background:#fff;color:#222"><h1>${name.replace(".pdf", "")}</h1><p>This demo has no real PDF files.</p>`)}`;
    return picture(name);
  },
  cmd_fm_open: (args) => {
    guard();
    console.info(`[mock] open ${argString(args, "path")}`);
  },
  cmd_fm_reveal: (args) => {
    guard();
    console.info(`[mock] reveal ${argString(args, "path")}`);
  },
};
