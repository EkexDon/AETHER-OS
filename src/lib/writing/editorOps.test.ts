import { afterEach, describe, expect, it } from "vitest";
import { Editor } from "@tiptap/core";
import { noteEditorExtensions } from "../editor/extensions";
import { bodyToSave, loadBody } from "../editor/noteBody";
import type { SourceBase } from "../editor/sourceMerge";
import { captureTarget, insertAtCaret, insertBelow, placeCaretInBody, replaceTarget, targetMatches } from "./editorOps";

const BODY = `# Büro

Erste   Zeile mit zwei Fehlern über [[Große Pläne|Pläne]] heute.
* stays with its own bullet

Zwischentext.

- Äpfel kaufen
- [[Müller]] anrufen
- Ölwechsel

Ende 🎉
`;

let editor: Editor;
let base: SourceBase;

function open(body = BODY) {
  editor = new Editor({ extensions: noteEditorExtensions() });
  base = loadBody(editor, body);
}
afterEach(() => editor.destroy());

const saved = () => bodyToSave(editor, base);

/** Position of `needle` in the document (start or end of it). */
function at(needle: string, end = false): number {
  let found = -1;
  editor.state.doc.descendants((node, pos) => {
    const i = found < 0 && node.isText ? node.text!.indexOf(needle) : -1;
    if (i >= 0) found = pos + i + (end ? needle.length : 0);
  });
  if (found < 0) throw new Error(`not in document: ${needle}`);
  return found;
}
const select = (from: string, to: string) => editor.commands.setTextSelection({ from: at(from), to: at(to, true) });

describe("replacing a selection", () => {
  it("changes only the selected words inside a paragraph, keeping the rest byte for byte", () => {
    open();
    select("mit zwei", "Fehlern");
    const target = captureTarget(editor);
    expect(target).toMatchObject({ kind: "inline", markdown: "mit zwei Fehlern" });
    replaceTarget(editor, target, "ohne [[Fehler]] – schön");
    expect(saved()).toBe(BODY.replace("Erste   Zeile mit zwei Fehlern", "Erste   Zeile ohne [[Fehler]] – schön"));
    expect(editor.getJSON().content![1].content!.some((n) => n.type === "wikiLink")).toBe(true);
    editor.commands.undo();
    expect(saved()).toBe(BODY);
  });

  it("rewrites whole list items when the selection runs across them", () => {
    open();
    editor.commands.setTextSelection({ from: at("kaufen"), to: at(" anrufen", true) });
    const target = captureTarget(editor);
    expect(target.kind).toBe("blocks");
    expect(target.markdown).toBe("- Äpfel kaufen\n- [[Müller]] anrufen");
    replaceTarget(editor, target, "- Birnen kaufen\n- [[Müller]] zurückrufen");
    expect(saved()).toBe(BODY.replace("Äpfel kaufen", "Birnen kaufen").replace("anrufen", "zurückrufen"));
  });

  it("turns some list items into real tasks and splits the list around them", () => {
    open();
    editor.commands.setTextSelection({ from: at("Äpfel"), to: at(" anrufen", true) });
    replaceTarget(editor, captureTarget(editor), "- [ ] Äpfel kaufen\n- [ ] [[Müller]] anrufen");
    expect(saved()).toContain("- [ ] Äpfel kaufen\n- [ ] [[Müller]] anrufen\n");
    expect(saved()).toContain("- Ölwechsel");
    expect(editor.getJSON().content!.map((n) => n.type)).toContain("taskList");
    editor.commands.undo();
    expect(saved()).toBe(BODY);
  });

  it("notices that the text changed meanwhile", () => {
    open();
    select("Zwischentext", "Zwischentext");
    const target = captureTarget(editor);
    expect(targetMatches(editor, target)).toBe(true);
    editor.commands.insertContentAt(at("Zwischentext") + 3, "x");
    expect(targetMatches(editor, target)).toBe(false);
  });
});

describe("inserting", () => {
  it("adds below the selected block without touching it", () => {
    open();
    select("Zwischentext", "Zwischentext");
    insertBelow(editor, "Neuer Absatz mit [[Link]].", captureTarget(editor).to);
    expect(saved()).toBe(BODY.replace("Zwischentext.\n", "Zwischentext.\n\nNeuer Absatz mit [[Link]].\n"));
  });

  it("continues a sentence at the caret with a space", () => {
    open("Heute ist\n");
    editor.commands.setTextSelection(at("ist", true));
    expect(captureTarget(editor)).toMatchObject({ kind: "caret", markdown: "Heute ist" });
    insertAtCaret(editor, "Dienstag.");
    expect(saved()).toBe("Heute ist Dienstag.\n");
  });

  it("puts the caret where {{cursor}} was, also on an empty line", () => {
    const body = "## Goal\n\n\n\n## Notes\n\nText: here\n";
    open(body);
    placeCaretInBody(editor, body, body.indexOf("\n\n") + 2);
    expect(saved()).toBe(body);
    editor.commands.insertContent("typed");
    expect(saved()).toMatch(/## Goal\n\ntyped\n+## Notes/);
    placeCaretInBody(editor, saved(), saved().indexOf("here"));
    editor.commands.insertContent("right ");
    expect(saved()).toContain("Text: right here");
  });
});
