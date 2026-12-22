import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AgentAction } from "../../types";
import { eventsBetween } from "../home/agenda";
import { createNote, getVaultNotes, listCalendarEvents, getNoteContent } from "../ipc";
import { resetMockState, setMockLatency } from "../mock/backend";
import { useAetherStore } from "../store";
import { addDaysIso, todayIso } from "../vaulttasks/dates";
import { runAgentAction } from "./executeAction";

const run = (action: AgentAction) => runAgentAction(action);
const titlesOn = async (day: string) => eventsBetween(await listCalendarEvents(), day, day).map((e) => e.title);
const first = addDaysIso(todayIso(), 50);
const day = (n: number) => addDaysIso(first, n * 7);

beforeEach(async () => {
  vi.stubEnv("VITE_AETHER_MOCK", "1");
  setMockLatency(0);
  resetMockState();
  useAetherStore.setState({ selectedNotePath: null, openNoteTabs: [], calendarEvents: [], vaultPath: "/vault" });
});
afterEach(() => vi.unstubAllEnvs());

describe("repeating events", () => {
  const create = () =>
    run({ action: "create_calendar_event", title: "Yoga", start: `${first}T18:00`, repeat: "weekly", repeat_until: day(3) });
  const yogaId = (data: string) => /id=(\S+@\S+) .*"Yoga"/.exec(data)![1];
  const list = async (from: string, to: string) => (await run({ action: "list_calendar_events", from, to })).data ?? "";

  it("creates one, says how it repeats, and lists each day with its own id", async () => {
    expect((await create()).message).toMatch(/Yoga.*, weekly on [A-Z][a-z]{2} until/);
    const data = await list(day(1), day(2));
    expect(data.match(/"Yoga"/g)).toHaveLength(2);
    expect(data).toContain(`@${day(1)} ${day(1)} 18:00–19:00`);
    expect(await titlesOn(day(4))).not.toContain("Yoga");
  });

  it("changes or deletes a single day without touching the others", async () => {
    await create();
    const id = yogaId(await list(day(1), day(1)));
    expect((await run({ action: "update_calendar_event", id, start: `${day(1)}T20:00` })).message).toContain("20:00–21:00");
    expect(await list(day(1), day(1))).toContain("20:00–21:00");
    expect(await list(day(2), day(2))).toContain("18:00–19:00");

    const next = yogaId(await list(day(2), day(2)));
    await run({ action: "delete_calendar_event", id: next });
    expect(await titlesOn(day(2))).not.toContain("Yoga");
    expect(await titlesOn(day(3))).toContain("Yoga");

    await run({ action: "delete_calendar_event", id: next.split("@")[0] });
    for (const n of [0, 1, 3]) expect(await titlesOn(day(n))).not.toContain("Yoga");
  });

  it("explains a repeat it does not know", async () => {
    await expect(
      run({ action: "create_calendar_event", title: "x", start: first, repeat: "every full moon" })
    ).rejects.toThrow(/weekdays/);
  });
});

it("looks at the coming month when no dates are given", async () => {
  await run({ action: "create_calendar_event", title: "Bald", start: addDaysIso(todayIso(), 10) });
  await run({ action: "create_calendar_event", title: "Vorbei", start: addDaysIso(todayIso(), -40) });
  await run({ action: "create_calendar_event", title: "Fern", start: addDaysIso(todayIso(), 60) });
  const { data } = await run({ action: "list_calendar_events" });
  expect(data).toContain("Bald");
  expect(data).not.toMatch(/Vorbei|Fern/);
});

it("moves a note and lets the open tab follow", async () => {
  const path = await createNote("Idee", "Inhalt");
  useAetherStore.setState({ vaultNotes: await getVaultNotes(), selectedNotePath: path, openNoteTabs: [path] });
  await run({ action: "move_note", from: path, to: "Archiv/Idee 2" });
  const moved = useAetherStore.getState().selectedNotePath!;
  expect(moved).toMatch(/Archiv\/Idee 2\.md$/);
  expect(useAetherStore.getState().openNoteTabs).toEqual([moved]);
  expect(await getNoteContent(moved)).toContain("Inhalt");
});
