import { describe, expect, it, vi } from "vitest";

// The registry imports every view component; stub the heavy/IPC-bound ones.
vi.mock("../lib/ipc", () => ({
  isDesktopRuntime: () => false,
  isTauriRuntime: () => false,
}));

import { VIEWS, getView } from "./registry";
import { getCommands } from "../lib/commands/registry";
import registrySource from "./registry.tsx?raw";
import modesSource from "./modes.ts?raw";

const FEATURES = ["clipboard", "search", "history", "home", "vaulttasks", "intel", "plugins", "export", "sync", "onboarding"];

describe("view registry", () => {
  it("contains the core views with unique modes", () => {
    const modes = VIEWS.map((v) => v.mode);
    expect(new Set(modes).size).toBe(modes.length);
    expect(modes).toEqual(
      expect.arrayContaining([
        "dashboard",
        "editor",
        "search",
        "graph",
        "notes",
        "memory",
        "ide",
        "projects",
        "terminal",
        "calendar",
        "tasks",
        "monitor",
        "browser",
      ])
    );
  });

  it("keeps view shortcuts unique and leaves the digits to the areas", () => {
    const shortcuts = VIEWS.map((v) => v.shortcut).filter((x): x is string => Boolean(x));
    expect(new Set(shortcuts).size).toBe(shortcuts.length);
    for (const x of shortcuts) expect(x).not.toMatch(/^mod\+\d+$/);
  });

  it("keeps the terminal alive and shows the note tree only next to notes", () => {
    expect(getView("terminal")?.keepAlive).toBe(true);
    expect(VIEWS.filter((v) => v.vaultSidebar).map((v) => v.mode)).toEqual(["editor"]);
  });

  it("registers a navigation command per view", () => {
    const ids = getCommands().map((c) => c.id);
    for (const v of VIEWS) expect(ids).toContain(`view.${v.mode}`);
  });

  it("has view, import and mode anchors for every feature", () => {
    for (const f of FEATURES) {
      expect(registrySource).toContain(`// @anchor:view:${f}`);
      expect(registrySource).toContain(`// @anchor:view-import:${f}`);
      expect(modesSource).toContain(`// @anchor:mode:${f}`);
    }
  });
});
