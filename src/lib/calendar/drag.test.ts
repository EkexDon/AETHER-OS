import { describe, expect, it } from "vitest";
import { drawnRange, movedTimes, resizedTimes } from "./drag";

const local = (s: string) => new Date(s).toISOString();
const event = { start: local("2026-12-22T15:00:00"), end: local("2026-12-22T16:00:00") };

describe("calendar drag", () => {
  it("moves by days and minutes, keeping the length", () => {
    expect(movedTimes(event, 1, -30)).toEqual({ start: local("2026-12-23T14:30:00"), end: local("2026-12-23T15:30:00") });
  });

  it("never resizes below one step", () => {
    expect(resizedTimes(event, -600).end).toBe(local("2026-12-22T15:15:00"));
    expect(resizedTimes(event, 30).end).toBe(local("2026-12-22T16:30:00"));
  });

  it("draws a block in either direction, snapped to quarters", () => {
    expect(drawnRange(668, 601)).toEqual({ start: 600, end: 675 });
  });
});
