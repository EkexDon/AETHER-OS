import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";

vi.mock("../../lib/ipc/core", async (importOriginal) => {
  const mock = await import("../../lib/mock/backend");
  return {
    ...(await importOriginal<typeof import("../../lib/ipc/core")>()),
    call: (command: string, args?: Record<string, unknown>) => mock.mockInvoke(command, args ?? {}),
  };
});

import { VaultSidebar } from "../VaultSidebar";
import { FilesHost } from "./FilesHost";
import { resetMockState, setMockLatency } from "../../lib/mock/backend";
import { mockVault } from "../../lib/mock/vaultStore";
import { getVaultNotes } from "../../lib/ipc";
import { useFilesStore } from "../../lib/files/store";
import { useAetherStore } from "../../lib/store";

const abs = (rel: string) => `${mockVault.root}/${rel}`;

beforeEach(async () => {
  resetMockState();
  setMockLatency(0);
  mockVault.create("zz/Target", "");
  useFilesStore.setState({ folders: [], expanded: new Set(), renaming: null, dialog: null });
  useAetherStore.setState({ vaultPath: mockVault.root, vaultNotes: await getVaultNotes(), selectedNotePath: null });
});

function setup() {
  render(
    <>
      <VaultSidebar />
      <FilesHost />
    </>
  );
  const tree = screen.getByRole("tree", { name: "Notes" });
  fireEvent.click(within(tree).getByText("zz"));
  return { tree, row: () => within(tree).getByText("Target").closest<HTMLElement>("[role=treeitem]")! };
}

describe("file actions in the sidebar", () => {
  it("renames inline with F2", async () => {
    const { row } = setup();
    fireEvent.keyDown(row(), { key: "F2" });
    const input = screen.getByRole("textbox", { name: "New name for Target" });
    fireEvent.change(input, { target: { value: "Renamed" } });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(mockVault.hasFile(abs("zz/Renamed.md"))).toBe(true));
  });

  it("opens the menu with Shift+F10 and moves to the trash", async () => {
    const { row } = setup();
    fireEvent.keyDown(row(), { key: "F10", shiftKey: true });
    const menu = screen.getByRole("menu", { name: "Actions for Target" });
    expect(within(menu).getAllByRole("menuitem")).toHaveLength(7);
    fireEvent.click(within(menu).getByRole("menuitem", { name: /Move to trash/ }));
    await waitFor(() => expect(mockVault.hasFile(abs("zz/Target.md"))).toBe(false));
    // The now empty folder stays in the tree.
    await waitFor(() => expect(screen.getByText("zz")).toBeInTheDocument());

    fireEvent.click(screen.getByRole("button", { name: "Trash" }));
    const dialog = await screen.findByRole("dialog", { name: "Trash" });
    fireEvent.click(await within(dialog).findByRole("button", { name: "Restore zz/Target.md" }));
    await waitFor(() => expect(mockVault.hasFile(abs("zz/Target.md"))).toBe(true));
  });

  it("moves a note through the filterable folder dialog", async () => {
    mockVault.create("archive/a", "");
    useAetherStore.setState({ vaultNotes: await getVaultNotes() });
    const { row } = setup();
    fireEvent.click(within(row()).getByRole("button", { name: "Actions for Target" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Move to…" }));
    const filter = await screen.findByRole("searchbox", { name: "Filter folders" });
    fireEvent.change(filter, { target: { value: "arch" } });
    await waitFor(() => expect(screen.getAllByRole("option")).toHaveLength(1));
    fireEvent.keyDown(filter, { key: "Enter" });
    await waitFor(() => expect(mockVault.hasFile(abs("archive/Target.md"))).toBe(true));
  });
});
