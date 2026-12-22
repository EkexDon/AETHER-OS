/**
 * Putting Markdown into the note canvas: what a selection covers, replacing
 * it, inserting below it and at the caret. Every change is one transaction
 * (one undo step) of real editor nodes, so saving goes through the usual
 * source merge.
 */
import { createDocument, type Editor } from "@tiptap/core";
import { closeHistory } from "@tiptap/pm/history";
import { Fragment, Slice, type Node as PmNode } from "@tiptap/pm/model";
import { Selection, TextSelection, type Transaction } from "@tiptap/pm/state";

/** Marks the caret inside Markdown that is about to be parsed. */
export const CARET = "\uE000";

interface Storage {
  parser: { parse: (markdown: string) => string };
  serializer: { serialize: (doc: PmNode) => string };
}

const storage = (editor: Editor) => (editor.storage as unknown as { markdown: Storage }).markdown;

/** Markdown as editor blocks. */
export function parseMarkdown(editor: Editor, markdown: string): PmNode {
  return createDocument(storage(editor).parser.parse(markdown), editor.schema, editor.options.parseOptions) as PmNode;
}

function serialize(editor: Editor, blocks: Fragment): string {
  return storage(editor).serializer.serialize(editor.schema.topNodeType.create(null, blocks));
}

const isList = (node: PmNode) => ["bulletList", "orderedList", "taskList"].includes(node.type.name);
const isItem = (node: PmNode) => ["listItem", "taskItem"].includes(node.type.name);
const children = (fragment: Fragment) => {
  const out: PmNode[] = [];
  fragment.forEach((child) => out.push(child));
  return out;
};

/** Whole child nodes `[start, end)` of the node at `depth` around the selection. */
interface BlockRange {
  from: number;
  to: number;
}

/** What an AI answer (or an insertion) applies to. */
export interface EditTarget {
  /** `inline` = inside one text block, `blocks` = whole blocks, `caret` = no selection. */
  kind: "inline" | "blocks" | "caret";
  from: number;
  to: number;
  /** For `inline` selections covering a whole block: that block. */
  whole: BlockRange | null;
  /** The covered content, to notice later edits. */
  snapshot: string;
  /** The selected Markdown (for `caret`: the text before it). */
  markdown: string;
}

function blockRange(doc: PmNode, from: number, to: number): BlockRange {
  const $from = doc.resolve(from);
  const $to = doc.resolve(to);
  let depth = $from.sharedDepth(to);
  if ($from.sameParent($to)) depth = $from.depth - 1;
  // Tables are taken whole; list items as a whole, not their insides.
  while (depth > 0 && ["table", "tableRow"].includes($from.node(depth).type.name)) depth--;
  if (depth > 0 && isItem($from.node(depth)) && (!$from.sameParent($to) || $from.node(depth).childCount === 1)) depth--;
  return { from: $from.posAtIndex($from.index(depth), depth), to: $to.posAtIndex($to.index(depth) + 1, depth) };
}

function markdownOfBlocks(editor: Editor, range: BlockRange): string {
  const $from = editor.state.doc.resolve(range.from);
  const slice = editor.state.doc.content.cut(range.from, range.to);
  if ($from.depth === 0) return serialize(editor, slice);
  const parent = $from.parent;
  if (isList(parent)) {
    const inner = parent.content.cut(range.from - $from.start(), range.to - $from.start());
    return serialize(editor, Fragment.from(parent.copy(inner)));
  }
  return serialize(editor, parent.content.cut(range.from - $from.start(), range.to - $from.start()));
}

const snapshotOf = (doc: PmNode, from: number, to: number) => JSON.stringify(doc.slice(from, to).toJSON());

/** The current selection as a target; a caret targets the text before it. */
export function captureTarget(editor: Editor, contextChars = 4000): EditTarget {
  const { doc, selection } = editor.state;
  let { from, to } = selection;
  if (!selection.empty) {
    // Select-all and triple clicks end outside a text block or at the start of the next one.
    if (!doc.resolve(from).parent.isTextblock) from = Selection.findFrom(doc.resolve(from), 1, true)?.from ?? from;
    let $to = doc.resolve(to);
    if (!$to.parent.isTextblock) to = Selection.findFrom($to, -1, true)?.to ?? to;
    $to = doc.resolve(to);
    if (to > from && $to.parentOffset === 0) {
      to = Selection.findFrom(doc.resolve($to.before()), -1, true)?.to ?? to;
    }
  }
  if (from >= to) {
    const before = serialize(editor, doc.cut(0, from).content).slice(-contextChars);
    return { kind: "caret", from, to: from, whole: null, snapshot: doc.textBetween(Math.max(0, from - 60), from, "\n"), markdown: before };
  }
  const $from = doc.resolve(from);
  const $to = doc.resolve(to);
  if ($from.sameParent($to)) {
    const whole = from === $from.start() && to === $from.end() ? blockRange(doc, from, to) : null;
    const inline = editor.schema.nodes.paragraph.create(null, $from.parent.content.cut($from.parentOffset, $to.parentOffset));
    const markdown = $from.parent.type.spec.code ? doc.textBetween(from, to) : serialize(editor, Fragment.from(inline));
    return { kind: "inline", from, to, whole, snapshot: snapshotOf(doc, from, to), markdown };
  }
  const range = blockRange(doc, from, to);
  return { kind: "blocks", ...range, whole: null, snapshot: snapshotOf(doc, range.from, range.to), markdown: markdownOfBlocks(editor, range) };
}

/** True while the document still holds what the target was taken from. */
export function targetMatches(editor: Editor, target: EditTarget): boolean {
  const { doc } = editor.state;
  if (target.to > doc.content.size) return false;
  if (target.kind === "caret") {
    return doc.textBetween(Math.max(0, target.from - 60), target.from, "\n") === target.snapshot;
  }
  return snapshotOf(doc, target.from, target.to) === target.snapshot;
}

/** Dispatch one change as its own undo step. */
function commit(editor: Editor, change: (tr: Transaction) => void): void {
  const tr = closeHistory(editor.state.tr);
  change(tr);
  placeCaret(tr);
  editor.view.dispatch(tr.scrollIntoView());
  editor.view.dispatch(closeHistory(editor.state.tr));
}

/** Replace a {@link CARET} mark in the changed document by the real caret. */
function placeCaret(tr: Transaction): void {
  let at: number | null = null;
  tr.doc.descendants((node, pos) => {
    const index = at === null && node.isText ? node.text!.indexOf(CARET) : -1;
    if (index >= 0) at = pos + index;
    return at === null;
  });
  if (at === null) return;
  tr.delete(at, at + 1);
  tr.setSelection(TextSelection.near(tr.doc.resolve(at)));
}

function replaceBlocks(tr: Transaction, range: BlockRange, blocks: PmNode[]): void {
  const $from = tr.doc.resolve(range.from);
  const parent = $from.parent;
  if (!isList(parent)) {
    const fragment = Fragment.from(blocks);
    if (!parent.canReplace($from.index(), tr.doc.resolve(range.to).index(), fragment)) {
      throw new Error("The result does not fit at this place. Use “Insert below” instead.");
    }
    tr.replaceWith(range.from, range.to, fragment);
    return;
  }
  if (blocks.length === 1 && blocks[0].type === parent.type) {
    tr.replaceWith(range.from, range.to, blocks[0].content);
    return;
  }
  // Another kind of content: split the list around it.
  const start = $from.index();
  const end = tr.doc.resolve(range.to).index();
  const items = children(parent.content);
  const before = items.slice(0, start);
  const after = items.slice(end);
  const rest = (part: PmNode[]) => (part.length ? [parent.copy(Fragment.from(part))] : []);
  tr.replaceWith($from.before(), $from.after(), Fragment.from([...rest(before), ...blocks, ...rest(after)]));
}

/** The content of an answer that is just one paragraph (or heading), else `null`. */
function inlineContent(parsed: PmNode): Fragment | null {
  const only = parsed.childCount === 1 ? parsed.firstChild! : null;
  return only && (only.type.name === "paragraph" || only.type.name === "heading") ? only.content : null;
}

/** Replace the target with `markdown`. Check {@link targetMatches} first. */
export function replaceTarget(editor: Editor, target: EditTarget, markdown: string): void {
  if (target.kind === "caret") {
    insertAtCaret(editor, markdown, target.from);
    return;
  }
  const $from = editor.state.doc.resolve(target.from);
  if (target.kind === "inline" && $from.parent.type.spec.code) {
    commit(editor, (tr) => tr.insertText(markdown, target.from, target.to));
    return;
  }
  const parsed = parseMarkdown(editor, markdown);
  const inline = inlineContent(parsed);
  commit(editor, (tr) => {
    if (target.kind === "blocks") replaceBlocks(tr, target, children(parsed.content));
    else if (inline) tr.replaceWith(target.from, target.to, inline);
    else if (target.whole) replaceBlocks(tr, target.whole, children(parsed.content));
    else tr.replaceRange(target.from, target.to, new Slice(parsed.content, 0, 0));
  });
}

/** Insert blocks after the block (or list item) that holds `pos`. */
function insertAfter(tr: Transaction, pos: number, parsed: PmNode): void {
  const $pos = tr.doc.resolve(pos);
  for (let depth = $pos.depth; depth > 0; depth--) {
    if (isItem($pos.node(depth)) && parsed.childCount === 1 && parsed.firstChild!.type === $pos.node(depth - 1).type) {
      tr.insert($pos.after(depth), parsed.firstChild!.content);
      return;
    }
  }
  tr.insert($pos.depth === 0 ? pos : $pos.after(1), parsed.content);
}

/** Insert `markdown` below the block at `pos` (default: the end of the selection). */
export function insertBelow(editor: Editor, markdown: string, pos = editor.state.selection.to): void {
  const parsed = parseMarkdown(editor, markdown);
  commit(editor, (tr) => insertAfter(tr, Math.min(pos, tr.doc.content.size), parsed));
}

/** Insert `markdown` where the caret is: in the line when it is one, else as blocks. */
export function insertAtCaret(editor: Editor, markdown: string, pos = editor.state.selection.from): void {
  const parsed = parseMarkdown(editor, markdown);
  const inline = inlineContent(parsed);
  const $pos = editor.state.doc.resolve(Math.min(pos, editor.state.doc.content.size));
  const line = $pos.parent;
  const emptyLine = line.type.name === "paragraph" && line.content.size === 0;
  commit(editor, (tr) => {
    if (inline && parsed.firstChild!.type.name === "paragraph" && line.isTextblock && !line.type.spec.code) {
      const before = line.textBetween(Math.max(0, $pos.parentOffset - 1), $pos.parentOffset);
      const space = before && !/\s/.test(before) && !/^[\s.,;:!?)]/.test(parsed.textContent) ? " " : "";
      tr.replaceWith($pos.pos, $pos.pos, space ? Fragment.from(editor.schema.text(space)).append(inline) : inline);
    } else if (emptyLine && $pos.node(-1).canReplace($pos.index(-1), $pos.index(-1) + 1, parsed.content)) {
      tr.replaceWith($pos.before(), $pos.after(), parsed.content);
    } else {
      insertAfter(tr, $pos.pos, parsed);
    }
  });
}

/**
 * Put the caret at `offset` of a freshly loaded `body`. An empty line there
 * gets an (unsaved) empty paragraph to hold the caret.
 */
export function placeCaretInBody(editor: Editor, body: string, offset: number): void {
  if (offset < 0 || offset > body.length) return;
  const marked = parseMarkdown(editor, body.slice(0, offset) + CARET + body.slice(offset));
  let at: number | null = null;
  let alone = false;
  marked.descendants((node, pos, parent) => {
    const index = at === null && node.isText ? node.text!.indexOf(CARET) : -1;
    if (index >= 0) {
      at = pos + index;
      alone = parent!.textContent === CARET && parent!.childCount === 1;
    }
    return at === null;
  });
  if (at === null) return;
  const tr = editor.state.tr;
  const blockStart = at - 1;
  if (alone && blockStart <= tr.doc.content.size) {
    const there = tr.doc.nodeAt(blockStart);
    if (!there?.isTextblock || there.content.size > 0) {
      const $start = tr.doc.resolve(blockStart);
      const paragraph = editor.schema.nodes.paragraph.create();
      if ($start.parent.canReplaceWith($start.index(), $start.index(), paragraph.type)) tr.insert(blockStart, paragraph);
    }
  }
  tr.setSelection(TextSelection.near(tr.doc.resolve(Math.min(at, tr.doc.content.size))));
  editor.view.dispatch(tr.setMeta("addToHistory", false).setMeta("preventUpdate", true).scrollIntoView());
  editor.view.focus();
}
