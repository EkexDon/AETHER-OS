/**
 * Turn the dates a model writes ("2026-05-04T15:00", "2026-05-04", an end of
 * "16:30", no end at all) into the calendar's format: local dates for all-day
 * events (the stored end day is exclusive), RFC 3339 instants otherwise.
 */
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const CLOCK = /^\d{1,2}:\d{2}$/;
const DEFAULT_MINUTES = 60;

/** Stored form of an event's time. */
export interface EventTimes {
  all_day: boolean;
  start: string;
  end: string;
}

const pad = (n: number) => String(n).padStart(2, "0");

/** Local `YYYY-MM-DD` of an instant. */
export function dayOf(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** `day` moved by `days` calendar days. */
export function shiftDay(day: string, days: number): string {
  const [y, m, d] = day.split("-").map(Number);
  return dayOf(new Date(y, m - 1, d + days));
}

function parseDay(value: string, field: string): string {
  const day = value.trim().slice(0, 10);
  if (!DAY.test(day) || dayOf(new Date(`${day}T12:00:00`)) !== day) {
    throw new Error(`${field} "${value}" is not a date. Use YYYY-MM-DD.`);
  }
  return day;
}

/** Times without an offset are local, as the user says them. */
function parseInstant(value: string, field: string): Date {
  const date = new Date(value.trim().replace(/^(\d{4}-\d{2}-\d{2})\s+(?=\d)/, "$1T"));
  if (Number.isNaN(date.getTime())) {
    throw new Error(`${field} "${value}" is not a time. Use YYYY-MM-DDTHH:MM.`);
  }
  return date;
}

/** Stored times for a new event. Throws a message the model can act on. */
export function eventTimes(input: { start: string; end?: string | null; all_day?: boolean | null }): EventTimes {
  const rawEnd = input.end?.trim() || null;
  if (input.all_day || DAY.test(input.start.trim())) {
    const start = parseDay(input.start, "start");
    const last = rawEnd ? parseDay(rawEnd, "end") : start;
    if (last < start) throw new Error("end is before start.");
    return { all_day: true, start, end: last === start ? start : shiftDay(last, 1) };
  }
  const start = parseInstant(input.start, "start");
  let end: Date;
  if (!rawEnd) end = new Date(start.getTime() + DEFAULT_MINUTES * 60_000);
  else if (CLOCK.test(rawEnd)) end = parseInstant(`${dayOf(start)}T${rawEnd.padStart(5, "0")}`, "end");
  else end = parseInstant(rawEnd, "end");
  if (end < start) throw new Error("end is before start.");
  return { all_day: false, start: start.toISOString(), end: end.toISOString() };
}

/**
 * Stored times after changing `start` and/or `end` of an existing event;
 * moving only the start keeps the duration.
 */
export function changedEventTimes(
  current: EventTimes,
  change: { start?: string | null; end?: string | null; all_day?: boolean | null }
): EventTimes {
  const allDay = change.all_day ?? (change.start ? DAY.test(change.start.trim()) : current.all_day);
  if (allDay !== current.all_day) {
    return eventTimes({ start: change.start ?? current.start, end: change.end, all_day: allDay });
  }
  if (allDay) {
    const lastDay = current.end === current.start ? current.start : shiftDay(current.end, -1);
    const length = Math.round((Date.parse(lastDay) - Date.parse(current.start)) / 86_400_000);
    const start = change.start ? parseDay(change.start, "start") : current.start;
    const end = change.end ?? (change.start ? shiftDay(start, length) : lastDay);
    return eventTimes({ start, end, all_day: true });
  }
  const length = Date.parse(current.end) - Date.parse(current.start);
  const start = change.start ?? current.start;
  const end = change.end ?? (change.start ? new Date(parseInstant(start, "start").getTime() + length).toISOString() : current.end);
  return eventTimes({ start, end, all_day: false });
}

const TIME = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit" });

/** "2026-05-04 15:00–16:00", "2026-05-04 (all day)", "2026-05-04 to 2026-05-06 (all day)". */
export function formatEventTimes(event: EventTimes): string {
  if (event.all_day) {
    const last = event.end > event.start ? shiftDay(event.end, -1) : event.start;
    return last === event.start ? `${event.start} (all day)` : `${event.start} to ${last} (all day)`;
  }
  const start = new Date(event.start);
  const end = new Date(event.end);
  const endDay = dayOf(end) === dayOf(start) ? "" : `${dayOf(end)} `;
  return `${dayOf(start)} ${TIME.format(start)}–${endDay}${TIME.format(end)}`;
}
