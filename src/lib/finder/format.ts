import type { FileKind } from "../../types";

const UNITS = ["B", "KB", "MB", "GB", "TB"];

/** `24 KB`, `1.8 MB` — decimal like Finder. */
export function fileSize(bytes: number): string {
  let value = Math.max(0, bytes);
  let unit = 0;
  while (value >= 1000 && unit < UNITS.length - 1) {
    value /= 1000;
    unit++;
  }
  return `${value < 10 && unit > 1 ? value.toFixed(1) : Math.round(value)} ${UNITS[unit]}`;
}

const KIND_LABELS: Record<FileKind, string> = {
  folder: "Folder",
  image: "Picture",
  video: "Film",
  audio: "Audio",
  pdf: "PDF",
  text: "Text",
  archive: "Archive",
  document: "Document",
  other: "File",
};

/** What a file is, in a word; code files say their extension. */
export function kindLabel(kind: FileKind, name: string): string {
  const ext = name.includes(".") ? name.split(".").pop() : undefined;
  return ext && (kind === "text" || kind === "other" || kind === "document" || kind === "archive") ? `${ext.toUpperCase()} ${KIND_LABELS[kind].toLowerCase()}` : KIND_LABELS[kind];
}

/** Kinds Quick Look can show. */
export const PREVIEWABLE: ReadonlySet<FileKind> = new Set(["image", "video", "audio", "pdf", "text"]);

/** Name without its last extension (`Song.mp3` → `Song`). */
export const stem = (name: string): string => name.replace(/\.[^.]+$/, "") || name;
