import { describe, expect, it } from "vitest";
import { changedEventTimes, eventTimes, formatEventTimes, shiftDay } from "./eventTimes";

const iso = (local: string) => new Date(local).toISOString();

describe("eventTimes", () => {
  it("reads times without an offset as local and adds an hour when the end is missing", () => {
    expect(eventTimes({ start: "2026-05-04T15:00" })).toEqual({
      all_day: false,
      start: iso("2026-05-04T15:00"),
      end: iso("2026-05-04T16:00"),
    });
  });

  it("accepts a space, a clock time as end and explicit offsets", () => {
    expect(eventTimes({ start: "2026-05-04 9:30".replace("9", "09"), end: "11:00" }).end).toBe(iso("2026-05-04T11:00"));
    expect(eventTimes({ start: "2026-05-04T15:00:00+02:00", end: "2026-05-04T14:00:00Z" })).toMatchObject({
      start: "2026-05-04T13:00:00.000Z",
      end: "2026-05-04T14:00:00.000Z",
    });
  });

  it("treats a bare date as all day and stores the last day exclusively", () => {
    expect(eventTimes({ start: "2026-05-04" })).toEqual({ all_day: true, start: "2026-05-04", end: "2026-05-04" });
    expect(eventTimes({ start: "2026-05-30", end: "2026-06-01", all_day: true }).end).toBe("2026-06-02");
  });

  it("explains what is wrong instead of guessing", () => {
    expect(() => eventTimes({ start: "tomorrow" })).toThrow(/YYYY-MM-DDTHH:MM/);
    expect(() => eventTimes({ start: "2026-02-30" })).toThrow(/not a date/);
    expect(() => eventTimes({ start: "2026-05-04T15:00", end: "14:00" })).toThrow(/before/);
  });
});

describe("changedEventTimes", () => {
  it("keeps the duration when only the start moves", () => {
    const timed = eventTimes({ start: "2026-05-04T15:00", end: "17:30" });
    expect(changedEventTimes(timed, { start: "2026-05-05T09:00" }).end).toBe(iso("2026-05-05T11:30"));
    const trip = eventTimes({ start: "2026-05-04", end: "2026-05-06" });
    expect(formatEventTimes(changedEventTimes(trip, { start: "2026-05-10" }))).toBe("2026-05-10 to 2026-05-12 (all day)");
  });

  it("switches between timed and all day", () => {
    const timed = eventTimes({ start: "2026-05-04T15:00" });
    expect(changedEventTimes(timed, { start: "2026-05-08" })).toEqual({ all_day: true, start: "2026-05-08", end: "2026-05-08" });
  });
});

it("formats and shifts days across month ends", () => {
  expect(formatEventTimes(eventTimes({ start: "2026-05-04T15:00" }))).toBe("2026-05-04 15:00–16:00");
  expect(shiftDay("2026-12-31", 1)).toBe("2027-01-01");
});
