import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { mockInvoke, resetMockState, setMockLatency } from "../lib/mock/backend";

vi.mock("../lib/ipc/core", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/ipc/core")>()),
  call: (command: string, args?: Record<string, unknown>) => mockInvoke(command, args ?? {}),
}));

const { AetherNotes, answerFileName } = await import("./AetherNotes");
const { useAetherStore } = await import("../lib/store");
const { useToastStore } = await import("../ui");

const titles = async () => (await mockInvoke<{ title: string }[]>("cmd_get_aether_notes", {})).map((n) => n.title);

beforeEach(() => {
  setMockLatency(0);
  resetMockState();
  useToastStore.getState().clear();
  useAetherStore.setState({ aetherNotes: [], view: "aether_notes" as never, selectedNotePath: null });
});

describe("Saved answers", () => {
  it("searches, deletes with undo", async () => {
    render(<AetherNotes />);
    await screen.findByRole("heading", { name: "Summary: Masterarbeit status" });
    fireEvent.change(screen.getByRole("searchbox", { name: "Search answers" }), { target: { value: "ollama" } });
    expect(await screen.findByRole("heading", { name: "Ollama model comparison" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Delete answer" }));
    await waitFor(() => expect(useToastStore.getState().toasts).toHaveLength(1));
    expect(await titles()).not.toContain("Ollama model comparison");
    useToastStore.getState().toasts[0].action!.onClick();
    await waitFor(async () => expect(await titles()).toContain("Ollama model comparison"));
  });

  it("turns an answer into a note and opens it", async () => {
    render(<AetherNotes />);
    fireEvent.click(await screen.findByRole("button", { name: "Make a note" }));
    await waitFor(() => expect(useAetherStore.getState().view).toBe("editor"));
    expect(useAetherStore.getState().selectedNotePath).toMatch(/Summary Masterarbeit status\.md$/);
  });

  it("makes safe file names", () => {
    expect(answerFileName("a/b: c?")).toBe("a b c");
    expect(answerFileName("...")).toBe("Saved answer");
  });
});
