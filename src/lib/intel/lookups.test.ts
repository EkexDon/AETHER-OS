import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { VaultNote } from "../../types";
import { createTask, createTaskProject, updateTask } from "../ipc";
import { resetMockState, setMockLatency } from "../mock/backend";
import { MOCK_VAULT_ROOT } from "../mock/fixtures/vault";
import { mockVault } from "../mock/vaultStore";
import { dayOf, shiftDay } from "./eventTimes";
import { findNote, inScope, listOpenTasks, readNote, searchNotes } from "./lookups";

const note = (path: string): VaultNote => ({ path, name: path.split("/").pop()!, mtime: 0 });

beforeEach(() => {
  vi.stubEnv("VITE_AETHER_MOCK", "1");
  setMockLatency(0);
  resetMockState();
});
afterEach(() => vi.unstubAllEnvs());

describe("findNote", () => {
  const notes = [note("/v/Projects/Plan.md"), note("/v/Archive/Plan.md"), note("/v/Übersicht.md")];

  it("finds notes by path, relative path, name and wikilink", () => {
    for (const target of ["/v/Übersicht.md", "übersicht", "[[Übersicht]]", "./Übersicht.md"]) {
      expect(findNote(target, notes).path, target).toBe("/v/Übersicht.md");
    }
    expect(findNote("projects/plan", notes).path).toBe("/v/Projects/Plan.md");
  });

  it("names the candidates when it is unclear or missing", () => {
    expect(() => findNote("Plan", notes)).toThrow(/Several notes.*Projects.*Archive/);
    expect(() => findNote("Über", notes)).toThrow(/Similar notes: \/v\/Übersicht\.md/);
    expect(() => findNote("nothing", notes)).toThrow(/search_notes/);
  });
});

it("reads a note with the line numbers set_note_task needs", async () => {
  const path = `${MOCK_VAULT_ROOT}/Welcome.md`;
  const result = await readNote({ action: "read_note", path: "welcome" }, MOCK_VAULT_ROOT);
  const second = mockVault.read(path).split("\n")[1];
  expect(result.data).toContain(`Welcome.md\n1| `);
  expect(result.data).toContain(`\n2| ${second}`);
  expect(result.notes).toEqual([path]);
});

it("searches note contents and returns plain text", async () => {
  const result = await searchNotes({ action: "search_notes", query: "vault" }, MOCK_VAULT_ROOT);
  expect(result.message).toMatch(/^Found \d+ note/);
  expect(result.data).not.toMatch(/<mark>|&amp;/);
  expect(result.data).not.toContain(MOCK_VAULT_ROOT);
});

describe("tasks", () => {
  it("sorts due dates into scopes", () => {
    const today = "2026-12-22";
    expect(inScope("2026-12-21", "overdue", today)).toBe(true);
    expect(inScope("2026-12-22", "overdue", today)).toBe(false);
    expect(inScope("2026-12-21", "today", today)).toBe(true);
    expect(inScope("2026-12-29", "week", today)).toBe(true);
    expect(inScope("2026-12-30", "week", today)).toBe(false);
    expect(inScope(null, "week", today)).toBe(false);
    expect(inScope(null, "all", today)).toBe(true);
  });

  it("lists open board tasks with ids and note tasks with lines", async () => {
    const project = await createTaskProject({ name: "Umzug", description: "", color: "#3b82f6" });
    const yesterday = shiftDay(dayOf(new Date()), -1);
    const task = (title: string) =>
      createTask({ projectId: project.id, title, description: "", status: "todo", priority: "high", dueDate: yesterday, labels: [] });
    const open = await task("Kartons kaufen");
    const done = await task("Kartons zählen");
    await updateTask(done.id, { status: "done" });
    const { data } = await listOpenTasks({ action: "list_tasks", scope: "overdue", query: "karton" }, MOCK_VAULT_ROOT);
    expect(data).toContain(`task_id=${open.id} "Kartons kaufen" — Umzug`);
    expect(data).toContain(`due ${yesterday} (overdue)`);
    expect(data).not.toContain("zählen");
    const all = await listOpenTasks({ action: "list_tasks" }, MOCK_VAULT_ROOT);
    expect(all.data).toMatch(/\[note\] ".+" — .+\.md line \d+/);
  });
});
