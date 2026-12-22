/** Typed wrappers for `commands/files_commands.rs`. */
import type { FileChange, RestoredItem, TrashedItem, TrashEntry } from "../../types";
import { call } from "./core";

/** Rename a note (name without `.md`) or folder; links follow. */
export const filesRename = (path: string, newName: string) => call<FileChange>("cmd_files_rename", { path, newName });

/** Move a note or folder into a vault-relative folder (`""` = vault root). */
export const filesMove = (path: string, targetFolder: string) =>
  call<FileChange>("cmd_files_move", { path, targetFolder });

/** Copy a note next to itself; resolves to the new path. */
export const filesDuplicate = (path: string) => call<string>("cmd_files_duplicate", { path });

/** Create a folder; resolves to its vault-relative path. */
export const filesCreateFolder = (relPath: string) => call<string>("cmd_files_create_folder", { relPath });

/** All visible folders (empty ones too), vault-relative. */
export const filesListFolders = () => call<string[]>("cmd_files_list_folders");

/** Move a note or folder to `<vault>/.trash`. */
export const filesTrash = (path: string) => call<TrashedItem>("cmd_files_trash", { path });

/** Trash contents, newest first. */
export const filesListTrash = () => call<TrashEntry[]>("cmd_files_list_trash");

/** Put a trash entry back where it came from. */
export const filesRestore = (trashName: string) => call<RestoredItem>("cmd_files_restore", { trashName });

/** Permanently delete the trash; resolves to the number of entries. */
export const filesEmptyTrash = () => call<number>("cmd_files_empty_trash");
