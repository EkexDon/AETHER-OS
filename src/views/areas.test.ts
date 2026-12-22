import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../lib/ipc", () => ({ isDesktopRuntime: () => false, isTauriRuntime: () => false }));

import { AREAS, areaOf, areaTarget, neighbourTab, useAreaStore } from "./areas";
import { VIEWS } from "./registry";

const area = (id: string) => AREAS.find((a) => a.id === id)!;

beforeEach(() => {
  window.localStorage.clear();
  useAreaStore.setState({ last: {} });
});

describe("areas", () => {
  it("give every view exactly one place, search aside", () => {
    const placed = AREAS.flatMap((a) => [...a.tabs, ...(a.more ?? [])]);
    expect(new Set(placed).size).toBe(placed.length);
    expect(VIEWS.map((v) => v.mode).filter((m) => !placed.includes(m))).toEqual(["search"]);
    for (const mode of placed) expect(VIEWS.some((v) => v.mode === mode), mode).toBe(true);
  });

  it("stay few and are numbered in dock order", () => {
    expect(AREAS.map((a) => a.shortcut)).toEqual(AREAS.map((_, i) => `mod+${i + 1}`));
    for (const a of AREAS) expect(a.tabs.length, a.id).toBeLessThanOrEqual(4);
  });

  it("reopen where they were left, and lead back to the start on a second click", () => {
    useAreaStore.getState().remember("terminal");
    expect(areaTarget(area("code"), "editor")).toBe("terminal");
    expect(areaTarget(area("code"), "terminal")).toBe("projects");
    expect(areaTarget(area("notes"), "terminal")).toBe("editor");
    useAreaStore.getState().remember("planner");
    expect(areaTarget(area("today"), "editor")).toBe("dashboard");
    expect(JSON.parse(window.localStorage.getItem("aether-area-tabs")!)).toMatchObject({ code: "terminal" });
  });

  it("know the neighbouring tab", () => {
    expect(neighbourTab("projects", -1)).toBe("terminal");
    expect(neighbourTab("terminal", 1)).toBe("projects");
    expect(neighbourTab("history", 1)).toBe("editor");
    expect(neighbourTab("browser", 1)).toBeNull();
    expect(neighbourTab("search", 1)).toBeNull();
    expect(areaOf("search")).toBeUndefined();
  });
});
