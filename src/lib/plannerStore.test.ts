import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useToastStore } from "../ui/Toast";
import { eventsBetween } from "./home/agenda";
import { useHomeStore } from "./homeStore";
import { createCalendarEvent, listCalendarEvents, listTasks } from "./ipc";
import { resetMockState, setMockLatency } from "./mock/backend";
import { currentPlannerTasks, DAILY_TARGET, usePlannerStore } from "./plannerStore";
import { useAetherStore } from "./store";
import { addDaysIso, todayIso } from "./vaulttasks/dates";

const planner = () => usePlannerStore.getState();
const task = (title: string) => {
  const found = currentPlannerTasks().find((t) => t.title === title);
  if (!found) throw new Error(`no task "${title}" in ${currentPlannerTasks().map((t) => t.title).join(", ")}`);
  return found;
};
const lastToast = () => useToastStore.getState().toasts.slice(-1)[0];
const undo = async () => {
  lastToast().action?.onClick();
};

const today = todayIso();
/** A Sunday far enough ahead that nothing in the fixtures falls on it: their stand-up repeats on Mondays and Wednesdays. */
const later = addDaysIso(today, 49 - new Date(`${today}T12:00`).getDay());

beforeEach(async () => {
  vi.stubEnv("VITE_AETHER_MOCK", "1");
  setMockLatency(0);
  resetMockState();
  localStorage.clear();
  useToastStore.setState({ toasts: [] });
  useAetherStore.setState({ vaultPath: "/vault", calendarEvents: [], tasks: [] });
  usePlannerStore.setState({ day: null, busy: {}, briefing: null, target: null });
  await planner().refresh();
});
afterEach(() => vi.unstubAllEnvs());

describe("planner store", () => {
  it("adds a board task from one line, moves it and takes the move back", async () => {
    expect(await planner().add(`Steuer machen ${later} !high`)).toBe(true);
    expect(task("Steuer machen")).toMatchObject({ due: later, priority: "high", board: { status: "todo" } });

    await planner().reschedule(task("Steuer machen"), today);
    expect(task("Steuer machen").due).toBe(today);
    expect((await listTasks(null)).find((t) => t.title === "Steuer machen")?.due_date).toBe(today);

    await undo();
    await vi.waitFor(() => expect(task("Steuer machen").due).toBe(later));
  });

  it("writes to the daily note when that is the target, and ticks it there", async () => {
    planner().setTarget(DAILY_TARGET);
    expect(await planner().add(`Blumen gießen ${later}`)).toBe(true);
    expect(task("Blumen gießen")).toMatchObject({ due: later, note: { status: "todo" } });

    await planner().reschedule(task("Blumen gießen"), null);
    expect(task("Blumen gießen").due).toBeNull();

    await planner().complete(task("Blumen gießen"));
    expect(() => task("Blumen gießen")).toThrow();
    await undo();
    await vi.waitFor(() => expect(task("Blumen gießen")).toBeTruthy());
  });

  it("completes a board task and undoes it with its old status", async () => {
    const [first] = currentPlannerTasks().filter((t) => t.board?.status === "in_progress");
    await planner().complete(first);
    expect(currentPlannerTasks().some((t) => t.key === first.key)).toBe(false);
    await undo();
    await vi.waitFor(() => expect(currentPlannerTasks().find((t) => t.key === first.key)?.board?.status).toBe("in_progress"));
  });

  it("moves everything overdue to today, and back", async () => {
    const overdue = () => currentPlannerTasks().filter((t) => t.due !== null && t.due < today);
    const before = overdue().map((t) => [t.title, t.due]).sort();
    expect(before.length).toBeGreaterThan(1);
    expect(overdue().some((t) => t.note)).toBe(true);
    await planner().rollOverdue();
    expect(overdue()).toEqual([]);
    await undo();
    await vi.waitFor(() => expect(overdue().map((t) => [t.title, t.due]).sort()).toEqual(before));
  });

  it("blocks the next free hour around events, repeating ones too", async () => {
    await createCalendarEvent({
      title: "Standup",
      description: "",
      all_day: false,
      start: new Date(`${addDaysIso(later, -7)}T08:00`).toISOString(),
      end: new Date(`${addDaysIso(later, -7)}T09:30`).toISOString(),
      due: null,
      color: "#3b7dd8",
      tags: [],
      attendees: [],
      location: null,
      source_note_path: null,
      recurrence: { freq: "daily", interval: 1, by_weekday: [], until: null, count: null },
    });
    await planner().refresh();
    await planner().add("Packen");
    await planner().schedule(task("Packen"), later);
    const planned = () => eventsBetween(useAetherStore.getState().calendarEvents, later, later).find((e) => e.title === "Packen");
    expect(new Date(planned()!.start)).toEqual(new Date(`${later}T09:30`));
    expect(new Date(planned()!.end)).toEqual(new Date(`${later}T10:30`));

    await undo();
    await vi.waitFor(() => expect(planned()).toBeUndefined());
    expect((await listCalendarEvents()).some((e) => e.title === "Packen")).toBe(false);
  });

  it("puts a dropped task exactly where it was dropped", async () => {
    await planner().add("Lesen");
    await planner().schedule(task("Lesen"), later, 21 * 60 + 45);
    const [event] = eventsBetween(useAetherStore.getState().calendarEvents, later, later);
    expect(new Date(event.start)).toEqual(new Date(`${later}T21:45`));
  });

  it("creates an Inbox for the first task when there is no project", async () => {
    useHomeStore.setState({ taskProjects: [], boardTasks: [] });
    useAetherStore.setState({ vaultPath: null });
    await planner().add("Erste Aufgabe");
    expect(task("Erste Aufgabe").source).toBe("Inbox");
  });

  it("writes a briefing, and drops one that was closed while it was written", async () => {
    await planner().brief("day");
    expect(planner().briefing).toMatchObject({ kind: "day", status: "done" });
    expect(planner().briefing?.text).toContain("**Focus**");
    const pending = planner().brief("week");
    expect(planner().briefing?.status).toBe("loading");
    planner().closeBriefing();
    await pending;
    expect(planner().briefing).toBeNull();
  });
});
