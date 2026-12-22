/**
 * How formulas look and are changed in the note editor. A formula is a
 * `rawInline` / `rawBlock` atom that keeps its exact source (`$x^2$`); this
 * node view draws it with KaTeX. A click (or Enter on the selected formula)
 * opens the source in place, with the result below while typing.
 */
import type { Editor, NodeViewRendererProps } from "@tiptap/core";
import type { Node as PmNode } from "@tiptap/pm/model";
import { NodeSelection } from "@tiptap/pm/state";
import type { NodeView } from "@tiptap/pm/view";

type Katex = { renderToString: (tex: string, options: Record<string, unknown>) => string };
let katex: Katex | null = null;
let loading: Promise<Katex> | null = null;

/** KaTeX, loaded when the first formula appears. */
export function loadKatex(): Promise<Katex> {
  loading ??= import("katex").then((m) => (katex = m.default as unknown as Katex));
  return loading;
}

/** The TeX between the dollar signs. */
export function texOf(raw: string): { tex: string; display: boolean } {
  const display = raw.startsWith("$$");
  const cut = display ? 2 : 1;
  return { tex: raw.slice(cut, raw.length - cut).trim(), display };
}

/** Put TeX back between dollar signs, the way the formula was written. */
export function rawOf(tex: string, display: boolean, block: boolean): string {
  const clean = tex.trim();
  if (block) return `$$\n${clean}\n$$`;
  return display ? `$$${clean}$$` : `$${clean.replace(/\s*\n\s*/g, " ")}$`;
}

/** Draw `tex` into `target`; what KaTeX cannot read stays readable as source. */
export function drawFormula(target: HTMLElement, tex: string, display: boolean): void {
  const draw = (k: Katex) => {
    try {
      target.innerHTML = k.renderToString(tex, { displayMode: display, throwOnError: true, trust: false, strict: "ignore" });
      target.classList.remove("is-wrong");
      target.removeAttribute("title");
    } catch (e) {
      target.textContent = tex;
      target.classList.add("is-wrong");
      target.title = e instanceof Error ? e.message.replace(/^KaTeX parse error: /, "") : String(e);
    }
  };
  if (katex) return draw(katex);
  target.textContent = tex;
  void loadKatex().then(draw, () => undefined);
}

/** Node view of one formula; `null` for the other raw kinds (comments). */
export function mathNodeView({ node, editor, getPos }: Pick<NodeViewRendererProps, "node" | "getPos"> & { editor: Editor }, block: boolean): NodeView {
  let current: PmNode = node;
  const dom = document.createElement(block ? "div" : "span");
  dom.className = block ? "md-math md-math-block" : "md-math";
  dom.contentEditable = "false";
  const picture = document.createElement("span");
  picture.className = "md-math-picture";
  dom.append(picture);
  let field: HTMLTextAreaElement | null = null;

  const show = () => {
    const { tex, display } = texOf(String(current.attrs.raw));
    dom.setAttribute("aria-label", `Formula ${tex}`);
    // `$$…$$` within a paragraph gets a line of its own as well.
    dom.classList.toggle("is-display", display || block);
    drawFormula(picture, tex || "\\square", display || block);
  };

  const close = (save: boolean) => {
    if (!field) return;
    const tex = field.value;
    field.remove();
    field = null;
    dom.classList.remove("is-open");
    const at = getPos();
    if (at === undefined) return;
    const { state, dispatch } = editor.view;
    const { display } = texOf(String(current.attrs.raw));
    const raw = rawOf(tex, display, block);
    if (save && !tex.trim()) dispatch(state.tr.delete(at, at + current.nodeSize));
    else if (save && raw !== current.attrs.raw) dispatch(state.tr.setNodeMarkup(at, undefined, { ...current.attrs, raw }));
    else show();
  };

  const open = () => {
    if (field || !editor.isEditable) return;
    const { tex, display } = texOf(String(current.attrs.raw));
    field = document.createElement("textarea");
    field.className = "md-math-source";
    field.value = tex;
    field.rows = Math.max(block ? 2 : 1, tex.split("\n").length);
    field.spellcheck = false;
    field.placeholder = "\\frac{a}{b}";
    field.setAttribute("aria-label", "Formula in TeX");
    field.addEventListener("input", () => drawFormula(picture, field?.value.trim() || "\\square", display || block));
    field.addEventListener("blur", () => close(true));
    field.addEventListener("keydown", (e) => {
      e.stopPropagation();
      if (e.key === "Escape" || (e.key === "Enter" && !e.shiftKey)) {
        e.preventDefault();
        const at = getPos();
        close(e.key === "Enter");
        // Go on writing behind the formula.
        if (at !== undefined) editor.chain().focus().setTextSelection(Math.min(at + 1, editor.state.doc.content.size)).run();
      }
    });
    dom.classList.add("is-open");
    dom.prepend(field);
    field.focus();
  };

  picture.addEventListener("click", open);
  show();
  // A formula that was just inserted is empty: write it right away.
  if (!texOf(String(node.attrs.raw)).tex) window.setTimeout(open, 0);

  return {
    dom,
    update: (next) => {
      if (next.type !== current.type || next.attrs.kind !== current.attrs.kind) return false;
      current = next;
      if (!field) show();
      return true;
    },
    selectNode: () => {
      dom.classList.add("ProseMirror-selectednode");
    },
    deselectNode: () => dom.classList.remove("ProseMirror-selectednode"),
    stopEvent: (e) => field !== null && e.target === field,
    ignoreMutation: () => true,
  };
}

/** Enter on a selected formula opens it. */
export function openSelectedFormula(editor: Editor): boolean {
  const { selection } = editor.state;
  if (!(selection instanceof NodeSelection) || !/^raw(Inline|Block)$/.test(selection.node.type.name) || selection.node.attrs.kind !== "math") return false;
  const dom = editor.view.nodeDOM(selection.from);
  if (!(dom instanceof HTMLElement)) return false;
  dom.querySelector<HTMLElement>(".md-math-picture")?.click();
  return true;
}
