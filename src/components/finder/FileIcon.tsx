import type { FileKind } from "../../types";
import { cx } from "../../ui";

/** A file as a sheet with its extension, a folder as a folder. */
export function FileIcon({ kind, name, size = 56 }: { kind: FileKind; name: string; size?: number }) {
  if (kind === "folder") {
    return (
      <svg className="file-icon" width={size} height={size} viewBox="0 0 64 64" aria-hidden="true">
        <path className="file-folder-back" d="M6 18a6 6 0 0 1 6-6h12.6a6 6 0 0 1 4.3 1.8l2.8 2.9a6 6 0 0 0 4.3 1.8H52a6 6 0 0 1 6 6V46a6 6 0 0 1-6 6H12a6 6 0 0 1-6-6Z" />
        <path className="file-folder-front" d="M6 28a5 5 0 0 1 5-5h42a5 5 0 0 1 5 5v18a6 6 0 0 1-6 6H12a6 6 0 0 1-6-6Z" />
      </svg>
    );
  }
  const ext = name.includes(".") ? (name.split(".").pop() ?? "").slice(0, 4).toUpperCase() : "";
  return (
    <svg className={cx("file-icon", `is-${kind}`)} width={size} height={size} viewBox="0 0 64 64" aria-hidden="true">
      <path className="file-sheet" d="M14 11a5 5 0 0 1 5-5h18l13 13v34a5 5 0 0 1-5 5H19a5 5 0 0 1-5-5Z" />
      <path className="file-fold" d="M37 6l13 13H41a4 4 0 0 1-4-4Z" />
      <rect className="file-tag" x="14" y="38" width="36" height="14" />
      <text x="32" y="48.6" textAnchor="middle">
        {ext}
      </text>
    </svg>
  );
}
