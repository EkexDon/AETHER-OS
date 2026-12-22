/**
 * Orchestration of the file operations: flush and reload the open note, call
 * the backend, then make the vault list, tabs, selection, pins and tree
 * follow the new paths, and report the result as a toast. No DOM access
 * apart from the toast, so it is testable.
 */
import { toast } from "../../ui";
import type { FileChange, RestoredItem } from "../../types";
import { createNote, getVaultNotes } from "../ipc";
import {
  filesCreateFolder,
  filesDuplicate,
  filesEmptyTrash,
  filesMove,
  filesRename,
  filesRestore,
  filesTrash,
} from "../ipc/files";
import { waitForCleanNote } from "../intel/noteEdits";
import { findPin, usePinsStore } from "../pinsStore";
import { useAetherStore } from "../store";
import { useFilesStore } from "./store";
import { absPath, displayName, isSameOrInside, joinRel, parentRel, relPath } from "./paths";

/** Old path → new path; `null` when the file is gone. */
type Remap = (path: string) => string | null;

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** Show a failed operation; use for fire-and-forget calls from the UI. */
export function reportError(title: string) {
  return (error: unknown) => {
    toast.error(title, { description: messageOf(error) });
  };
}

let queue: Promise<unknown> = Promise.resolve();
/** Operations run one after the other: each depends on the paths the last one left. */
function serial<T>(task: () => Promise<T>): Promise<T> {
  const run = queue.then(task, task);
  queue = run.catch(() => undefined);
  return run;
}

/** Let React commit and run the editor's effects. */
const settle = () =>
  new Promise<void>((resolve) => {
    const later = () => setTimeout(resolve, 0);
    if (typeof requestAnimationFrame === "function") requestAnimationFrame(later);
    else later();
  });

async function refresh(): Promise<void> {
  const notes = await getVaultNotes();
  useAetherStore.getState().setVaultNotes(notes);
  await useFilesStore.getState().refreshFolders();
}

/** Let tabs, selection, chat context and pins follow moved notes (`null` = gone). */
export function applyRemap(remap: Remap): void {
  const { openNoteTabs, contextNotes, selectedNotePath } = useAetherStore.getState();
  const follow = (paths: Iterable<string>) => [...paths].map(remap).filter((p): p is string => p !== null);
  const tabs = follow(openNoteTabs);
  useAetherStore.setState({
    openNoteTabs: tabs,
    contextNotes: new Set(follow(contextNotes)),
    selectedNotePath: selectedNotePath && remap(selectedNotePath),
  });

  const pins = usePinsStore.getState();
  let changed = false;
  const groups = pins.groups.map((group) => ({
    ...group,
    items: group.items.map((pin) => {
      if (pin.kind !== "note") return pin;
      const ref = remap(pin.ref);
      if (ref === null || ref === pin.ref) return pin;
      changed = true;
      const label = pin.label === displayName(pin.ref) ? displayName(ref) : pin.label;
      return { ...pin, ref, label };
    }),
  }));
  if (changed) pins.replaceAll(groups);
}

/**
 * Run `op` with the open note taken out of the editor when `affects` it:
 * unsaved edits are written first, no autosave can recreate the old file,
 * and the note is read again afterwards (its links may have changed).
 */
async function withReleasedNote(affects: (path: string) => boolean, op: () => Promise<Remap>): Promise<void> {
  const open = useAetherStore.getState().selectedNotePath;
  const release = open !== null && affects(open);
  if (release) {
    await waitForCleanNote(open);
    useAetherStore.getState().selectNote(null);
    await settle();
  }
  let remap: Remap = (path) => path;
  try {
    remap = await op();
  } finally {
    applyRemap(remap);
    // Reload, unless the user opened something else in the meantime.
    const state = useAetherStore.getState();
    if (release && state.selectedNotePath === null) {
      const next = remap(open) ?? state.openNoteTabs[state.openNoteTabs.length - 1];
      if (next) state.selectNote(next);
    }
  }
  await refresh();
}

/** `Renamed — 4 links in 3 notes updated`. */
export function changeSummary(verb: string, change: Pick<FileChange, "updated_links" | "updated_notes">): string {
  const { updated_links: links, updated_notes: notes } = change;
  if (links === 0) return verb;
  const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
  return `${verb} — ${plural(links, "link")} in ${plural(notes.length, "note")} updated`;
}

async function relocate(path: string, run: () => Promise<FileChange>): Promise<FileChange> {
  let change: FileChange | null = null;
  const vaultRoot = useAetherStore.getState().vaultPath;
  await withReleasedNote(
    () => true,
    async () => {
      const done = await run();
      change = done;
      const moved = new Map(done.moved.map((m) => [m.from, m.to]));
      const oldKey = `/${relPath(path, vaultRoot)}`;
      const newKey = `/${relPath(done.to, vaultRoot)}`;
      useFilesStore
        .getState()
        .setExpanded((prev) => new Set([...prev].map((k) => (isSameOrInside(k, oldKey) ? newKey + k.slice(oldKey.length) : k))));
      return (p) => moved.get(p) ?? p;
    }
  );
  return change as unknown as FileChange;
}

function warnSkipped(change: FileChange): void {
  if (change.skipped_notes.length === 0) return;
  toast.error("Some links could not be checked", {
    description: `Left unchanged: ${change.skipped_notes.map(displayName).join(", ")}`,
  });
}

/** Rename a note (name without `.md`) or folder. */
export function renameItem(path: string, newName: string): Promise<FileChange> {
  return serial(async () => {
    const change = await relocate(path, () => filesRename(path, newName));
    if (change.from !== change.to) toast.success(changeSummary("Renamed", change));
    warnSkipped(change);
    return change;
  });
}

/** Move a note or folder into `targetFolder` (vault-relative, `""` = root), with Undo. */
export function moveItem(path: string, targetFolder: string, undoable = true): Promise<FileChange> {
  return serial(async () => {
    const source = parentRel(relPath(path, useAetherStore.getState().vaultPath));
    const change = await relocate(path, () => filesMove(path, targetFolder));
    if (change.from === change.to) return change;
    const undo = { label: "Undo", onClick: () => void moveItem(change.to, source, false).catch(reportError("Could not undo")) };
    toast.success(changeSummary("Moved", change), undoable ? { duration: 8_000, action: undo } : {});
    warnSkipped(change);
    return change;
  });
}

/** Move a note or folder to the vault trash, with Undo. */
export function trashItem(path: string): Promise<void> {
  return serial(async () => {
    let name = "";
    await withReleasedNote(
      (open) => isSameOrInside(open, path),
      async () => {
        const trashed = await filesTrash(path);
        name = trashed.trash_name;
        const gone = new Set(trashed.notes);
        return (p) => (gone.has(p) ? null : p);
      }
    );
    toast.success(`Moved "${displayName(path)}" to the trash`, {
      duration: 8_000,
      action: { label: "Undo", onClick: () => void restoreItem(name).catch(reportError("Could not restore")) },
    });
  });
}

/** Restore a trash entry to where it came from. */
export function restoreItem(trashName: string): Promise<RestoredItem> {
  return serial(async () => {
    const restored = await filesRestore(trashName);
    await refresh();
    toast.success(`Restored "${displayName(restored.path)}"`);
    return restored;
  });
}

/** Permanently delete the trash. */
export function emptyTrash(): Promise<void> {
  return serial(async () => {
    const count = await filesEmptyTrash();
    toast.success(`Trash emptied — ${count} item${count === 1 ? "" : "s"} deleted`);
  });
}

/** Open a note in the editor. */
export function openNote(path: string): void {
  const { selectNote, setView } = useAetherStore.getState();
  selectNote(path);
  setView("editor");
}

/** Copy a note next to itself and open the copy. */
export function duplicateItem(path: string): Promise<string> {
  return serial(async () => {
    if (useAetherStore.getState().selectedNotePath === path) await waitForCleanNote(path);
    const copy = await filesDuplicate(path);
    await refresh();
    openNote(copy);
    toast.success(`Duplicated as "${displayName(copy)}"`);
    return copy;
  });
}

function expandFolder(rel: string): void {
  if (!rel) return;
  const parts = rel.split("/");
  useFilesStore.getState().setExpanded((prev) => new Set([...prev, ...parts.map((_, i) => `/${parts.slice(0, i + 1).join("/")}`)]));
}

/** Create a folder inside `parent` (vault-relative). */
export function createFolder(parent: string, name: string): Promise<string> {
  return serial(async () => {
    const rel = await filesCreateFolder(joinRel(parent, name));
    await useFilesStore.getState().refreshFolders();
    expandFolder(parentRel(rel));
    toast.success(`Folder "${name}" created`);
    return rel;
  });
}

/** Create an empty "Untitled" note in `folder`, open it and start renaming it. */
export function createNoteIn(folder: string): Promise<string> {
  return serial(async () => {
    const path = await createNote(joinRel(folder, "Untitled"), "");
    await refresh();
    expandFolder(folder);
    openNote(path);
    useFilesStore.getState().setRenaming(path);
    return path;
  });
}

/** `[[Name]]`, or `[[folder/Name]]` when another note has the same name. */
export function wikilinkFor(path: string): string {
  const { vaultNotes, vaultPath } = useAetherStore.getState();
  const name = displayName(path);
  const shared = vaultNotes.filter((n) => n.name.toLowerCase() === name.toLowerCase()).length > 1;
  return `[[${shared ? relPath(path, vaultPath).replace(/\.md$/i, "") : name}]]`;
}

/** Copy the wikilink of a note to the clipboard. */
export async function copyWikilink(path: string): Promise<void> {
  const link = wikilinkFor(path);
  await navigator.clipboard.writeText(link);
  toast.success(`Copied ${link}`);
}

/** Pin or unpin a note. */
export function togglePin(path: string): void {
  const pins = usePinsStore.getState();
  if (findPin(pins.groups, "note", path)) pins.removePinByRef("note", path);
  else pins.addPin({ kind: "note", ref: path, label: displayName(path) });
}

/** Absolute path of a tree folder key (`/Projects`). */
export function folderPath(treeKey: string): string {
  return absPath(treeKey.replace(/^\/+/, ""), useAetherStore.getState().vaultPath ?? "");
}
