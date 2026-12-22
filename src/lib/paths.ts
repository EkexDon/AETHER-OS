/**
 * Paths of files on this computer. The Rust side writes them with `/` on
 * every system (`C:/Users/Ada/note.md` on Windows); what people type or a
 * file dialog returns goes through {@link toSlashes} first.
 */

/** Write a path the common way: `C:\Users\Ada` → `C:/Users/Ada`. */
export const toSlashes = (path: string): string => path.replace(/^\\\\\?\\(?!UNC)/i, "").replace(/\\/g, "/");

/** Whether a path starts at the top: `/home/ada`, `C:/Users`, `\\server\share`. */
export const isAbsolutePath = (path: string): boolean => /^(\/|[a-z]:\/)/i.test(toSlashes(path.trim()));

/** The home folder at the start of a path as `~`, on every system. */
export const shortenHome = (path: string): string => path.replace(/^(?:[A-Za-z]:)?\/(?:Users|home)\/[^/]+(?=\/|$)/, "~");

/** Whether the app runs on Windows. */
export function isWindowsPlatform(): boolean {
  if (typeof navigator === "undefined") return false;
  return /Windows/.test(navigator.userAgent);
}

/** What the system calls its file manager, for "Show in …". */
export function fileManagerName(): string {
  if (isWindowsPlatform()) return "Explorer";
  return typeof navigator !== "undefined" && /Mac OS X/.test(navigator.userAgent) ? "Finder" : "the file manager";
}
