/**
 * Colors for code blocks in the note editor. Decorations only: the text and
 * the saved Markdown stay as they are. Blocks without a language stay plain.
 */
import { Extension } from "@tiptap/core";
import type { Node as PmNode } from "@tiptap/pm/model";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { common, createLowlight } from "lowlight";

const lowlight = createLowlight(common);

/** A colored part of a code text. */
export interface CodeSpan {
  from: number;
  to: number;
  className: string;
}

type HastNode = { type: string; value?: string; children?: HastNode[]; properties?: { className?: unknown } };

/** Colored parts of `code`; empty for unknown languages. */
export function codeSpans(code: string, language: string | null | undefined): CodeSpan[] {
  const name = language?.trim().toLowerCase();
  if (!name || !lowlight.registered(name)) return [];
  const out: CodeSpan[] = [];
  let at = 0;
  const walk = (node: HastNode, classes: string[]) => {
    if (node.type === "text") {
      const length = node.value?.length ?? 0;
      if (classes.length > 0 && length > 0) out.push({ from: at, to: at + length, className: classes.join(" ") });
      at += length;
      return;
    }
    const own = Array.isArray(node.properties?.className) ? (node.properties.className as string[]) : [];
    for (const child of node.children ?? []) walk(child, own.length > 0 ? [...classes, ...own] : classes);
  };
  walk(lowlight.highlight(name, code) as HastNode, []);
  return out;
}

// A node never changes, so its colors are found once.
const cache = new WeakMap<PmNode, CodeSpan[]>();

function build(doc: PmNode): DecorationSet {
  const decorations: Decoration[] = [];
  doc.descendants((node, pos) => {
    if (node.type.name !== "codeBlock") return !node.isTextblock;
    let spans = cache.get(node);
    if (!spans) cache.set(node, (spans = codeSpans(node.textContent, node.attrs.language as string | null)));
    for (const span of spans) decorations.push(Decoration.inline(pos + 1 + span.from, pos + 1 + span.to, { class: span.className }));
    return false;
  });
  return DecorationSet.create(doc, decorations);
}

const key = new PluginKey<DecorationSet>("codeHighlight");

/** The extension. */
export const CodeHighlight = Extension.create({
  name: "codeHighlight",
  addProseMirrorPlugins() {
    return [
      new Plugin<DecorationSet>({
        key,
        state: { init: (_config, state) => build(state.doc), apply: (tr, old) => (tr.docChanged ? build(tr.doc) : old) },
        props: { decorations: (state) => key.getState(state) },
      }),
    ];
  },
});
