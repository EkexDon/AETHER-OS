/** File manager commands (`src-tauri/src/commands/file_manager_commands.rs`). */
import { convertFileSrc } from "@tauri-apps/api/core";
import type { FileEntry, FileFacts, FileListing, FilePlace, MediaKind } from "../../types";
import { call, isTauriRuntime } from "./core";

/** Whether the person granted file access. */
export const filesEnabled = () => call<boolean>("cmd_fm_enabled");
/** Ask for file access in a system dialog; resolves to the decision. */
export const enableFiles = () => call<boolean>("cmd_fm_enable");
/** Take file access back. */
export const disableFiles = () => call<void>("cmd_fm_disable");
export const filePlaces = () => call<FilePlace[]>("cmd_fm_places");
export const addFilePlace = (path: string) => call<FilePlace[]>("cmd_fm_add_place", { path });
export const removeFilePlace = (path: string) => call<FilePlace[]>("cmd_fm_remove_place", { path });
export const listFiles = (path: string, hidden: boolean) => call<FileListing>("cmd_fm_list", { path, hidden });
/** Names below `path` that contain every word of `query`. */
export const findFiles = (path: string, query: string) => call<FileEntry[]>("cmd_fm_find", { path, query });
/** Pictures, films, songs or PDFs from the usual folders, newest first. */
export const collectMedia = (kind: MediaKind) => call<FileEntry[]>("cmd_fm_collect", { kind });
export const fileFacts = (paths: string[]) => call<FileFacts>("cmd_fm_facts", { paths });
export const createFolder = (parent: string, name: string) => call<string>("cmd_fm_create_folder", { parent, name });
export const renameFile = (path: string, name: string) => call<string>("cmd_fm_rename", { path, name });
/** Move items into a folder, all or none; resolves to their new paths. */
export const moveFiles = (paths: string[], folder: string) => call<string[]>("cmd_fm_move", { paths, folder });
/** Copy items into a folder; a taken name gets a number. */
export const copyFiles = (paths: string[], folder: string) => call<string[]>("cmd_fm_copy", { paths, folder });
/** Move items to the system trash. */
export const trashFiles = (paths: string[]) => call<void>("cmd_fm_trash", { paths });
/** The beginning of a text file; `null` when it is no text. */
export const readTextFile = (path: string) => call<string | null>("cmd_fm_read_text", { path });
/** Open with the usual app; programs are refused. */
export const openFile = (path: string) => call<void>("cmd_fm_open", { path });
/** Show in Finder / Explorer. */
export const revealFile = (path: string) => call<void>("cmd_fm_reveal", { path });

/** A URL the window may load for a picture, film, song or PDF. */
export async function mediaUrl(path: string): Promise<string> {
  const allowed = await call<string>("cmd_fm_allow_media", { path });
  return isTauriRuntime() ? convertFileSrc(allowed) : allowed;
}
