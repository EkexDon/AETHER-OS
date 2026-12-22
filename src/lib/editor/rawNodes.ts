/**
 * Source the editor shows but never rewrites: math (`$…$`, `$$…$$`),
 * Obsidian comments (`%%…%%`) and HTML comments (`<!-- … -->`).
 *
 * markdown-it would otherwise mangle them — `$a_1*b_2$` turns into
 * emphasis, `$\{x\}$` loses its backslashes, comments vanish from the
 * document — so `obsidianSyntax.ts` hands them over verbatim and these
 * atoms keep the exact bytes in `raw`. Math is drawn (`mathView.ts`);
 * comments show as a monospace chip or a labelled box, and a double-click
 * turns them back into editable text (a chip again the next time the note
 * is opened).
 */
import { InputRule, Node, mergeAttributes } from "@tiptap/core";
import { DOMSerializer, type Node as PmNode, type Schema } from "@tiptap/pm/model";
import { Plugin, PluginKey, TextSelection } from "@tiptap/pm/state";
import { mathNodeView, openSelectedFormula } from "./mathView";
import { mathSpanEnd, type RawKind } from "./obsidianSyntax";
import type { SerializerState } from "./markdownSerializer";

const KIND_LABEL: Record<RawKind, string> = { math: "Math", comment: "Comment", html: "HTML comment" };

function kindOf(value: unknown): RawKind {
  return value === "comment" || value === "html" ? value : "math";
}

const rawAttributes = (kindAttr: string) => ({
  kind: {
    default: "math",
    parseHTML: (element: HTMLElement) => kindOf(element.getAttribute(kindAttr)),
    renderHTML: (attributes: Record<string, unknown>) => ({ [kindAttr]: kindOf(attributes.kind) }),
  },
  raw: {
    default: "",
    parseHTML: (element: HTMLElement) => element.getAttribute("data-raw") ?? "",
    renderHTML: (attributes: Record<string, unknown>) => ({ "data-raw": String(attributes.raw ?? "") }),
  },
});

/** Comments keep showing their source, as `renderHTML` describes them. */
function plainView(node: PmNode, tag: "span" | "div", attributes: Record<string, unknown>) {
  const spec = node.type.spec.toDOM?.(node);
  const dom = spec ? DOMSerializer.renderSpec(document, spec).dom : document.createElement(tag);
  if (dom instanceof HTMLElement && typeof attributes.class === "string") dom.classList.add(...attributes.class.split(" ").filter(Boolean));
  return { dom: dom as HTMLElement };
}

/** Inline math, `%%comments%%` and `<!-- comments -->`. */
export const RawInline = Node.create({
  name: "rawInline",
  group: "inline",
  inline: true,
  atom: true,
  selectable: true,
  draggable: false,

  addAttributes() {
    return rawAttributes("data-md-raw");
  },

  parseHTML() {
    return [{ tag: "span[data-md-raw]" }];
  },

  renderHTML({ node, HTMLAttributes }) {
    const kind = kindOf(node.attrs.kind);
    return [
      "span",
      mergeAttributes(HTMLAttributes, { class: `md-raw md-raw-${kind}`, title: `${KIND_LABEL[kind]} — double-click to edit`, contenteditable: "false" }),
      String(node.attrs.raw),
    ];
  },

  addNodeView() {
    return ({ node, editor, getPos, HTMLAttributes }) => (node.attrs.kind === "math" ? mathNodeView({ node, editor, getPos }, false) : plainView(node, "span", HTMLAttributes));
  },

  // `$x^2$` becomes a formula when the closing sign is typed.
  addInputRules() {
    return [
      new InputRule({
        find: /\$[^$\n]+\$$/,
        handler: ({ state, range, match }) => {
          const raw = match[0];
          if (mathSpanEnd(raw, 0) !== raw.length) return null;
          state.tr.replaceWith(range.from, range.to, this.type.create({ kind: "math", raw }));
          return undefined;
        },
      }),
    ];
  },

  addKeyboardShortcuts() {
    return { Enter: () => openSelectedFormula(this.editor) };
  },

  renderText({ node }) {
    return String(node.attrs.raw);
  },

  extendNodeSchema(extension) {
    return extension.name === "rawInline" ? { leafText: (node: PmNode) => String(node.attrs.raw) } : {};
  },

  addStorage() {
    return {
      markdown: {
        serialize(state: SerializerState, node: PmNode) {
          state.text(String(node.attrs.raw), false);
        },
        parse: {},
      },
    };
  },
});

/** `$$` math blocks, multi-line `%%` comments and HTML comment blocks. */
export const RawBlock = Node.create({
  name: "rawBlock",
  group: "block",
  atom: true,
  selectable: true,
  draggable: false,

  addAttributes() {
    return rawAttributes("data-md-raw-block");
  },

  parseHTML() {
    return [{ tag: "div[data-md-raw-block]" }];
  },

  renderHTML({ node, HTMLAttributes }) {
    const kind = kindOf(node.attrs.kind);
    return [
      "div",
      mergeAttributes(HTMLAttributes, { class: `md-raw-block md-raw-block-${kind}`, title: "Double-click to edit", contenteditable: "false" }),
      ["span", { class: "md-raw-block-label" }, KIND_LABEL[kind]],
      ["pre", { class: "md-raw-block-source" }, String(node.attrs.raw)],
    ];
  },

  addNodeView() {
    return ({ node, editor, getPos, HTMLAttributes }) => (node.attrs.kind === "math" ? mathNodeView({ node, editor, getPos }, true) : plainView(node, "div", HTMLAttributes));
  },

  renderText({ node }) {
    return String(node.attrs.raw);
  },

  extendNodeSchema(extension) {
    return extension.name === "rawBlock" ? { leafText: (node: PmNode) => String(node.attrs.raw) } : {};
  },

  addStorage() {
    return {
      markdown: {
        serialize(state: SerializerState, node: PmNode) {
          state.text(String(node.attrs.raw), false);
          state.closeBlock(node);
        },
        parse: {},
      },
    };
  },

  addProseMirrorPlugins() {
    return [editRawPlugin()];
  },
});

/** Inline content for source text: text with soft line breaks. */
export function sourceInline(schema: Schema, text: string): PmNode[] {
  const out: PmNode[] = [];
  text.split("\n").forEach((line, i) => {
    if (i > 0 && schema.nodes.hardBreak) out.push(schema.nodes.hardBreak.create({ soft: true }));
    if (line) out.push(schema.text(line));
  });
  return out;
}

/** Double-click on a raw atom (inline or block) → its source as editable text. */
function editRawPlugin(): Plugin {
  return new Plugin({
    key: new PluginKey("editRawSource"),
    props: {
      handleDoubleClickOn(view, _pos, node, nodePos, _event, direct) {
        if (!direct || !view.editable) return false;
        const { schema } = view.state;
        // Formulas open in place (see `mathView.ts`).
        if (node.attrs.kind === "math") return false;
        const raw = String(node.attrs.raw ?? "");
        let tr = view.state.tr;
        if (node.type.name === "rawInline") {
          tr = tr.replaceWith(nodePos, nodePos + node.nodeSize, sourceInline(schema, raw));
          tr.setSelection(TextSelection.create(tr.doc, nodePos + Math.min(raw.length, 1)));
        } else if (node.type.name === "rawBlock") {
          // Paragraphs split at blank lines, soft breaks inside.
          const paragraphs = raw.split(/\n[ \t]*\n/).map((part) => schema.nodes.paragraph.create(null, sourceInline(schema, part)));
          tr = tr.replaceWith(nodePos, nodePos + node.nodeSize, paragraphs);
          tr.setSelection(TextSelection.create(tr.doc, nodePos + 1));
        } else {
          return false;
        }
        view.dispatch(tr.scrollIntoView());
        return true;
      },
    },
  });
}
