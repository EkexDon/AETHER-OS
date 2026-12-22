/** Applying a template to the open note, and turning a note into one. */
import { splitFrontmatter } from "../editor/frontmatter";
import { activeNoteEditor } from "../writing/editorBridge";
import { CARET, insertAtCaret } from "../writing/editorOps";
import { renderTemplate } from "./render";

const noteName = (path: string) => path.split("/").pop()!.replace(/\.md$/i, "");

/**
 * Insert a template at the caret of the open note. Its properties are only
 * taken over when the note has none. Returns whether they were dropped.
 */
export function insertTemplate(source: string, now = new Date()): { droppedProperties: boolean } {
  const active = activeNoteEditor();
  if (!active) throw new Error("Open a note first.");
  const { text, cursor } = renderTemplate(source, { title: noteName(active.path), now });
  const marked = cursor === null ? text : text.slice(0, cursor) + CARET + text.slice(cursor);
  const { frontmatter, body } = splitFrontmatter(marked);
  if (body.replace(CARET, "").trim()) insertAtCaret(active.editor, body.replace(/^\n+/, ""));
  const hasOwn = active.frontmatter() !== null;
  if (frontmatter !== null && !hasOwn) active.setFrontmatter(frontmatter.replace(CARET, ""));
  active.editor.commands.focus();
  return { droppedProperties: frontmatter !== null && hasOwn };
}

/** A note's text as a template: its own title heading becomes `{{title}}`. */
export function noteAsTemplate(markdown: string, path: string): string {
  const heading = `# ${noteName(path)}`;
  return markdown
    .split("\n")
    .map((line) => (line.trimEnd() === heading ? "# {{title}}" : line))
    .join("\n");
}
