/** The document that stays open beside the work, and the last ones read. */
import { create } from "zustand";
import type { FileEntry } from "../../types";
import { useSplitStore } from "../../shell/split";
import { useAetherStore } from "../store";

const KEY = "aether-reading";
const KEEP = 8;

interface ReadingState {
  /** The open document; `null` shows the list. */
  entry: FileEntry | null;
  /** Newest first. */
  recent: FileEntry[];
  read: (entry: FileEntry) => void;
  close: () => void;
  forget: (path: string) => void;
}

function load(): FileEntry[] {
  try {
    const raw = JSON.parse(window.localStorage.getItem(KEY) ?? "[]") as unknown;
    return Array.isArray(raw) ? raw.filter((e): e is FileEntry => typeof e?.path === "string" && typeof e?.name === "string").slice(0, KEEP) : [];
  } catch {
    return [];
  }
}

function save(recent: FileEntry[]): FileEntry[] {
  try {
    window.localStorage.setItem(KEY, JSON.stringify(recent));
  } catch {
    // storage unavailable — remembered for this session
  }
  return recent;
}

export const useReadingStore = create<ReadingState>((set, get) => ({
  entry: null,
  recent: load(),
  read: (entry) => set({ entry, recent: save([entry, ...get().recent.filter((e) => e.path !== entry.path)].slice(0, KEEP)) }),
  close: () => set({ entry: null }),
  forget: (path) => set({ recent: save(get().recent.filter((e) => e.path !== path)) }),
}));

/** Files one reads next to a note. */
export const isReadable = (entry: FileEntry): boolean => entry.kind === "pdf" || entry.kind === "text" || entry.kind === "image";

/** Show a document beside the current view. */
export function readBeside(entry: FileEntry): void {
  useReadingStore.getState().read(entry);
  if (useAetherStore.getState().view !== "reading") useSplitStore.getState().open("reading");
}
