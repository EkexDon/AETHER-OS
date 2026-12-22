/** Pure path and name helpers of the `files` feature (no I/O, no stores). */

/** Vault-relative `/`-separated path (`""` for the root or a path outside). */
export function relPath(path: string, vaultRoot: string | null | undefined): string {
  if (!vaultRoot) return "";
  const root = vaultRoot.replace(/[\\/]+$/, "");
  return path.startsWith(`${root}/`) || path.startsWith(`${root}\\`)
    ? path.slice(root.length + 1).replace(/\\/g, "/")
    : "";
}

/** Absolute path of a vault-relative one. */
export function absPath(rel: string, vaultRoot: string): string {
  const root = vaultRoot.replace(/[\\/]+$/, "");
  return rel ? `${root}/${rel}` : root;
}

export const parentRel = (rel: string): string => rel.slice(0, Math.max(0, rel.lastIndexOf("/")));

export const baseName = (path: string): string => path.slice(path.lastIndexOf("/") + 1);

export const joinRel = (folder: string, name: string): string => (folder ? `${folder}/${name}` : name);

/** Display name: the last segment, without `.md`. */
export const displayName = (path: string): string => baseName(path).replace(/\.md$/i, "");

/** True when `path` is `item` or lies inside it. */
export const isSameOrInside = (path: string, item: string): boolean => path === item || path.startsWith(`${item}/`);

/**
 * Why `name` cannot be used for a note or folder, `null` when it can.
 * Mirrors `validate_name` in `engine/note_files.rs`.
 */
export function nameProblem(name: string, kind: "note" | "folder"): string | null {
  if (!name.trim()) return "The name must not be empty.";
  // eslint-disable-next-line no-control-regex
  const bad = /[\u0000-\u001f/\\:*?"<>|]/.exec(name)?.[0];
  if (bad) return bad < " " ? "The name must not contain control characters." : `The name must not contain "${bad}".`;
  if (name.startsWith(".")) return "The name must not start with a dot.";
  if (name.startsWith(" ") || /[. ]$/.test(name)) return "The name must not start with a space or end with a dot or space.";
  const stem = name.split(".")[0].trimEnd();
  if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(stem)) return `"${stem}" is a reserved name on Windows.`;
  if (new TextEncoder().encode(name).length > 200) return "The name is too long.";
  const link = kind === "note" ? /[[\]#^]/.exec(name)?.[0] : undefined;
  return link ? `A note name must not contain "${link}" (links could not point to it).` : null;
}
