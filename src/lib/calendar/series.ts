/**
 * What editing or deleting one occurrence of a series means, as a plan of
 * backend calls. Pure; `applySeriesPlan` in the editor executes it.
 */
import type { CalendarEvent, CalendarEventPatch, Recurrence } from "../../types/calendar";
import type { CalendarEventInput } from "../ipc/calendar";
import { addDaysTo, localDay, parseDay, ruleDates, shiftDue, toLocalRfc3339, expandOccurrences } from "./recurrence";

/** Which occurrences a change applies to. */
export type SeriesScope = "this" | "following" | "all";

/** Calls to make, in this order, so that a failure never loses an event. */
export interface SeriesPlan {
  create: CalendarEventInput[];
  patch: { id: string; patch: CalendarEventPatch }[];
  remove: string[];
}

const empty = (): SeriesPlan => ({ create: [], patch: [], remove: [] });

/** Local date an event starts on. */
export const startDay = (e: CalendarEvent | CalendarEventInput) =>
  e.all_day ? e.start.slice(0, 10) : localDay(new Date(e.start));

/** Date of the first occurrence that is still there (or the start date). */
export function firstOccurrenceDate(series: CalendarEvent): string {
  const start = startDay(series);
  return expandOccurrences(series, start, "9999-12-31")[0]?.date ?? start;
}

const isFirst = (series: CalendarEvent, date: string) =>
  !series.recurrence || ruleDates(series.recurrence, startDay(series), startDay(series), addDaysTo(date, -1)).length === 0;

const detachedOf = (series: CalendarEvent, events: CalendarEvent[]) =>
  events.filter((e) => e.recurring_event_id === series.id && e.id !== series.id);

/** End the series on the day before `date`. */
function truncate(series: CalendarEvent, date: string): { id: string; patch: CalendarEventPatch } {
  return {
    id: series.id,
    patch: {
      recurrence: { ...(series.recurrence as Recurrence), until: addDaysTo(date, -1), count: null },
      exceptions: (series.exceptions ?? []).filter((d) => d < date),
    },
  };
}

/** Plan the deletion of the occurrence on `date`. */
export function planDelete(series: CalendarEvent, date: string, scope: SeriesScope, events: CalendarEvent[]): SeriesPlan {
  const plan = empty();
  if (scope === "this") {
    plan.patch.push({ id: series.id, patch: { exceptions: [...(series.exceptions ?? []), date] } });
  } else if (scope === "following" && !isFirst(series, date)) {
    plan.patch.push(truncate(series, date));
    plan.remove = detachedOf(series, events)
      .filter((e) => startDay(e) >= date)
      .map((e) => e.id);
  } else {
    plan.remove = [series.id, ...detachedOf(series, events).map((e) => e.id)];
  }
  return plan;
}

/** `input` with its start on `date`, keeping wall-clock times and length. */
function moveTo(input: CalendarEventInput, date: string): CalendarEventInput {
  const days = parseDay(date) - parseDay(startDay(input));
  if (days === 0) return input;
  const due = shiftDue(input.due, days);
  if (input.all_day) return { ...input, start: date, end: addDaysTo(input.end, days), due };
  const start = new Date(input.start);
  const length = new Date(input.end).getTime() - start.getTime();
  start.setDate(start.getDate() + days);
  return { ...input, start: toLocalRfc3339(start), end: toLocalRfc3339(new Date(start.getTime() + length)), due };
}

/** Weekdays of a rule rotated along with a moved date, unless the user picked others. */
function movedRule(next: Recurrence | null, previous: Recurrence, days: number): Recurrence | null {
  if (!next || days === 0 || next.freq !== "weekly" || next.by_weekday.join() !== previous.by_weekday.join()) return next;
  const by_weekday = next.by_weekday.map((d) => (((d + days) % 7) + 7) % 7).sort((a, b) => a - b);
  return { ...next, by_weekday };
}

/**
 * Plan an edit of the occurrence on `date`. `input` holds the form values as
 * shown for that occurrence; `input.recurrence` is the rule chosen there.
 */
export function planEdit(
  series: CalendarEvent,
  date: string,
  scope: SeriesScope,
  input: CalendarEventInput
): SeriesPlan {
  const plan = empty();
  const rule = series.recurrence as Recurrence;
  const next = input.recurrence ?? null;
  const days = parseDay(startDay(input)) - parseDay(date);
  const exceptions = series.exceptions ?? [];

  if (scope === "this") {
    plan.create.push({ ...input, recurrence: null, exceptions: [], recurring_event_id: series.id });
    plan.patch.push({ id: series.id, patch: { exceptions: [...exceptions, date] } });
  } else if (scope === "following" && !isFirst(series, date)) {
    let following = movedRule(next, rule, days);
    if (following && following.count != null && following.count === rule.count) {
      const used = ruleDates(rule, startDay(series), startDay(series), addDaysTo(date, -1)).length;
      following = { ...following, count: Math.max(1, following.count - used) };
    }
    plan.create.push({
      ...input,
      recurrence: following,
      exceptions: following ? exceptions.filter((d) => d > date).map((d) => addDaysTo(d, days)) : [],
      recurring_event_id: null,
    });
    plan.patch.push(truncate(series, date));
  } else {
    // All events: keep the series anchored where it began, moved by as many
    // days as the edited occurrence was moved.
    const anchored = moveTo(input, addDaysTo(startDay(series), days));
    const { recurring_event_id: _detached, ...fields } = anchored;
    plan.patch.push({
      id: series.id,
      patch: {
        title: fields.title,
        description: fields.description,
        all_day: fields.all_day,
        start: fields.start,
        end: fields.end,
        due: fields.due,
        color: fields.color,
        tags: fields.tags,
        attendees: fields.attendees,
        location: fields.location,
        recurrence: movedRule(next, rule, days),
        exceptions: next ? exceptions.map((d) => addDaysTo(d, days)) : [],
      },
    });
  }
  return plan;
}
