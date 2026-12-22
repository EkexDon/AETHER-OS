import { beforeEach, describe, expect, it, vi } from "vitest";
import { Editor } from "@tiptap/core";

const intelComplete = vi.hoisted(() => vi.fn());
vi.mock("../ipc", async (original) => ({ ...(await original<typeof import("../ipc")>()), intelComplete }));

import { noteEditorExtensions } from "../editor/extensions";
import { cleanAnswer } from "./clean";
import { setActiveNoteEditor } from "./editorBridge";
import { buildPrompt } from "./prompts";
import { useWritingStore } from "./store";

describe("cleanAnswer", () => {
  it("strips fences, preambles and reasoning", () => {
    expect(cleanAnswer("```markdown\n- a\n- b\n```")).toBe("- a\n- b");
    expect(cleanAnswer("<think>hm</think>\nSure! Here is the improved text:\n\nHallo Welt.")).toBe("Hallo Welt.");
    expect(cleanAnswer("Hier ist die Übersetzung:\n\nGuten Tag")).toBe("Guten Tag");
  });

  it("keeps text that only looks similar", () => {
    expect(cleanAnswer("Sure, we can do that tomorrow.")).toBe("Sure, we can do that tomorrow.");
    expect(cleanAnswer("```js\nlet a;\n```")).toBe("```js\nlet a;\n```");
    expect(cleanAnswer("```\nx\n```", "```\ny\n```")).toBe("```\nx\n```");
    expect(cleanAnswer("Text\n\n```\ncode\n```")).toBe("Text\n\n```\ncode\n```");
  });
});

describe("buildPrompt", () => {
  it("keeps the language except when translating", () => {
    expect(buildPrompt("improve", "x").system).toContain("Keep the language");
    const translate = buildPrompt("translate", "x", "Turkish").system;
    expect(translate).toContain("Translate the text into Turkish");
    expect(translate).not.toContain("Keep the language");
    expect(buildPrompt("custom", "x", "cost $& more").system).toContain("cost $& more");
  });
});

describe("writing store", () => {
  let editor: Editor;
  beforeEach(() => {
    editor = new Editor({ extensions: noteEditorExtensions(), content: "Hallo Welt" });
    editor.commands.selectAll();
    setActiveNoteEditor({ editor, path: "/v/a.md", markdown: () => "", frontmatter: () => null, setFrontmatter: () => {} });
    useWritingStore.setState({ session: null, menuOpen: false });
  });

  it("ignores an answer that arrives after cancelling", async () => {
    let resolve!: (value: string) => void;
    intelComplete.mockReturnValue(new Promise<string>((r) => (resolve = r)));
    const running = useWritingStore.getState().start("improve");
    expect(useWritingStore.getState().session?.status).toBe("loading");
    useWritingStore.getState().discard();
    resolve("late");
    await running;
    expect(useWritingStore.getState().session).toBeNull();
  });

  it("reports failures and succeeds on retry", async () => {
    intelComplete.mockRejectedValueOnce("Ollama is offline").mockResolvedValueOnce("Hallo, Welt!");
    await useWritingStore.getState().start("fix");
    expect(useWritingStore.getState().session).toMatchObject({ status: "error", error: "Ollama is offline" });
    await useWritingStore.getState().retry();
    expect(useWritingStore.getState().session).toMatchObject({ status: "done", result: "Hallo, Welt!" });
  });
});
