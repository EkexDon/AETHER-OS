/**
 * UI state of the `files` feature: the vault's folders (for empty ones), the
 * open tree folders, the inline rename and the open dialog. The dialogs are
 * rendered by `FilesHost`, so commands work even without the sidebar.
 */
import { create } from "zustand";
import { filesListFolders } from "../ipc/files";

export type FilesDialog =
  | { kind: "rename"; path: string; isDir: boolean }
  | { kind: "move"; path: string; isDir: boolean }
  | { kind: "newFolder"; parent: string }
  | { kind: "trash" };

interface FilesState {
  /** Vault-relative folder paths, empty folders included. */
  folders: string[];
  /** Open tree folders, as tree keys (`/Projects/app`). */
  expanded: Set<string>;
  /** Tree path of the row being renamed inline. */
  renaming: string | null;
  dialog: FilesDialog | null;
  setExpanded: (update: (prev: Set<string>) => Set<string>) => void;
  setRenaming: (path: string | null) => void;
  openDialog: (dialog: FilesDialog | null) => void;
  /** Re-read the folder list; keeps the old one when the backend fails. */
  refreshFolders: () => Promise<void>;
}

export const useFilesStore = create<FilesState>((set) => ({
  folders: [],
  expanded: new Set<string>(),
  renaming: null,
  dialog: null,
  setExpanded: (update) => set((s) => ({ expanded: update(s.expanded) })),
  setRenaming: (renaming) => set({ renaming }),
  openDialog: (dialog) => set({ dialog }),
  refreshFolders: async () => {
    try {
      set({ folders: await filesListFolders() });
    } catch {
      // Optional: the tree still shows every folder that contains notes.
    }
  },
}));
