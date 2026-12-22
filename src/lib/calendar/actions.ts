/** Changes made directly in the calendar, each one undoable. */
import type { CalendarEvent } from "../../types";
import { toast } from "../../ui";
import { createCalendarEvent, deleteCalendarEvent, getCalendarEvent, listCalendarEvents, updateCalendarEvent } from "../ipc";
import type { CalendarEventInput } from "../ipc/calendar";
import { useAetherStore } from "../store";
import { applySeriesPlan } from "./applySeries";
import { planEdit, type SeriesScope } from "./series";

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** The stored fields of an event, as a create input. */
export function eventInput(event: CalendarEvent): CalendarEventInput {
  return {
    title: event.title,
    description: event.description,
    all_day: event.all_day,
    start: event.start,
    end: event.end,
    due: event.due,
    color: event.color,
    tags: event.tags,
    attendees: event.attendees,
    location: event.location,
    source_note_path: event.source_note_path,
    recurrence: event.recurrence ?? null,
    exceptions: event.exceptions ?? [],
    recurring_event_id: event.recurring_event_id ?? null,
  };
}

/** Delete a single event; the toast brings it back. */
export async function deleteWithUndo(event: CalendarEvent): Promise<void> {
  await deleteCalendarEvent(event.id);
  useAetherStore.getState().removeCalendarEvent(event.id);
  toast.success("Event deleted", {
    description: event.title,
    duration: 7000,
    action: {
      label: "Undo",
      onClick: () =>
        void createCalendarEvent(eventInput(event))
          .then((restored) => useAetherStore.getState().upsertCalendarEvent(restored))
          .catch((e: unknown) => toast.error("Could not restore the event", { description: message(e) })),
    },
  });
}

/** Give a single event new times; the toast puts the old ones back. */
export async function retimeWithUndo(event: CalendarEvent, times: { start: string; end: string }): Promise<void> {
  const { upsertCalendarEvent } = useAetherStore.getState();
  // Show it where it was dropped while the save runs.
  upsertCalendarEvent({ ...event, ...times });
  try {
    upsertCalendarEvent(await updateCalendarEvent(event.id, times));
    toast.success("Event moved", {
      description: event.title,
      action: {
        label: "Undo",
        onClick: () =>
          void updateCalendarEvent(event.id, { start: event.start, end: event.end })
            .then(upsertCalendarEvent)
            .catch((e: unknown) => toast.error("Could not move the event back", { description: message(e) })),
      },
    });
  } catch (e) {
    upsertCalendarEvent(event);
    toast.error("Could not move the event", { description: message(e) });
  }
}

/** Move one occurrence of a series (and, by `scope`, the ones after it); undoable. */
export async function retimeSeries(
  occurrence: CalendarEvent,
  times: { start: string; end: string },
  scope: SeriesScope
): Promise<void> {
  try {
    const series = await getCalendarEvent(occurrence.series_id ?? occurrence.id);
    const date = occurrence.occurrence_date;
    if (!date) return;
    const known = new Set((await listCalendarEvents()).map((e) => e.id));
    // The dialog's plan edits the series as shown for this occurrence.
    await applySeriesPlan(planEdit(series, date, scope, { ...eventInput(series), ...times }));
    const created = useAetherStore.getState().calendarEvents.filter((e) => !known.has(e.id));
    toast.success("Event moved", {
      description: series.title,
      duration: 7000,
      action: {
        label: "Undo",
        onClick: () =>
          void applySeriesPlan({
            create: [],
            patch: [{ id: series.id, patch: seriesTimes(series) }],
            remove: created.map((e) => e.id),
          }).catch((e: unknown) => toast.error("Could not move the event back", { description: message(e) })),
      },
    });
  } catch (e) {
    toast.error("Could not move the event", { description: message(e) });
  }
}

/** What moving a series can change, as it was before. */
const seriesTimes = (series: CalendarEvent) => ({
  start: series.start,
  end: series.end,
  due: series.due,
  recurrence: series.recurrence ?? null,
  exceptions: series.exceptions ?? [],
});
