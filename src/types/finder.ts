/** The file manager (`engine/file_manager.rs`). */

export type FileKind = "folder" | "image" | "video" | "audio" | "pdf" | "text" | "archive" | "document" | "other";

export interface FileEntry {
  name: string;
  path: string;
  kind: FileKind;
  size: number;
  /** Seconds since the Unix epoch. */
  modified: number;
}

/** A starting point in the sidebar, or a step of the path bar. */
export interface FilePlace {
  name: string;
  path: string;
  /** `home`, `desktop`, `documents`, …, `volume`, `added` or `folder`. */
  icon: string;
}

export interface FileListing {
  path: string;
  /** From the place down to this folder. */
  trail: FilePlace[];
  entries: FileEntry[];
  truncated: boolean;
}

export interface FileFacts {
  files: number;
  folders: number;
  bytes: number;
  /** Counting stopped early. */
  partial: boolean;
}

/** What the media view collects. */
export type MediaKind = "image" | "video" | "audio" | "pdf";
