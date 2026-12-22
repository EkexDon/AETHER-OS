import { describe, expect, it } from "vitest";
import type { CalendarEvent, TaskItem, VaultTaskItem } from "../../types";
import { layoutDay, minutesOn } from "../calendar/dayLayout";
import { parseTasks } from "../vaulttasks/parser";
import { briefingPrompt } from "./briefing";
import { clock, freeSlot, parseQuickTask, plannedAt, plannerTasks, planSections } from "./plan";

/** Tuesday. */
const TODAY = "2026-12-22";

const event = (title: string, start: string, end: string, extra: Partial<CalendarEvent> = {}): CalendarEvent => ({
  id: title,
  uid: title,
  title,
  description: "",
  all_day: false,
  start: new Date(start).toISOString(),
  end: new Date(end).toISOString(),
  due: null,
  color: "#3b82f6",
  tags: [],
  attendees: [],
  location: null,
  source_note_path: null,
  created_at: "",
  updated_at: "",
  ...extra,
});

const board = (title: string, extra: Partial<TaskItem> = {}): TaskItem => ({
  id: title,
  project_id: "p",
  title,
  description: "",
  status: "todo",
  priority: "none",
  due_date: null,
  labels: [],
  order: 0,
  created_at: "",
  updated_at: "2026-12-20T10:00:00Z",
  ...extra,
});

const project = { id: "p", name: "Umzug", description: "", color: "#f00", created_at: "", updated_at: "" };
const noteTasks = (content: string): VaultTaskItem[] => parseTasks("/v/Haushalt.md", content);

describe("planSections", () => {
  it("merges board and note tasks by due date, urgent ones first", () => {
    const tasks = plannerTasks(
      [
        board("Kündigen", { due_date: "2026-12-20" }),
        board("Packen", { due_date: TODAY, priority: "high" }),
        board("Fertig", { due_date: TODAY, status: "done" }),
        board("Irgendwann"),
      ],
      [project],
      noteTasks("- [ ] Müll 📅 2026-12-22\n- [ ] [[Vermieter]] anrufen 📅 2026-12-23\n- [x] alt 📅 2026-12-22\n- [ ] Januar 📅 2027-01-20")
    );
    const sections = planSections(tasks, TODAY).map((s) => [s.id, s.tasks.map((t) => t.title)]);
    expect(sections).toEqual([
      ["overdue", ["Kündigen"]],
      ["today", ["Packen", "Müll"]],
      ["tomorrow", ["Vermieter anrufen"]],
      ["later", ["Januar"]],
      ["none", ["Irgendwann"]],
    ]);
    expect(tasks[0]).toMatchObject({ source: "Umzug", color: "#f00" });
    expect(new Set(tasks.map((t) => t.key)).size).toBe(tasks.length);
  });

  it("always shows Today", () => {
    expect(planSections([], TODAY).map((s) => s.id)).toEqual(["today"]);
  });
});

describe("free time", () => {
  const events = [
    event("a", `${TODAY}T08:00`, `${TODAY}T09:20`),
    event("b", `${TODAY}T10:00`, `${TODAY}T12:00`),
    event("c", `${TODAY}T11:00`, `${TODAY}T11:30`),
  ];

  it("finds the first gap that is long enough", () => {
    expect(clock(freeSlot(events, TODAY, 30)!)).toBe("09:30");
    expect(clock(freeSlot(events, TODAY, 60)!)).toBe("12:00");
    expect(clock(freeSlot([], TODAY, 60)!)).toBe("08:00");
  });

  it("does not plan into the past or past the evening", () => {
    expect(clock(freeSlot(events, TODAY, 60, new Date(`${TODAY}T14:07`))!)).toBe("14:15");
    expect(freeSlot(events, TODAY, 60, new Date(`${TODAY}T19:30`))).toBeNull();
    expect(freeSlot([event("all", `${TODAY}T07:00`, `${TODAY}T22:00`)], TODAY, 30)).toBeNull();
  });

  it("recognises a task that already has its block", () => {
    const [task] = plannerTasks([board("Packen")], [project], []);
    expect(plannedAt(task, [event("packen ", `${TODAY}T15:00`, `${TODAY}T16:00`)], TODAY)).toBe("15:00");
    expect(plannedAt(task, events, TODAY)).toBeNull();
  });
});

describe("layoutDay", () => {
  it("shows only the part of an overnight event that lies on the day", () => {
    const night = event("n", "2026-12-21T22:00", `${TODAY}T01:30`);
    expect(minutesOn(night, "2026-12-21")).toEqual({ start: 1320, end: 1440 });
    expect(minutesOn(night, TODAY)).toEqual({ start: 0, end: 90 });
    expect(minutesOn(night, "2026-12-23")).toBeNull();
    expect(minutesOn(event("m", "2026-12-21T20:00", `${TODAY}T00:00`), TODAY)).toBeNull();
  });

  it("puts overlapping events side by side and reuses free lanes", () => {
    const layout = layoutDay(
      [
        event("long", `${TODAY}T09:00`, `${TODAY}T12:00`),
        event("first", `${TODAY}T09:00`, `${TODAY}T10:00`),
        event("second", `${TODAY}T10:00`, `${TODAY}T11:00`),
        event("alone", `${TODAY}T13:00`, `${TODAY}T14:00`),
      ],
      TODAY,
      60
    );
    expect(layout.map((l) => [l.event.title, l.top, l.leftPercent, l.widthPercent])).toEqual([
      ["long", 540, 0, 50],
      ["first", 540, 50, 50],
      ["second", 600, 50, 50],
      ["alone", 780, 0, 100],
    ]);
  });
});

describe("parseQuickTask", () => {
  it.each([
    ["Call Anna tomorrow !high", "Call Anna", "2026-12-23", "high"],
    ["Anna anrufen übermorgen", "Anna anrufen", "2026-12-24", "none"],
    ["Bericht abgeben am Freitag !hoch", "Bericht abgeben", "2026-12-25", "high"],
    ["Gym friday", "Gym", "2026-12-25", "none"],
    ["Standup tuesday", "Standup", "2026-12-29", "none"],
    ["Plan trip next week", "Plan trip", "2026-12-28", "none"],
    ["Review in 3 days", "Review", "2026-12-25", "none"],
    ["Steuer in 2 Wochen", "Steuer", "2027-01-05", "none"],
    ["Geschenke 24.12.", "Geschenke", "2026-12-24", "none"],
    ["Urlaub 3.1.", "Urlaub", "2027-01-03", "none"],
    ["Pay rent 2027-01-01", "Pay rent", "2027-01-01", "none"],
  ])("%s", (input, title, due, priority) => {
    expect(parseQuickTask(input, TODAY)).toEqual({ title, due, priority });
  });

  it("leaves words that are not a date at the end alone", () => {
    for (const text of ["Buy bread for tomorrow's breakfast", "tomorrow", "Mach das so", "Sort 31.2.", "Say !hello", "Buy the sun"]) {
      expect(parseQuickTask(text, TODAY), text).toEqual({ title: text, due: null, priority: "none" });
    }
  });
});

describe("briefingPrompt", () => {
  const now = new Date(`${TODAY}T09:05`);
  const input = {
    now,
    tasks: plannerTasks([board("Packen", { due_date: TODAY }), board("Alt", { due_date: "2026-12-01" })], [project], []),
    board: [board("Erledigt", { status: "done" }), board("Uralt", { status: "done", updated_at: "2026-11-01T10:00:00Z" })],
    noteTasks: noteTasks("- [x] Fenster ✅ 2026-12-21\n- [x] früher ✅ 2026-10-01"),
    events: [
      event("Yoga", "2026-12-01T18:00", "2026-12-01T19:00", {
        recurrence: { freq: "weekly", interval: 1, by_weekday: [], until: null, count: null },
      }),
      event("Packen", `${TODAY}T14:00`, `${TODAY}T15:00`),
    ],
    notes: [{ path: "/v/Neu.md", name: "Neu.md", mtime: now.getTime() / 1000 - 3600 }],
  };

  it("gives the day its events, repeated ones too, and what is due", () => {
    const { user } = briefingPrompt("day", input);
    expect(user).toContain("Tuesday, 2026-12-22 09:05");
    expect(user).toContain("2026-12-22 18:00–19:00 Yoga");
    expect(user).toContain("Alt (Umzug, due 2026-12-01)");
    expect(user).toContain("Packen (Umzug, due 2026-12-22), already blocked at 14:00");
  });

  it("reviews only the last seven days", () => {
    const { user } = briefingPrompt("week", input);
    expect(user).toContain("- Erledigt");
    expect(user).toContain("- Fenster (Haushalt)");
    expect(user).not.toMatch(/Uralt|früher/);
    expect(user).toContain("Notes edited:\n- Neu");
  });
});

describe("parseQuickTask: times, deadlines and tags", () => {
  const parse = (line: string) => {
    const { title, due } = parseQuickTask(line, TODAY);
    return [title, due];
  };

  it("reads a date followed by a time and keeps the time in the title", () => {
    expect(parse("Abgabe Freitag 18 Uhr")).toEqual(["Abgabe 18:00", "2026-12-25"]);
    expect(parse("Submit by friday at 6pm")).toEqual(["Submit 18:00", "2026-12-25"]);
    expect(parse("Abgabe bis nächsten Montag")).toEqual(["Abgabe", "2026-12-28"]);
    expect(parse("Lernen morgen #uni")).toEqual(["Lernen #uni", "2026-12-23"]);
  });

  it("leaves numbers and undated times alone", () => {
    expect(parse("Lies Kapitel 2")).toEqual(["Lies Kapitel 2", null]);
    expect(parse("Standup 09:30")).toEqual(["Standup 09:30", null]);
  });

  it("names daily notes for people", () => {
    const [task] = plannerTasks([], [], parseTasks("/v/2025-01-03.md", "- [ ] x"));
    expect(task.source).toBe("Daily note, Jan 3, 2025");
  });
});
