import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { resetMockState, setMockLatency } from "../lib/mock/backend";
import { MOCK_PROJECTS_ROOT } from "../lib/mock/fixtures/workspace";
import { ideReadFile } from "../lib/ipc";
import { useIdeStore } from "../lib/ideStore";
import { ConfirmHost } from "../ui";
import { useToastStore } from "../ui/Toast";
import { IdeFileTree } from "./IdeFileTree";

const ROOT = `${MOCK_PROJECTS_ROOT}/aether-demo-app`;
const onOpenFile = vi.fn();

beforeEach(() => {
  vi.stubEnv("VITE_AETHER_MOCK", "1");
  setMockLatency(0);
  resetMockState();
  onOpenFile.mockClear();
  useIdeStore.setState({ rootPath: ROOT, tabs: [], activePath: null });
  useToastStore.getState().clear();
  render(
    <>
      <IdeFileTree rootPath={ROOT} activePath={null} onOpenFile={onOpenFile} />
      <ConfirmHost />
    </>
  );
});

const tree = () => screen.getByRole("tree", { name: "Project files" });
const row = (name: string) => within(tree()).findByRole("treeitem", { name });
const press = (key: string) => fireEvent.keyDown(tree(), { key });
const type = async (label: string, text: string) => {
  const field = await screen.findByRole("textbox", { name: label });
  fireEvent.change(field, { target: { value: text } });
  fireEvent.keyDown(field, { key: "Enter" });
};

describe("IdeFileTree", () => {
  it("walks the tree with the keyboard", async () => {
    await row("src");
    press("ArrowDown");
    const first = within(tree()).getAllByRole("treeitem")[0];
    expect(first).toHaveAttribute("aria-selected", "true");
    fireEvent.click(await row("src"));
    expect(await row("src")).toHaveAttribute("aria-expanded", "true");
    press("ArrowRight");
    press("End");
    press("Home");
    press("ArrowLeft");
    fireEvent.click(await row("README.md"));
    expect(onOpenFile).toHaveBeenLastCalledWith(`${ROOT}/README.md`);
    onOpenFile.mockClear();
    press("Enter");
    expect(onOpenFile).toHaveBeenCalledWith(`${ROOT}/README.md`);
  });

  it("creates files, with the folders on the way", async () => {
    await row("src");
    fireEvent.click(screen.getByRole("button", { name: "New file" }));
    await type("Name of the new file", "docs/guide/start.md");
    await row("start.md");
    expect(onOpenFile).toHaveBeenCalledWith(`${ROOT}/docs/guide/start.md`);
    await expect(ideReadFile(`${ROOT}/docs/guide/start.md`)).resolves.toBe("");
    // Escape makes nothing.
    fireEvent.click(screen.getByRole("button", { name: "New folder" }));
    const field = await screen.findByRole("textbox", { name: "Name of the new folder" });
    fireEvent.change(field, { target: { value: "never" } });
    fireEvent.keyDown(field, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("textbox")).toBeNull());
    expect(within(tree()).queryByRole("treeitem", { name: "never" })).toBeNull();
  });

  it("renames and keeps the open file open", async () => {
    useIdeStore.getState().openFile(`${ROOT}/README.md`, "x");
    fireEvent.click(await row("README.md"));
    press("F2");
    await type("New name for README.md", "LIESMICH.md");
    await row("LIESMICH.md");
    expect(useIdeStore.getState()).toMatchObject({ activePath: `${ROOT}/LIESMICH.md`, tabs: [{ name: "LIESMICH.md" }] });
    // A taken name changes nothing and says so.
    press("F2");
    await type("New name for LIESMICH.md", "src");
    await waitFor(() => expect(useToastStore.getState().toasts.map((t) => t.description)).toContain("“src” is already there."));
  });

  it("asks before it throws a folder away and closes its files", async () => {
    fireEvent.click(await row("src"));
    await waitFor(() => expect(within(tree()).getAllByRole("treeitem").filter((r) => r.getAttribute("aria-level") === "2").length).toBeGreaterThan(0));
    useIdeStore.getState().openFile(`${ROOT}/src/x.ts`, "x");
    useIdeStore.getState().updateContent(`${ROOT}/src/x.ts`, "y");
    fireEvent.contextMenu(await row("src"));
    fireEvent.click(await screen.findByRole("menuitem", { name: /Move to trash/ }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/changes that are not saved/)).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "Move to trash" }));
    await waitFor(() => expect(within(tree()).queryByRole("treeitem", { name: "src" })).toBeNull());
    expect(useIdeStore.getState().tabs).toEqual([]);
  });
});
