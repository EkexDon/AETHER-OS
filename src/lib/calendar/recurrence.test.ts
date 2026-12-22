import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { CalendarEvent, Recurrence } from "../../types/calendar";
import fixture from "./__fixtures__/recurrence.json";
import {
  describeRecurrence,
  draftFromRule,
  expandEvents,
  expandOccurrences,
  ruleDates,
  ruleFromDraft,
  toLocalRfc3339,
} from "./recurrence";

const event = (over: Partial<CalendarEvent>): CalendarEvent => ({
  id: "s",
  uid: "s@x",
  title: "S",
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
  ...over,
});

const rule = (over: Partial<Recurrence>): Recurrence => ({
  freq: "weekly",
  interval: 1,
  by_weekday: [],
  until: null,
  count: null,
  ...over,
});

const wall = (value: string) => toLocalRfc3339(new Date(value)).slice(0, 16);

// Both sides of the Atlantic change clocks on different dates.
describe.each([
  ["Europe/Berlin", -60],
  ["America/New_York", 300],
])("expansion in %s", (zone, januaryOffset) => {
  beforeAll(() => {
    vi.stubEnv("TZ", zone);
  });
  afterAll(() => {
    vi.unstubAllEnvs();
  });

  it("really runs in that zone", () => {
    expect(new Date(2026, 0, 1).getTimezoneOffset()).toBe(januaryOffset);
  });

  it.each(fixture.cases)("$name", (c) => {
    const stored = (v: string) => (c.all_day ? v : new Date(v).toISOString());
    const got = expandOccurrences(
      event({
        all_day: c.all_day,
        start: stored(c.start),
        end: stored(c.end),
        recurrence: c.recurrence && rule(c.recurrence as Partial<Recurrence>),
        exceptions: c.exceptions,
      }),
      c.from,
      c.to
    ).map((o) => (c.all_day ? [o.start, o.end] : [wall(o.start), wall(o.end)]));
    expect(got).toEqual(c.expected);
  });
});

describe("expandEvents", () => {
  it("keeps single events and names each occurrence after its series", () => {
    const single = event({ id: "one" });
    const series = event({ recurrence: rule({}), due: "2026-01-04" });
    const out = expandEvents([single, series], "2026-01-12", "2026-01-18");
    expect(out.map((e) => e.id)).toEqual(["one", "s@2026-01-12"]);
    expect(out[0]).toBe(single);
    expect(out[1]).toMatchObject({ series_id: "s", occurrence_date: "2026-01-12", due: "2026-01-11" });
  });

  it("answers a far-future window", () => {
    expect(ruleDates(rule({ freq: "daily" }), "1900-01-01", "9999-12-30", "9999-12-31")).toHaveLength(2);
  });
});

describe("repeat form", () => {
  it("summarises a rule", () => {
    const r = rule({ interval: 2, by_weekday: [1, 3], until: "2027-03-31" });
    expect(describeRecurrence(r, "2026-01-06")).toBe("Every 2 weeks on Tue, Thu until 31 Mar 2027");
  });

  it("round-trips rules through the form", () => {
    for (const r of [
      rule({ by_weekday: [0, 1, 2, 3, 4] }),
      rule({ interval: 2, by_weekday: [1, 3], count: 4 }),
      rule({ freq: "monthly", interval: 3, until: "2027-01-01" }),
    ]) {
      expect(ruleFromDraft(draftFromRule(r, "2026-01-05"), "2026-01-05").rule).toEqual(r);
    }
  });

  it("refuses an end before the start", () => {
    const draft = { ...draftFromRule(rule({}), "2026-01-05"), end: "on" as const, until: "2026-01-04" };
    expect(ruleFromDraft(draft, "2026-01-05").error).toMatch(/before the start/);
  });
});
