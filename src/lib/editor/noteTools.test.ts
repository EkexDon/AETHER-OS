import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Editor } from "@tiptap/core";
import { resetMockState, setMockLatency } from "../mock/backend";
import { readVaultAsset } from "../ipc";
import { attachable, attachmentName, insertFiles } from "./attachments";
import { BLOCK_ITEMS, blockItems, insertBlock } from "./blockMenu";
import { codeSpans } from "./codeHighlight";
import { noteEditorExtensions } from "./extensions";
import { loadKatex, rawOf, texOf } from "./mathView";

let editor: Editor;
const markdown = () => (editor.storage as unknown as { markdown: { getMarkdown: () => string } }).markdown.getMarkdown().trim();
const type = (text: string) => {
  for (const ch of text) {
    const { from, to } = editor.state.selection;
    if (!editor.view.someProp("handleTextInput", (f) => f(editor.view, from, to, ch, () => editor.state.tr.insertText(ch)))) editor.commands.insertContent({ type: "text", text: ch });
  }
};

beforeEach(async () => {
  vi.stubEnv("VITE_AETHER_MOCK", "1");
  setMockLatency(0);
  resetMockState();
  await loadKatex();
  const element = document.createElement("div");
  document.body.append(element);
  editor = new Editor({ element, extensions: noteEditorExtensions(), content: "" });
});

afterEach(() => {
  editor.destroy();
  document.body.innerHTML = "";
  vi.unstubAllEnvs();
});

describe("formulas", () => {
  it("are drawn, and saved as they were written", () => {
    editor.commands.setContent("Euler: $e^{i\\pi} + 1 = 0$\n\n$$\n\\frac{1}{2}\n$$");
    expect(editor.view.dom.querySelectorAll(".md-math .katex")).toHaveLength(2);
    expect(markdown()).toBe("Euler: $e^{i\\pi} + 1 = 0$\n\n$$\n\\frac{1}{2}\n$$");
  });

  it("appear when the closing sign is typed, prices do not", () => {
    type("so $x^2$ and costs $5 and $10");
    expect(editor.view.dom.querySelectorAll(".md-math")).toHaveLength(1);
    expect(markdown()).toContain("so $x^2$ and costs");
  });

  it("open in place and take a change", () => {
    editor.commands.setContent("$a$ b");
    editor.view.dom.querySelector<HTMLElement>(".md-math-picture")!.click();
    const field = editor.view.dom.querySelector<HTMLTextAreaElement>(".md-math-source")!;
    expect(field.value).toBe("a");
    field.value = "\\sqrt{2}";
    field.dispatchEvent(new Event("input"));
    field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" }));
    expect(markdown()).toBe("$\\sqrt{2}$ b");
    // Emptied, it goes away.
    editor.view.dom.querySelector<HTMLElement>(".md-math-picture")!.click();
    const again = editor.view.dom.querySelector<HTMLTextAreaElement>(".md-math-source")!;
    again.value = " ";
    again.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" }));
    expect(markdown()).toBe("b");
  });

  it("show what is wrong instead of breaking", () => {
    editor.commands.setContent("$\\frac{1$");
    expect(editor.view.dom.querySelector(".md-math .is-wrong")).toHaveAttribute("title");
    expect(markdown()).toBe("$\\frac{1$");
  });

  it("know their source", () => {
    expect([texOf("$a$"), texOf("$$\na\n$$")]).toEqual([{ tex: "a", display: false }, { tex: "a", display: true }]);
    expect([rawOf("a\nb", false, false), rawOf("a", true, false), rawOf("a", true, true)]).toEqual(["$a b$", "$$a$$", "$$\na\n$$"]);
  });
});

describe("code", () => {
  it("gets colors for known languages only and keeps its text", () => {
    expect(codeSpans("def f():\n  return 1", "python").map((s) => s.className)).toContain("hljs-keyword");
    expect(codeSpans("def f()", "")).toEqual([]);
    expect(codeSpans("def f()", "klingon")).toEqual([]);
    editor.commands.setContent("```python\ndef f():\n  return 1\n```");
    expect(editor.view.dom.querySelector("pre .hljs-keyword")).toHaveTextContent("def");
    expect(markdown()).toBe("```python\ndef f():\n  return 1\n```");
  });
});

describe("the / menu", () => {
  const ids = (query: string) => blockItems(query).map((i) => i.id);

  it("finds by name, sign and in German; languages only when asked for", () => {
    expect(ids("")).not.toContain("code-python");
    expect(ids("tab")[0]).toBe("table");
    expect(ids("formel")[0]).toBe("formula");
    expect(ids("python")[0]).toBe("code-python");
    expect(ids("überschrift")).toEqual(expect.arrayContaining(["h1", "h2", "h3"]));
    expect(ids("zzz")).toEqual([]);
  });

  it.each([
    ["todo", "- [ ]"],
    ["h2", "##"],
    ["code-python", "```python"],
    ["table", "| --- |"],
    ["note", "> [!note]"],
    ["divider", "---"],
  ])("inserts %s", (id, expected) => {
    editor.commands.setContent("");
    editor.commands.insertContent("/x");
    const { to } = editor.state.selection;
    insertBlock(editor, { from: to - 2, to }, BLOCK_ITEMS.find((i) => i.id === id)!);
    expect(markdown()).toContain(expected);
    expect(markdown()).not.toContain("/x");
  });
});

describe("attachments", () => {
  const file = (name: string, mime: string, text = "x") => new File([text], name, { type: mime });

  it("names screenshots by time and leaves other names", () => {
    const now = new Date(2026, 11, 22, 9, 5, 7);
    expect(attachmentName(file("image.png", "image/png"), now)).toBe("Picture 2026-12-22 09.05.07.png");
    expect(attachmentName(file("Tafel.jpg", "image/jpeg"), now)).toBe("Tafel.jpg");
    expect(attachable([file("a.png", "image/png"), file("a.zip", "application/zip")]).map((f) => f.name)).toEqual(["a.png"]);
  });

  it("puts files next to the notes and into the text", async () => {
    editor.commands.setContent("before after");
    await insertFiles(editor, [file("Tafel.png", "image/png", "1"), file("Tafel.png", "image/png", "2")], 8);
    expect(markdown()).toBe("before ![[Tafel.png]]![[Tafel 2.png]]after");
    expect((await readVaultAsset("attachments/Tafel 2.png")).data_base64).toBe(btoa("2"));
  });
});
