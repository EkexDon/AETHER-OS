import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetMockState, setMockLatency } from "../mock/backend";
import { useToastStore } from "../../ui/Toast";
import { createCalendarEvent, listCalendarEvents } from "../ipc";
import { useAetherStore } from "../store";
import { deleteWithUndo, retimeSeries, retimeWithUndo } from "./actions";
import { movedTimes } from "./drag";
import { expandEvents } from "./recurrence";

beforeEach(() => {
  vi.stubEnv("VITE_AETHER_MOCK", "1");
  setMockLatency(0);
  resetMockState();
  useToastStore.getState().clear();
});
afterEach(() => vi.unstubAllEnvs());

const make = (title: string, extra = {}) =>
  createCalendarEvent({
    title,
    description: "",
    all_day: false,
    start: new Date("2027-03-01T10:00:00").toISOString(),
    end: new Date("2027-03-01T11:00:00").toISOString(),
    due: null,
    color: "#3b82f6",
    tags: [],
    attendees: [],
    location: null,
    source_note_path: null,
    ...extra,
  });

const titled = async (title: string) => (await listCalendarEvents()).filter((e) => e.title === title);
const time = (iso: string) => new Date(iso).getTime();
const undo = async () => {
  const toast = useToastStore.getState().toasts.at(-1)!;
  toast.action!.onClick();
  await new Promise((r) => setTimeout(r, 400));
};

describe("calendar actions", () => {
  it("moves and deletes a single event, each undoable", async () => {
    const event = await make("One-off");
    await retimeWithUndo(event, movedTimes(event, 1, 30));
    expect(time((await titled("One-off"))[0].start)).not.toBe(time(event.start));
    await undo();
    expect(time((await titled("One-off"))[0].start)).toBe(time(event.start));
    await deleteWithUndo(event);
    expect(await titled("One-off")).toHaveLength(0);
    await undo();
    expect(await titled("One-off")).toHaveLength(1);
  });

  it.each(["this", "following", "all"] as const)("moves a repeating event (%s) and takes it back", async (scope) => {
    const series = await make(`Repeat ${scope}`, {
      recurrence: { freq: "weekly", interval: 1, by_weekday: [], count: null, until: null },
    });
    useAetherStore.getState().setCalendarEvents(await listCalendarEvents());
    const occurrences = async () =>
      expandEvents(await titled(series.title), "2027-03-01", "2027-03-22").map((e) => time(e.start)).sort();
    const before = await occurrences();
    const second = expandEvents([series], "2027-03-08", "2027-03-08")[0];
    await retimeSeries(second, movedTimes(second, 0, 60), scope);
    expect(await occurrences()).not.toEqual(before);
    await undo();
    expect(await occurrences()).toEqual(before);
    expect(await titled(series.title)).toHaveLength(1);
  });
});
