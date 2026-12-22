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
export const createFile = (parent: string, name: string) => call<string>("cmd_fm_create_file", { parent, name });
/** Make a ZIP of the items next to them; resolves to the new file. */
export const compressFiles = (paths: string[]) => call<string>("cmd_fm_compress", { paths });
export const renameFile = (path: string, name: string) => call<string>("cmd_fm_rename", { path, name });
/** Move items into a folder, all or none; resolves to their new paths. */
export const moveFiles = (paths: string[], folder: string) => call<string[]>("cmd_fm_move", { paths, folder });
/** Copy items into a folder; a taken name gets a number. */
export const copyFiles = (paths: string[], folder: string) => call<string[]>("cmd_fm_copy", { paths, folder });
/** Move items to the system trash. */
export const trashFiles = (paths: string[]) => call<void>("cmd_fm_trash", { paths });
/** The beginning of a text file; `null` when it is no text. */
export const readTextFile = (path: string) => call<string | null>("cmd_fm_read_text", { path });

/** Save a changed text; `before` is what was read, so nothing of others is lost. */
export const writeTextFile = (path: string, before: string, text: string) => call<void>("cmd_fm_write_text", { path, before, text });
/** Open with the usual app; programs are refused. */
export const openFile = (path: string) => call<void>("cmd_fm_open", { path });
/** Show in Finder / Explorer. */
export const revealFile = (path: string) => call<void>("cmd_fm_reveal", { path });

/** Films larger than this are not read into memory. */
const MAX_IN_MEMORY = 800_000_000;

/**
 * A song or film ready to play, and how to let go of it. WebKit on Linux
 * plays nothing from the app's own file protocol, so it gets the file from
 * memory there; everywhere else it streams.
 */
export async function playableUrl(path: string, size: number): Promise<{ url: string; release: () => void }> {
  const url = await mediaUrl(path);
  if (!isTauriRuntime() || !/Linux/.test(navigator.userAgent)) return { url, release: () => undefined };
  if (size > MAX_IN_MEMORY) throw new Error("This file is too large to play here. Open it with its app.");
  const memory = URL.createObjectURL(await (await fetch(url)).blob());
  return { url: memory, release: () => URL.revokeObjectURL(memory) };
}

/** A URL the window may load for a picture, film, song or PDF. */
export async function mediaUrl(path: string): Promise<string> {
  const allowed = await call<string>("cmd_fm_allow_media", { path });
  return isTauriRuntime() ? convertFileSrc(allowed) : allowed;
}
