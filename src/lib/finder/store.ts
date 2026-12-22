/** The file manager: where you are, what is selected, and what can be done with it. */
import { create } from "zustand";
import type { FileEntry, FileListing, FilePlace } from "../../types";
import { toast } from "../../ui/Toast";
import { useIdeStore } from "../ideStore";
import {
  compressFiles,
  copyFiles,
  createFile,
  createFolder,
  enableFiles,
  filePlaces,
  filesEnabled,
  findFiles,
  listFiles,
  moveFiles,
  openFile,
  renameFile,
  trashFiles,
} from "../ipc";
import { useAetherStore } from "../store";
import { PREVIEWABLE } from "./format";

export type FileSort = "name" | "modified" | "size" | "kind";
const LAYOUT_KEY = "aether-files-layout";
const SORT_KEY = "aether-files-sort";

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
const things = (n: number) => `${n} item${n === 1 ? "" : "s"}`;
const parentOf = (path: string) => path.replace(/[\\/][^\\/]+$/, "");

interface FinderState {
  /** `null` until known. */
  enabled: boolean | null;
  places: FilePlace[];
  listing: FileListing | null;
  loading: boolean;
  error: string | null;
  /** Folders visited, and where in that row we are. */
  trail: string[];
  at: number;
  selection: string[];
  /** Where a shift-click starts from; also the focused item. */
  cursor: string | null;
  layout: "grid" | "list";
  sort: FileSort;
  hidden: boolean;
  query: string;
  found: FileEntry[] | null;
  /** Copied or cut items. */
  clipboard: { paths: string[]; cut: boolean } | null;
  renaming: string | null;

  /** Read the permission and, when given, open the start folder. */
  init: () => Promise<void>;
  allow: () => Promise<void>;
  open: (path: string) => Promise<void>;
  back: () => void;
  forward: () => void;
  up: () => void;
  refresh: () => Promise<void>;
  setLayout: (layout: FinderState["layout"]) => void;
  setSort: (sort: FileSort) => void;
  toggleHidden: () => void;
  search: (query: string) => Promise<void>;
  select: (paths: string[], cursor?: string | null) => void;
  setRenaming: (path: string | null) => void;
  newFolder: () => Promise<void>;
  /** An empty text file, ready to be named. */
  newFile: () => Promise<void>;
  /** ZIP the selection next to itself. */
  compress: () => Promise<void>;
  rename: (path: string, name: string) => Promise<void>;
  copy: (cut: boolean) => void;
  paste: () => Promise<void>;
  duplicate: () => Promise<void>;
  /** Move or copy items into a folder (drag and drop). */
  drop: (paths: string[], folder: string, copy: boolean) => Promise<void>;
  trash: (paths?: string[]) => Promise<void>;
}

const loadLayout = (): FinderState["layout"] => {
  try {
    return window.localStorage.getItem(LAYOUT_KEY) === "list" ? "list" : "grid";
  } catch {
    return "grid";
  }
};

const loadSort = (): FileSort => {
  try {
    const raw = window.localStorage.getItem(SORT_KEY);
    return raw === "modified" || raw === "size" || raw === "kind" ? raw : "name";
  } catch {
    return "name";
  }
};

let searchRun = 0;

export const useFinderStore = create<FinderState>((set, get) => {
  const show = async (path: string): Promise<boolean> => {
    set({ loading: true });
    try {
      const listing = await listFiles(path, get().hidden);
      const known = new Set(listing.entries.map((e) => e.path));
      set((s) => ({
        listing,
        error: null,
        query: "",
        found: null,
        selection: s.selection.filter((p) => known.has(p)),
        cursor: s.cursor && known.has(s.cursor) ? s.cursor : null,
      }));
      return true;
    } catch (e) {
      set({ error: message(e) });
      return false;
    } finally {
      set({ loading: false });
    }
  };
  /** Do something on disk, then show the folder as it is now. */
  const change = async (what: string, work: () => Promise<string[] | void>) => {
    try {
      const paths = await work();
      await get().refresh();
      if (paths) set({ selection: paths, cursor: paths[paths.length - 1] ?? null });
      return true;
    } catch (e) {
      toast.error(what, { description: message(e) });
      return false;
    }
  };
  /** Report a finished move with a way back. */
  const moved = (from: string[], to: string[], folder: string) => {
    if (to.length === 0) return;
    const home = parentOf(from[0]);
    toast.success(`Moved ${things(to.length)}`, {
      description: folder.split(/[\\/]/).pop(),
      // Back in one step only when all came from one folder.
      action: from.every((p) => parentOf(p) === home)
        ? { label: "Undo", onClick: () => void change("Could not move it back", () => moveFiles(to, home)) }
        : undefined,
    });
  };

  /** Make something new in this folder and start naming it. */
  const create = async (base: string, ending: string, what: string, make: (parent: string, name: string) => Promise<string>) => {
    const { listing, found } = get();
    if (!listing) return;
    // Search results would not show the new item.
    if (found) set({ query: "", found: null });
    const taken = new Set(listing.entries.map((e) => e.name.toLowerCase()));
    let name = `${base}${ending}`;
    for (let n = 2; taken.has(name.toLowerCase()); n++) name = `${base} ${n}${ending}`;
    let path = "";
    if (await change(what, async () => [(path = await make(listing.path, name))])) set({ renaming: path });
  };

  return {
    enabled: null,
    places: [],
    listing: null,
    loading: false,
    error: null,
    trail: [],
    at: -1,
    selection: [],
    cursor: null,
    layout: loadLayout(),
    sort: loadSort(),
    hidden: false,
    query: "",
    found: null,
    clipboard: null,
    renaming: null,

    init: async () => {
      try {
        const enabled = await filesEnabled();
        set({ enabled });
        if (!enabled) return;
        const places = await filePlaces();
        set({ places });
        const { listing } = get();
        if (listing) await get().refresh();
        else if (places[0]) await get().open((places.find((p) => p.icon === "documents") ?? places[0]).path);
      } catch (e) {
        set({ error: message(e) });
      }
    },
    allow: async () => {
      try {
        if (await enableFiles()) await get().init();
      } catch (e) {
        toast.error("Could not ask for access", { description: message(e) });
      }
    },
    open: async (path) => {
      if (get().listing?.path === path && !get().found) return;
      if (!(await show(path))) return;
      set((s) => {
        const trail = [...s.trail.slice(0, s.at + 1), path];
        return { trail, at: trail.length - 1, selection: [], cursor: null };
      });
    },
    back: () => {
      const { trail, at } = get();
      if (at > 0) void show(trail[at - 1]).then((ok) => ok && set({ at: at - 1 }));
    },
    forward: () => {
      const { trail, at } = get();
      if (at < trail.length - 1) void show(trail[at + 1]).then((ok) => ok && set({ at: at + 1 }));
    },
    up: () => {
      const steps = get().listing?.trail ?? [];
      const parent = steps[steps.length - 2];
      if (!parent) return;
      const from = get().listing?.path;
      void get()
        .open(parent.path)
        .then(() => from && get().select([from]));
    },
    refresh: async () => {
      const { listing, query } = get();
      if (!listing) return;
      if (query) {
        const [found] = await Promise.all([findFiles(listing.path, query).catch(() => [])]);
        set({ found });
        return;
      }
      await show(listing.path);
    },
    setLayout: (layout) => {
      set({ layout });
      try {
        window.localStorage.setItem(LAYOUT_KEY, layout);
      } catch {
        // storage unavailable — kept for this session
      }
    },
    setSort: (sort) => {
      set({ sort });
      try {
        window.localStorage.setItem(SORT_KEY, sort);
      } catch {
        // storage unavailable — kept for this session
      }
    },
    toggleHidden: () => {
      set((s) => ({ hidden: !s.hidden }));
      void get().refresh();
    },
    search: async (query) => {
      const run = ++searchRun;
      set({ query });
      const { listing } = get();
      if (!listing || !query.trim()) {
        set({ found: null });
        return;
      }
      try {
        const found = await findFiles(listing.path, query);
        if (run === searchRun) set({ found, error: null });
      } catch (e) {
        if (run === searchRun) set({ error: message(e) });
      }
    },
    select: (selection, cursor = selection[selection.length - 1] ?? null) => set({ selection, cursor }),
    setRenaming: (renaming) => set({ renaming }),

    newFolder: () => create("New folder", "", "Could not create the folder", createFolder),
    newFile: () => create("Untitled", ".txt", "Could not create the file", createFile),
    compress: async () => {
      const { selection } = get();
      if (selection.length === 0) return;
      set({ loading: true });
      await change("Could not compress it", async () => [await compressFiles(selection)]);
      set({ loading: false });
    },
    rename: async (path, name) => {
      set({ renaming: null });
      if (!name.trim() || path.endsWith(`/${name.trim()}`)) return;
      await change("Could not rename it", async () => [await renameFile(path, name)]);
    },
    copy: (cut) => {
      const { selection } = get();
      if (selection.length > 0) set({ clipboard: { paths: selection, cut } });
    },
    paste: async () => {
      const { clipboard, listing } = get();
      if (!clipboard || !listing) return;
      const { paths, cut } = clipboard;
      await change(cut ? "Could not move it here" : "Could not copy it here", async () => {
        if (!cut) return copyFiles(paths, listing.path);
        const to = await moveFiles(paths, listing.path);
        set({ clipboard: null });
        moved(paths, to, listing.path);
        return to;
      });
    },
    duplicate: async () => {
      const { selection } = get();
      if (selection.length === 0) return;
      // Search results may come from several folders; each copy stays beside its original.
      const folders = new Map<string, string[]>();
      for (const path of selection) folders.set(parentOf(path), [...(folders.get(parentOf(path)) ?? []), path]);
      await change("Could not duplicate it", async () => {
        const copies: string[] = [];
        for (const [folder, paths] of folders) copies.push(...(await copyFiles(paths, folder)));
        return copies;
      });
    },
    drop: async (paths, folder, copy) => {
      const items = paths.filter((p) => p !== folder && (copy || parentOf(p) !== folder));
      if (items.length === 0) return;
      await change(copy ? "Could not copy it there" : "Could not move it there", async () => {
        if (copy) {
          await copyFiles(items, folder);
          toast.success(`Copied ${things(items.length)}`, { description: folder.split(/[\\/]/).pop() });
        } else moved(items, await moveFiles(items, folder), folder);
      });
    },
    trash: async (paths = get().selection) => {
      if (paths.length === 0) return;
      const name = paths[0].split(/[\\/]/).pop();
      if (await change("Could not move it to the trash", () => trashFiles(paths))) {
        toast.success(paths.length === 1 ? `“${name}” is in the trash` : `${things(paths.length)} are in the trash`);
      }
    },
  };
});

/** Double click or Enter: folders open here, notes and code in AETHER, the rest where it belongs. */
export function openEntry(entry: FileEntry, all: FileEntry[]): void {
  if (entry.kind === "folder") {
    void useFinderStore.getState().open(entry.path);
    return;
  }
  const aether = useAetherStore.getState();
  if (aether.vaultPath && entry.path.startsWith(`${aether.vaultPath}/`) && /\.md$/i.test(entry.name)) {
    aether.selectNote(entry.path);
    aether.setView("editor");
    return;
  }
  const project = entry.kind === "text" && aether.projects.find((p) => entry.path.startsWith(`${p.path}/`));
  if (project) {
    const ide = useIdeStore.getState();
    ide.setRoot(project.path);
    ide.setReveal(null);
    void import("../ipc").then(({ ideReadFile }) =>
      ideReadFile(entry.path).then(
        (text) => {
          useIdeStore.getState().openFile(entry.path, text);
          useAetherStore.getState().setView("ide");
        },
        (e) => toast.error("Could not open the file", { description: message(e) })
      )
    );
    return;
  }
  if (PREVIEWABLE.has(entry.kind)) {
    useQuickLook.getState().show(entry, all);
    return;
  }
  void openFile(entry.path).catch((e) => toast.error("Could not open it", { description: message(e) }));
}

interface QuickLookState {
  entry: FileEntry | null;
  /** What the arrow keys go through. */
  all: FileEntry[];
  show: (entry: FileEntry, all?: FileEntry[]) => void;
  step: (by: 1 | -1) => void;
  close: () => void;
}

/** The big preview; space bar in Files, a click in Media. */
export const useQuickLook = create<QuickLookState>((set, get) => ({
  entry: null,
  all: [],
  show: (entry, all = [entry]) => set({ entry, all: all.filter((e) => e.kind !== "folder") }),
  step: (by) => {
    const { entry, all } = get();
    const next = all[all.findIndex((e) => e.path === entry?.path) + by];
    if (next) set({ entry: next });
  },
  close: () => set({ entry: null }),
}));
