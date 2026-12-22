import { create } from "zustand";
import { languageForPath } from "./language";

export interface OpenFile {
  path: string;
  name: string;
  /** The live editor buffer. */
  content: string;
  /** The content as last read from or written to disk. */
  savedContent: string;
  language: string;
}

/**
 * Dirty state is derived rather than stored, so a tab can never be marked
 * clean while its buffer still differs from what is on disk.
 */
export function isDirty(file: OpenFile): boolean {
  return file.content !== file.savedContent;
}

export interface IdeState {
  rootPath: string | null;
  tabs: OpenFile[];
  activePath: string | null;
  /** What the sidebar shows. */
  panel: "files" | "search" | "git";
  setPanel: (panel: IdeState["panel"]) => void;
  /** A place to show once its file is open (from search). */
  reveal: { path: string; line: number; column: number } | null;
  setReveal: (reveal: IdeState["reveal"]) => void;

  /** Open another folder; each folder keeps its own open files. */
  setRoot: (path: string | null) => void;
  openFile: (path: string, content: string) => void;
  closeFile: (path: string) => void;
  setActive: (path: string) => void;
  updateContent: (path: string, content: string) => void;
  markSaved: (path: string) => void;
  /** Take over what another program wrote; unsaved edits stay. */
  reload: (path: string, content: string) => void;
  closeAll: () => void;
  /** Open files follow a file or folder that was renamed. */
  moved: (from: string, to: string) => void;
  /** Close what was in a file or folder that is gone. */
  gone: (path: string) => void;
}

/** Whether `path` is `folder` or below it. */
const isIn = (path: string, folder: string): boolean => path === folder || path.startsWith(`${folder}/`);

function fileName(path: string): string {
  return path.split("/").filter(Boolean).pop() ?? path;
}

/** Open files of the folders left behind, unsaved edits included. */
const parked = new Map<string, Pick<IdeState, "tabs" | "activePath">>();

/** Open files with unsaved changes, in every project. */
export const unsavedFiles = (): number =>
  [useIdeStore.getState(), ...parked.values()].reduce((n, s) => n + s.tabs.filter(isDirty).length, 0);

export const useIdeStore = create<IdeState>((set, get) => ({
  rootPath: null,
  tabs: [],
  activePath: null,
  panel: "files",
  setPanel: (panel) => set({ panel }),
  reveal: null,
  setReveal: (reveal) => set({ reveal }),

  setRoot: (rootPath) =>
    set((state) => {
      if (rootPath === state.rootPath) return state;
      if (state.rootPath !== null) parked.set(state.rootPath, { tabs: state.tabs, activePath: state.activePath });
      // Without a folder before, open files (from search, say) stay where they are.
      const back = rootPath === null ? undefined : parked.get(rootPath);
      if (back) parked.delete(rootPath as string);
      if (state.rootPath === null && !back) return { rootPath };
      return { rootPath, tabs: back?.tabs ?? [], activePath: back?.activePath ?? null };
    }),

  // Opening an already-open file focuses its tab instead of reloading it,
  // which would silently discard unsaved edits.
  openFile: (path, content) =>
    set((state) => {
      const existing = state.tabs.find((t) => t.path === path);
      if (existing) return { activePath: path };
      const tab: OpenFile = {
        path,
        name: fileName(path),
        content,
        savedContent: content,
        language: languageForPath(path),
      };
      return { tabs: [...state.tabs, tab], activePath: path };
    }),

  closeFile: (path) =>
    set((state) => {
      const index = state.tabs.findIndex((t) => t.path === path);
      if (index === -1) return state;
      const tabs = state.tabs.filter((t) => t.path !== path);
      let activePath = state.activePath;
      if (activePath === path) {
        // Focus the neighbour that visually takes the closed tab's place.
        const next = tabs[index] ?? tabs[index - 1];
        activePath = next ? next.path : null;
      }
      return { tabs, activePath };
    }),

  setActive: (activePath) => set({ activePath }),

  updateContent: (path, content) =>
    set((state) => ({
      tabs: state.tabs.map((t) => (t.path === path ? { ...t, content } : t)),
    })),

  markSaved: (path) =>
    set((state) => ({
      tabs: state.tabs.map((t) =>
        t.path === path ? { ...t, savedContent: t.content } : t
      ),
    })),

  reload: (path, content) =>
    set((state) => {
      const file = state.tabs.find((t) => t.path === path);
      if (!file || isDirty(file) || file.savedContent === content) return state;
      return { tabs: state.tabs.map((t) => (t === file ? { ...t, content, savedContent: content } : t)) };
    }),

  closeAll: () => set({ tabs: [], activePath: null }),

  moved: (from, to) =>
    set((state) => {
      const follow = (path: string) => (isIn(path, from) ? to + path.slice(from.length) : path);
      return {
        tabs: state.tabs.map((t) => {
          const path = follow(t.path);
          return path === t.path ? t : { ...t, path, name: fileName(path), language: languageForPath(path) };
        }),
        activePath: state.activePath && follow(state.activePath),
      };
    }),

  gone: (path) => {
    for (const tab of get().tabs) if (isIn(tab.path, path)) get().closeFile(tab.path);
  },
}));
