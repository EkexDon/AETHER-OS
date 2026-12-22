import { describe, expect, it } from "vitest";
import type { CalendarEvent, Recurrence } from "../../types/calendar";
import type { CalendarEventInput } from "../ipc/calendar";
import { planDelete, planEdit } from "./series";

const weekly: Recurrence = { freq: "weekly", interval: 1, by_weekday: [0], until: null, count: 10 };

// Mondays from 2026-01-05.
const series: CalendarEvent = {
  id: "s",
  uid: "s@x",
  title: "Gym",
  description: "",
  all_day: true,
  start: "2026-01-05",
  end: "2026-01-05",
  due: null,
  color: "#0f9d8a",
  tags: [],
  attendees: [],
  location: null,
  source_note_path: null,
  created_at: "",
  updated_at: "",
  recurrence: weekly,
  exceptions: ["2026-01-12", "2026-02-02"],
};
const detached: CalendarEvent = {
  ...series,
  id: "d",
  recurrence: null,
  exceptions: [],
  recurring_event_id: "s",
  start: "2026-02-03",
  end: "2026-02-03",
};

/** The form as shown for the occurrence on `date`. */
const form = (date: string, over: Partial<CalendarEventInput> = {}): CalendarEventInput => ({
  title: "Gym",
  description: "",
  all_day: true,
  start: date,
  end: date,
  due: null,
  color: "#0f9d8a",
  tags: [],
  attendees: [],
  location: null,
  source_note_path: null,
  recurrence: weekly,
  ...over,
});

describe("planDelete", () => {
  it("skips one date", () => {
    expect(planDelete(series, "2026-01-19", "this", []).patch[0].patch.exceptions).toContain("2026-01-19");
  });

  it("ends the series the day before and drops later detached events", () => {
    const plan = planDelete(series, "2026-01-19", "following", [series, detached]);
    expect(plan.patch[0].patch.recurrence).toMatchObject({ until: "2026-01-18", count: null });
    expect(plan.remove).toEqual(["d"]);
  });

  it("removes everything for all, or for following from the first", () => {
    for (const plan of [
      planDelete(series, "2026-01-19", "all", [series, detached]),
      planDelete(series, "2026-01-05", "following", [series, detached]),
    ]) {
      expect(plan.remove).toEqual(["s", "d"]);
    }
  });
});

describe("planEdit", () => {
  it("detaches a single occurrence", () => {
    const plan = planEdit(series, "2026-01-19", "this", form("2026-01-20", { title: "Swim" }));
    expect(plan.create[0]).toMatchObject({ title: "Swim", recurrence: null, recurring_event_id: "s" });
    expect(plan.patch[0].patch.exceptions).toContain("2026-01-19");
  });

  it("splits the series and keeps the total count", () => {
    const plan = planEdit(series, "2026-01-19", "following", form("2026-01-19"));
    expect(plan.create[0].recurrence).toMatchObject({ count: 8 });
    expect(plan.create[0].exceptions).toEqual(["2026-02-02"]);
    expect(plan.patch[0].patch.recurrence).toMatchObject({ until: "2026-01-18" });
  });

  it("moves the whole series by the distance the occurrence moved", () => {
    const patch = planEdit(series, "2026-01-19", "all", form("2026-01-20")).patch[0].patch;
    expect(patch).toMatchObject({ start: "2026-01-06", exceptions: ["2026-01-13", "2026-02-03"] });
    expect(patch.recurrence?.by_weekday).toEqual([1]);
  });

  it("turns a series into one event", () => {
    const patch = planEdit(series, "2026-01-19", "all", form("2026-01-19", { recurrence: null })).patch[0].patch;
    expect(patch).toMatchObject({ start: "2026-01-05", recurrence: null, exceptions: [] });
  });
});
