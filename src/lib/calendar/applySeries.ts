/** Run the plans of `series.ts` against the backend. */
import type { CalendarEvent } from "../../types";
import { createCalendarEvent, deleteCalendarEvent, getCalendarEvent, listCalendarEvents, updateCalendarEvent } from "../ipc";
import { useAetherStore } from "../store";
import { firstOccurrenceDate, planDelete, type SeriesPlan, type SeriesScope } from "./series";

/** Run a plan (creates first, deletes last) and reload the store. */
export async function applySeriesPlan(plan: SeriesPlan): Promise<void> {
  try {
    for (const input of plan.create) await createCalendarEvent(input);
    for (const { id, patch } of plan.patch) await updateCalendarEvent(id, patch);
    for (const id of plan.remove) await deleteCalendarEvent(id);
  } finally {
    // Also after a partial failure, so the screen matches the disk.
    useAetherStore.getState().setCalendarEvents(await listCalendarEvents());
  }
}

/** Delete the occurrence `occurrence` (from `expandEvents`) with the chosen scope. */
export async function deleteOccurrence(occurrence: CalendarEvent, scope: SeriesScope): Promise<void> {
  const series = await getCalendarEvent(occurrence.series_id ?? occurrence.id);
  const date = occurrence.occurrence_date ?? firstOccurrenceDate(series);
  await applySeriesPlan(planDelete(series, date, scope, useAetherStore.getState().calendarEvents));
}
