import { describe, expect, it } from "vitest";
import { describeAction, doingAction } from "../agentActions";
import { RUNNERS } from "./executeAction";
import { checkCall, readsBack, TOOL_NAMES, toolRisk } from "./tools";

const action = (name: string, input: unknown) => {
  const checked = checkCall(name, input);
  if ("problem" in checked) throw new Error(checked.problem);
  return checked.action;
};
const problem = (name: unknown, input: unknown) => {
  const checked = checkCall(name, input);
  return "problem" in checked ? checked.problem : null;
};

describe("the tools of the agent", () => {
  it("has something to run for every tool a model is told about", () => {
    expect(Object.keys(RUNNERS).sort()).toEqual([...TOOL_NAMES].sort());
  });

  it("treats what it does not know as dangerous", () => {
    for (const name of ["format_disk", "__proto__", "constructor", "", 42, null]) expect(toolRisk(name)).toBe("dangerous");
    expect(toolRisk("read_note")).toBe("safe");
    expect(toolRisk("run_command")).toBe("dangerous");
    expect(toolRisk("git_push")).toBe("dangerous");
    expect(readsBack("search_notes")).toBe(true);
    expect(readsBack("create_note")).toBe(false);
  });

  it("checks calls, and forgives what small models get wrong", () => {
    expect(action("create_task", { title: "Call", priority: "High", due_date: null, colour: "red" })).toEqual({
      action: "create_task",
      title: "Call",
      priority: "high",
    });
    expect(action("find_free_time", { minutes: "90" })).toMatchObject({ minutes: 90 });
    expect(action("set_note_task", { path: "A", line: 3, done: "true" })).toMatchObject({ done: true });
    expect(action("make_flashcards", { path: "A", cards: [{ front: "1+1", back: 2 }] })).toMatchObject({ cards: [{ front: "1+1", back: "2" }] });
    expect(action("set_routine", { name: "a", ask: "b", time: "08:00", days: "[1, 2,3]" })).toMatchObject({ days: [1, 2, 3] });
    expect(action("computer_status", undefined)).toEqual({ action: "computer_status" });
  });

  it("says in one line what is wrong with a call", () => {
    expect(problem("read_note", {})).toBe('read_note: "path" is missing.');
    expect(problem("read_note", { path: { a: 1 } })).toContain("has to be a string");
    expect(problem("list_tasks", { scope: "tomorrow" })).toContain("use one of overdue, today");
    expect(problem("make_flashcards", { path: "A", cards: [{ front: "x" }] })).toContain("has to be a list");
    expect(problem("set_routine", { name: "a", ask: "b", time: "08:00", days: "weekdays" })).toContain("has to be a list");
    expect(problem("format_disk", {})).toBe('There is no tool "format_disk".');
    expect(problem(undefined, {})).toContain("no name");
  });

  it("puts every tool into words", () => {
    const words = (name: string, input: unknown) => describeAction(action(name, input));
    expect(words("run_command", { command: "npm test" })).toBe("Run npm test");
    expect(doingAction(action("read_note", { path: "a/Plan.md" }))).toBe("Reading “Plan”…");
    expect(doingAction(action("list_tasks", {}))).toBe("Looking at the tasks…");
    expect(words("move_files", { paths: ["/a/b.pdf", "/a/c.pdf"], into: "/a/Uni/" })).toBe("Move 2 files to Uni");
    expect(words("set_routine", { name: "Morning", ask: "x", time: "08:00" })).not.toContain("08:00");
  });
});
