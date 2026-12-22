import { describe, expect, it, vi } from "vitest";
import { Editor } from "@tiptap/core";
import { noteEditorExtensions } from "../editor/extensions";
import { bodyToSave, loadBody } from "../editor/noteBody";
import { setActiveNoteEditor } from "../writing/editorBridge";
import { insertTemplate, noteAsTemplate } from "./apply";
import starter from "./starters/meeting.md?raw";

describe("insertTemplate", () => {
  it("inserts real tasks, takes over properties and puts the caret at {{cursor}}", () => {
    const editor = new Editor({ extensions: noteEditorExtensions() });
    const base = loadBody(editor, "");
    const setFrontmatter = vi.fn();
    setActiveNoteEditor({ editor, path: "/v/Sync Büro.md", markdown: () => "", frontmatter: () => null, setFrontmatter });
    expect(insertTemplate(starter, new Date(2027, 0, 1, 10, 0))).toEqual({ droppedProperties: false });
    expect(setFrontmatter).toHaveBeenCalledWith(expect.stringContaining("date: 2027-01-01"));
    editor.commands.insertContent("Ship it");
    const body = bodyToSave(editor, base);
    expect(body).toContain("# Sync Büro");
    expect(body).toMatch(/## Goal\n\nShip it\n/);
    expect(body).toContain("- [ ] Send the summary");
    expect(body).not.toContain("\uE000");
    editor.destroy();
  });

  it("turns the note's title heading into {{title}}", () => {
    expect(noteAsTemplate("# Kickoff\n\n## Kickoff notes\n", "/v/Kickoff.md")).toBe("# {{title}}\n\n## Kickoff notes\n");
  });
});
