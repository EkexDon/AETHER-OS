/** Command palette entries of the `files` feature. */
import { Copy, FolderInput, FolderPlus, PencilLine, Trash2 } from "lucide-react";
import type { CommandContribution } from "../commands/registry";
import { useAetherStore } from "../store";
import { duplicateItem, reportError, trashItem } from "./actions";
import { useFilesStore } from "./store";

const GROUP = "Notes";
const current = () => useAetherStore.getState().selectedNotePath;
const hasNote = () => current() !== null;
const hasVault = () => useAetherStore.getState().vaultPath !== null;

export const filesCommands: CommandContribution[] = [
  {
    id: "files.rename",
    title: "Rename current note",
    group: GROUP,
    icon: PencilLine,
    keywords: ["file", "title"],
    when: hasNote,
    run: () => {
      const path = current();
      if (path) useFilesStore.getState().openDialog({ kind: "rename", path, isDir: false });
    },
  },
  {
    id: "files.move",
    title: "Move current note to folder",
    group: GROUP,
    icon: FolderInput,
    keywords: ["file", "organise"],
    when: hasNote,
    run: () => {
      const path = current();
      if (path) useFilesStore.getState().openDialog({ kind: "move", path, isDir: false });
    },
  },
  {
    id: "files.duplicate",
    title: "Duplicate current note",
    group: GROUP,
    icon: Copy,
    keywords: ["copy"],
    when: hasNote,
    run: async () => {
      const path = current();
      if (path) await duplicateItem(path).catch(reportError("Could not duplicate the note"));
    },
  },
  {
    id: "files.trash",
    title: "Move current note to trash",
    group: GROUP,
    icon: Trash2,
    keywords: ["delete", "remove"],
    when: hasNote,
    run: async () => {
      const path = current();
      if (path) await trashItem(path).catch(reportError("Could not move the note to the trash"));
    },
  },
  {
    id: "files.newFolder",
    title: "New folder",
    group: GROUP,
    icon: FolderPlus,
    keywords: ["directory", "create"],
    when: hasVault,
    run: () => useFilesStore.getState().openDialog({ kind: "newFolder", parent: "" }),
  },
  {
    id: "files.openTrash",
    title: "Open trash",
    group: GROUP,
    icon: Trash2,
    keywords: ["deleted", "restore", "recover"],
    when: hasVault,
    run: () => useFilesStore.getState().openDialog({ kind: "trash" }),
  },
];
