import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

const ipc = vi.hoisted(() => ({
  createNote: vi.fn(),
  getVaultNotes: vi.fn(),
  listTemplates: vi.fn(),
  readTemplate: vi.fn(),
  installStarterTemplates: vi.fn(),
}));
vi.mock("../lib/ipc", async (original) => ({ ...(await original<typeof import("../lib/ipc")>()), ...ipc }));

import { NewNoteDialog } from "./NewNoteDialog";
import { useTemplatesStore } from "../lib/templatesStore";
import { takePendingCursor } from "../lib/writing/editorBridge";

beforeEach(() => {
  vi.clearAllMocks();
  ipc.createNote.mockResolvedValue("/v/a/Kickoff.md");
  ipc.getVaultNotes.mockResolvedValue([]);
  ipc.listTemplates.mockResolvedValue([{ path: "Templates/Meeting.md", name: "Meeting" }]);
  ipc.readTemplate.mockResolvedValue("# {{title}}\n\n{{cursor}}\n");
});

describe("NewNoteDialog", () => {
  it("creates a plain note when no template is picked", async () => {
    render(<NewNoteDialog open onClose={() => {}} />);
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Idea" } });
    fireEvent.click(screen.getByRole("button", { name: "Create note" }));
    await waitFor(() => expect(ipc.createNote).toHaveBeenCalledWith("Idea", "# Idea\n\n"));
  });

  it("previews the template and creates the note from it", async () => {
    useTemplatesStore.setState({ fromTemplate: true });
    render(<NewNoteDialog open onClose={() => {}} />);
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "a/Kickoff" } });
    await waitFor(() => expect(screen.getByLabelText("Template preview").textContent).toContain("# Kickoff"));
    fireEvent.click(screen.getByRole("button", { name: "Create note" }));
    await waitFor(() => expect(ipc.createNote).toHaveBeenCalledWith("a/Kickoff", "# Kickoff\n\n\n"));
    await waitFor(() => expect(takePendingCursor("/v/a/Kickoff.md")).toBe(11));
  });
});
