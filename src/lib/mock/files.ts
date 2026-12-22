/**
 * Mock of `commands/files_commands.rs` on top of the in-memory vault. Link
 * rewriting follows the same rule as the backend (rewrite a link only when
 * its old text no longer reaches the same note), limited to notes.
 */
import type { FileChange, RestoredItem, TrashedItem, TrashEntry, VaultNote } from "../../types";
import { absPath, baseName, displayName, isSameOrInside, joinRel, nameProblem, parentRel, relPath } from "../files/paths";
import { findLinkedNote, findWikilinkNote } from "../markdown/links";
import { argString, registerReset, type MockHandlerMap } from "./runtime";
import { mockVault } from "./vaultStore";

interface MockTrash {
  entry: TrashEntry;
  /** Notes as `[path below the entry ("" for a note entry), content]`. */
  notes: [string, string][];
  folders: string[];
}

/** Folders that exist even without notes (vault-relative). */
const extraFolders = new Set<string>();
let trash: MockTrash[] = [];
let trashCounter = 0;
registerReset(() => {
  extraFolders.clear();
  trash = [];
  trashCounter = 0;
});

function root(): string {
  if (!mockVault.root) throw new Error("vault error: no vault path configured");
  return mockVault.root;
}

const notes = () => mockVault.list();
const rel = (path: string) => relPath(path, root());

function folders(): string[] {
  const out = new Set<string>();
  const add = (folder: string) => {
    for (let f = folder; f; f = parentRel(f)) out.add(f);
  };
  for (const note of notes()) add(parentRel(rel(note.path)));
  extraFolders.forEach(add);
  return [...out].sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase()));
}

/** Existing note or folder for an absolute or vault-relative path. */
function existing(input: string): { rel: string; isDir: boolean } {
  const r = input.startsWith("/") ? rel(input) : input;
  if (mockVault.hasFile(absPath(r, root())) && r) return { rel: r, isDir: false };
  if (folders().includes(r)) return { rel: r, isDir: true };
  throw new Error(`invalid input: not found: ${input}`);
}

/** Refuse a name already used (ignoring case) by another entry of `folder`. */
function refuseTaken(folder: string, name: string, except?: string): void {
  const taken = [...folders(), ...notes().map((n) => rel(n.path))].find(
    (p) => p !== except && p.toLowerCase() === joinRel(folder, name).toLowerCase()
  );
  if (taken) throw new Error(`invalid input: "${baseName(taken)}" already exists in this folder.`);
}

const CODE = /(^```[\s\S]*?^```|`[^`\n]*`)/m;

function rewrite(
  content: string,
  oldPath: string,
  newPath: string,
  before: VaultNote[],
  after: VaultNote[],
  moved: Map<string, string>
): { content: string; count: number } {
  let count = 0;
  const vault = root();
  const goalOf = (note: VaultNote) => moved.get(note.path) ?? note.path;
  const parts = content.split(new RegExp(CODE.source, "gm"));
  const next = parts.map((part, i) => {
    if (i % 2 === 1) return part;
    return part
      .replace(/\[\[([^[\]|#^\n]+?)(?=[\]|#^\\])/g, (match, target: string) => {
        const note = findWikilinkNote(target, vault, before);
        if (!note) return match;
        const goal = goalOf(note);
        if (findWikilinkNote(target, vault, after)?.path === goal) return match;
        const full = rel(goal).replace(/\.md$/i, "");
        const short = target.includes("/") ? full : baseName(full);
        count++;
        return `[[${findWikilinkNote(short, vault, after)?.path === goal ? short : full}`;
      })
      .replace(/\]\(([^)\s#]+\.md)/gi, (match, dest: string) => {
        if (/^[a-z][a-z0-9+.-]*:/i.test(dest)) return match;
        const path = decodeURIComponent(dest);
        const note = findLinkedNote(path, oldPath, vault, before);
        if (!note) return match;
        const goal = goalOf(note);
        if (findLinkedNote(path, newPath, vault, after)?.path === goal) return match;
        count++;
        return `](${encodeURI(rel(goal))}`;
      });
  });
  return { content: next.join(""), count };
}

function relocate(from: string, to: string, isDir: boolean): FileChange {
  const change: FileChange = {
    from: absPath(from, root()),
    to: absPath(to, root()),
    updated_notes: [],
    updated_links: 0,
    moved: [],
    skipped_notes: [],
  };
  if (from === to) return change;
  refuseTaken(parentRel(to), baseName(to), from);
  const before = notes();
  const moved = new Map<string, string>();
  for (const note of before) {
    const r = rel(note.path);
    if (r === from || (isDir && isSameOrInside(r, from))) {
      moved.set(note.path, absPath(to + r.slice(from.length), root()));
    }
  }
  const after = before.map((n) => {
    const path = moved.get(n.path) ?? n.path;
    return { ...n, path, name: displayName(path) };
  });
  const edits = before.map((n) => {
    const path = moved.get(n.path) ?? n.path;
    return { old: n.path, path, ...rewrite(mockVault.read(n.path), n.path, path, before, after, moved) };
  });

  // The old parent stays even when its last note leaves.
  if (parentRel(from)) extraFolders.add(parentRel(from));
  if (isDir) {
    for (const folder of folders().filter((f) => isSameOrInside(f, from))) {
      extraFolders.delete(folder);
      extraFolders.add(to + folder.slice(from.length));
    }
  }
  for (const edit of edits) {
    const content = edit.content;
    if (edit.old !== edit.path) {
      mockVault.delete(edit.old);
      mockVault.create(rel(edit.path), content);
      change.moved.push({ from: edit.old, to: edit.path });
    } else if (edit.count > 0) {
      mockVault.write(edit.path, content);
    }
    if (edit.count > 0) {
      change.updated_notes.push(edit.path);
      change.updated_links += edit.count;
    }
  }
  return change;
}

function checkName(name: string, kind: "note" | "folder"): void {
  const problem = nameProblem(name, kind);
  if (problem) throw new Error(`invalid input: ${problem}`);
}

export const filesHandlers: MockHandlerMap = {
  cmd_files_rename: (args) => {
    const item = existing(argString(args, "path"));
    const raw = argString(args, "newName");
    const name = item.isDir ? raw : raw.replace(/\.md$/i, "");
    checkName(name, item.isDir ? "folder" : "note");
    return relocate(item.rel, joinRel(parentRel(item.rel), item.isDir ? name : `${name}.md`), item.isDir);
  },
  cmd_files_move: (args) => {
    const item = existing(argString(args, "path"));
    const target = argString(args, "targetFolder").replace(/^\/+|\/+$/g, "");
    if (target && !folders().includes(target)) throw new Error(`invalid input: folder not found: ${target}`);
    if (item.isDir && isSameOrInside(target, item.rel)) throw new Error("invalid input: A folder cannot be moved into itself.");
    return relocate(item.rel, joinRel(target, baseName(item.rel)), item.isDir);
  },
  cmd_files_duplicate: (args) => {
    const item = existing(argString(args, "path"));
    if (item.isDir) throw new Error("invalid input: Only notes can be duplicated.");
    const stem = item.rel.replace(/\.md$/i, "");
    let copy = `${stem} copy.md`;
    for (let i = 2; mockVault.hasFile(absPath(copy, root())); i++) copy = `${stem} copy ${i}.md`;
    return mockVault.create(copy, mockVault.read(absPath(item.rel, root())));
  },
  cmd_files_create_folder: (args) => {
    const parts = argString(args, "relPath").split("/").filter(Boolean);
    if (parts.length === 0) throw new Error("invalid input: The name must not be empty.");
    parts.forEach((p) => checkName(p, "folder"));
    const path = parts.join("/");
    refuseTaken(parentRel(path), baseName(path));
    extraFolders.add(path);
    return path;
  },
  cmd_files_list_folders: () => {
    root();
    return folders();
  },
  cmd_files_trash: (args): TrashedItem => {
    const item = existing(argString(args, "path"));
    const gone = notes().filter((n) => {
      const r = rel(n.path);
      return r === item.rel || (item.isDir && isSameOrInside(r, item.rel));
    });
    const now = new Date();
    const stamp = now.toISOString().replace(/[-:]/g, "").replace("T", "-").slice(0, 15);
    const trashName = `${stamp}-${++trashCounter > 1 ? `${trashCounter}-` : ""}${baseName(item.rel)}`;
    const inside = item.isDir ? folders().filter((f) => isSameOrInside(f, item.rel)) : [];
    trash.unshift({
      entry: {
        trash_name: trashName,
        name: baseName(item.rel),
        original_path: item.rel,
        trashed_at: now.toISOString(),
        is_folder: item.isDir,
      },
      notes: gone.map((n) => [rel(n.path).slice(item.rel.length), mockVault.read(n.path)]),
      folders: inside.map((f) => f.slice(item.rel.length)),
    });
    if (parentRel(item.rel)) extraFolders.add(parentRel(item.rel));
    inside.forEach((f) => extraFolders.delete(f));
    gone.forEach((n) => mockVault.delete(n.path));
    return {
      from: absPath(item.rel, root()),
      trash_name: trashName,
      is_folder: item.isDir,
      notes: gone.map((n) => n.path),
    };
  },
  cmd_files_list_trash: () => trash.map((t) => ({ ...t.entry })),
  cmd_files_restore: (args): RestoredItem => {
    const name = argString(args, "trashName");
    const item = trash.find((t) => t.entry.trash_name === name);
    if (!item) throw new Error("invalid input: That item is no longer in the trash.");
    const { original_path: original, is_folder } = item.entry;
    refuseTaken(parentRel(original), baseName(original));
    if (parentRel(original)) extraFolders.add(parentRel(original));
    item.folders.forEach((f) => extraFolders.add(original + f));
    for (const [below, content] of item.notes) mockVault.create(original + below, content);
    trash = trash.filter((t) => t !== item);
    return { path: absPath(original, root()), is_folder };
  },
  cmd_files_empty_trash: () => {
    const count = trash.length;
    trash = [];
    return count;
  },
};
