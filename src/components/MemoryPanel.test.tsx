import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { mockInvoke, resetMockState, setMockLatency } from "../lib/mock/backend";

vi.mock("../lib/ipc/core", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/ipc/core")>()),
  call: (command: string, args?: Record<string, unknown>) => mockInvoke(command, args ?? {}),
}));

const { MemoryPanel } = await import("./MemoryPanel");
const { useToastStore } = await import("../ui");

const FACT = "Moves to Berlin-Friedrichshain next month";
const facts = async () => (await mockInvoke<{ fact: string }[]>("cmd_get_memory_facts", {})).map((f) => f.fact);

beforeEach(() => {
  setMockLatency(0);
  resetMockState();
  useToastStore.getState().clear();
});

describe("MemoryPanel", () => {
  it("edits a fact in place", async () => {
    render(<MemoryPanel />);
    fireEvent.doubleClick(await screen.findByText(FACT));
    const input = screen.getByRole("textbox", { name: "Edit fact" });
    fireEvent.change(input, { target: { value: "Lives in Berlin" } });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(async () => expect(await facts()).toContain("Lives in Berlin"));
    await waitFor(async () => expect(await facts()).not.toContain(FACT));
  });

  it("brings a forgotten fact back with Undo", async () => {
    render(<MemoryPanel />);
    await screen.findByText(FACT);
    const row = screen.getByText(FACT).closest(".ui-list-row") as HTMLElement;
    fireEvent.click(row.querySelector('[aria-label="Forget this"]') as HTMLElement);
    await waitFor(() => expect(useToastStore.getState().toasts).toHaveLength(1));
    expect(await facts()).not.toContain(FACT);
    useToastStore.getState().toasts[0].action!.onClick();
    await waitFor(async () => expect(await facts()).toContain(FACT));
  });
});
