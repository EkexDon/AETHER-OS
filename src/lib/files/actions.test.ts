import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../ipc/core", async (importOriginal) => {
  const mock = await import("../mock/backend");
  return {
    ...(await importOriginal<typeof import("../ipc/core")>()),
    call: (command: string, args?: Record<string, unknown>) => mock.mockInvoke(command, args ?? {}),
  };
});

import { resetMockState, setMockLatency } from "../mock/backend";
import { mockVault } from "../mock/vaultStore";
import { getVaultNotes } from "../ipc";
import { filesListFolders, filesListTrash } from "../ipc/files";
import { findPin, usePinsStore } from "../pinsStore";
import { useAetherStore } from "../store";
import { changeSummary, createFolder, moveItem, renameItem, restoreItem, trashItem, wikilinkFor } from "./actions";
import { nameProblem } from "./paths";

const root = () => mockVault.root!;
const abs = (rel: string) => `${root()}/${rel}`;
const state = () => useAetherStore.getState();

beforeEach(async () => {
  resetMockState();
  setMockLatency(0);
  mockVault.create("work/Old", "# Old\n");
  mockVault.create("index", "[[Old]] [[Old|alias]] `[[Old]]` [x](work/Old.md)\n");
  useAetherStore.setState({
    vaultPath: root(),
    vaultNotes: await getVaultNotes(),
    openNoteTabs: [abs("index.md"), abs("work/Old.md")],
    selectedNotePath: abs("work/Old.md"),
    noteDirty: false,
  });
  usePinsStore.getState().replaceAll([]);
  usePinsStore.getState().addPin({ kind: "note", ref: abs("work/Old.md"), label: "Old" });
});

describe("renameItem", () => {
  it("rewrites links and lets tabs, selection, pins and the note list follow", async () => {
    const change = await renameItem(abs("work/Old.md"), "New");
    expect(mockVault.read(abs("index.md"))).toBe("[[New]] [[New|alias]] `[[Old]]` [x](work/New.md)\n");
    expect(change.updated_links).toBe(3);
    expect(state().openNoteTabs).toEqual([abs("index.md"), abs("work/New.md")]);
    expect(state().selectedNotePath).toBe(abs("work/New.md"));
    expect(state().vaultNotes.map((n) => n.name)).toContain("New");
    expect(findPin(usePinsStore.getState().groups, "note", abs("work/New.md"))?.label).toBe("New");
  });

  it("waits for unsaved edits before touching the file", async () => {
    useAetherStore.setState({ noteDirty: true });
    const done = renameItem(abs("work/Old.md"), "New");
    await new Promise((r) => setTimeout(r, 30));
    expect(mockVault.hasFile(abs("work/Old.md"))).toBe(true);
    useAetherStore.setState({ noteDirty: false });
    await done;
    expect(mockVault.hasFile(abs("work/New.md"))).toBe(true);
  });

  it("keeps the note open and unchanged when the name is taken", async () => {
    mockVault.create("work/Taken", "");
    await expect(renameItem(abs("work/Old.md"), "taken")).rejects.toThrow(/already exists/);
    expect(state().selectedNotePath).toBe(abs("work/Old.md"));
    expect(state().openNoteTabs).toHaveLength(2);
  });
});

describe("folders", () => {
  it("moves a folder with its notes and keeps the emptied parent", async () => {
    await createFolder("", "archive");
    await moveItem(abs("work"), "archive");
    expect(state().selectedNotePath).toBe(abs("archive/work/Old.md"));
    expect(mockVault.read(abs("index.md"))).toContain("[x](archive/work/Old.md)");
    expect(await filesListFolders()).toEqual(expect.arrayContaining(["archive", "archive/work"]));
  });
});

describe("trash", () => {
  it("closes the tabs of trashed notes and restores them", async () => {
    await trashItem(abs("work"));
    expect(state().openNoteTabs).toEqual([abs("index.md")]);
    expect(state().selectedNotePath).toBe(abs("index.md"));
    const [entry] = await filesListTrash();
    expect(entry.original_path).toBe("work");
    await restoreItem(entry.trash_name);
    expect(mockVault.read(abs("work/Old.md"))).toBe("# Old\n");
  });
});

describe("helpers", () => {
  it("summarises link updates", () => {
    expect(changeSummary("Renamed", { updated_links: 0, updated_notes: [] })).toBe("Renamed");
    expect(changeSummary("Renamed", { updated_links: 4, updated_notes: ["a", "b", "c"] })).toBe(
      "Renamed — 4 links in 3 notes updated"
    );
    expect(changeSummary("Moved", { updated_links: 1, updated_notes: ["a"] })).toBe("Moved — 1 link in 1 note updated");
  });

  it("uses a path in wikilinks only for shared names", async () => {
    expect(wikilinkFor(abs("work/Old.md"))).toBe("[[Old]]");
    mockVault.create("other/Old", "");
    useAetherStore.setState({ vaultNotes: await getVaultNotes() });
    expect(wikilinkFor(abs("work/Old.md"))).toBe("[[work/Old]]");
  });

  it("validates names like the backend", () => {
    for (const bad of ["", "a/b", "a:b", ".x", "x.", "x ", "con", "LPT3.txt", "a#b"]) {
      expect(nameProblem(bad, "note"), bad).not.toBeNull();
    }
    expect(nameProblem("Grüße 🚀", "note")).toBeNull();
    expect(nameProblem("C# stuff", "folder")).toBeNull();
  });
});
