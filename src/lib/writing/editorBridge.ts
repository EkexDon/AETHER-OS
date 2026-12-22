/**
 * The open note editor, for features that act on it from outside
 * (commands, template dialogs, AI writing tools).
 */
import type { Editor } from "@tiptap/core";

export interface ActiveNoteEditor {
  editor: Editor;
  path: string;
  /** The whole note as it would be saved. */
  markdown: () => string;
  frontmatter: () => string | null;
  setFrontmatter: (next: string) => void;
}

let active: ActiveNoteEditor | null = null;
const cursors = new Map<string, number>();

/** Publish the editor showing a loaded note; returns the withdrawal. */
export function setActiveNoteEditor(next: ActiveNoteEditor): () => void {
  active = next;
  return () => {
    if (active === next) active = null;
  };
}

export const activeNoteEditor = (): ActiveNoteEditor | null => (active && !active.editor.isDestroyed ? active : null);

/** Put the caret at `offset` of the note's text once `path` has loaded. */
export function setPendingCursor(path: string, offset: number): void {
  cursors.set(path, offset);
}

export function takePendingCursor(path: string): number | null {
  const offset = cursors.get(path) ?? null;
  cursors.delete(path);
  return offset;
}
