/**
 * Repeating events: pure expansion and the text around it.
 *
 * Mirrors `src-tauri/src/engine/recurrence.rs`; both are checked against
 * `__fixtures__/recurrence.json`. iCalendar semantics: monthly on the 31st
 * skips shorter months, yearly Feb 29 only fires in leap years, `count`
 * counts occurrences before exceptions are removed. Timed occurrences keep
 * the local wall-clock time of the first event across DST changes.
 */
import type { CalendarEvent, Recurrence } from "../../types/calendar";

/** One concrete occurrence; `start`/`end` use the format of the event's. */
export interface Occurrence {
  /** Local date of the occurrence start, "YYYY-MM-DD". */
  date: string;
  start: string;
  end: string;
}

const DAY_MS = 86_400_000;
const MAX_PERIODS = 200_000;
const MAX_RESULTS = 5_000;

export const WEEKDAY_NAMES = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

const pad = (n: number, width = 2) => String(n).padStart(width, "0");

/** Days since 1970-01-01 (proleptic, zone-free); overflowing days roll over. */
function dayNumber(year: number, month0: number, day: number): number {
  const d = new Date(0);
  d.setUTCFullYear(year, month0, day);
  return Math.floor(d.getTime() / DAY_MS);
}

/** "YYYY-MM-DD" → day number. */
export function parseDay(date: string): number {
  return dayNumber(Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1, Number(date.slice(8, 10)));
}

/** Day number → "YYYY-MM-DD". */
export function formatDay(day: number): string {
  const d = new Date(day * DAY_MS);
  return `${pad(d.getUTCFullYear(), 4)}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

/** "YYYY-MM-DD" moved by `days`. */
export const addDaysTo = (date: string, days: number) => formatDay(parseDay(date) + days);

/** 0 = Monday .. 6 = Sunday. (1970-01-01 was a Thursday.) */
export const weekdayOf = (date: string) => (((parseDay(date) + 3) % 7) + 7) % 7;

/** Local date of an instant, "YYYY-MM-DD". */
export function localDay(d: Date): string {
  return `${pad(d.getFullYear(), 4)}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** RFC3339 with the local offset. */
export function toLocalRfc3339(d: Date): string {
  const offset = -d.getTimezoneOffset();
  const abs = Math.abs(offset);
  return `${localDay(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}${offset < 0 ? "-" : "+"}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`;
}

/**
 * Rule dates within `lower..=upper` (inclusive) for a series starting on
 * `start`, before exceptions are removed. Bounded for any window.
 */
export function ruleDates(rule: Recurrence, start: string, lower: string, upper: string): string[] {
  const first = parseDay(start);
  const from = parseDay(lower);
  const to = Math.min(parseDay(upper), rule.until ? parseDay(rule.until) : Number.MAX_SAFE_INTEGER);
  const interval = Math.max(1, Math.floor(rule.interval) || 1);
  const year = Number(start.slice(0, 4));
  const month0 = Number(start.slice(5, 7)) - 1;
  const dom = Number(start.slice(8, 10));
  const monday = first - weekdayOf(start);
  const weekdays = rule.by_weekday.length ? [...rule.by_weekday].sort((a, b) => a - b) : [weekdayOf(start)];

  /** First day of period `k` and the dates the rule yields inside it. */
  const period = (k: number): [number, number[]] => {
    const step = k * interval;
    switch (rule.freq) {
      case "daily":
        return [first + step, [first + step]];
      case "weekly": {
        const week = monday + step * 7;
        return [week, weekdays.map((w) => week + w)];
      }
      case "monthly": {
        const floor = dayNumber(year, month0 + step, 1);
        const date = dayNumber(year, month0 + step, dom);
        return [floor, date < dayNumber(year, month0 + step + 1, 1) ? [date] : []];
      }
      case "yearly": {
        const date = dayNumber(year + step, month0, dom);
        const exists = date < dayNumber(year + step, month0 + 1, 1);
        return [dayNumber(year + step, 0, 1), exists ? [date] : []];
      }
    }
  };

  // With a count every occurrence from the start has to be counted;
  // otherwise jump close to the window.
  let k0 = 0;
  if (rule.count == null && from > first) {
    const days = from - first;
    const units =
      rule.freq === "daily"
        ? days
        : rule.freq === "weekly"
          ? Math.floor(days / 7)
          : rule.freq === "monthly"
            ? (Number(lower.slice(0, 4)) - year) * 12 + Number(lower.slice(5, 7)) - 1 - month0
            : Number(lower.slice(0, 4)) - year;
    k0 = Math.max(0, Math.floor(units / interval) - 1);
  }

  const last = dayNumber(9999, 11, 31);
  const out: string[] = [];
  let generated = 0;
  for (let k = k0; k < k0 + MAX_PERIODS; k++) {
    const [floor, dates] = period(k);
    if (!Number.isFinite(floor) || floor > to || floor > last) break;
    for (const date of dates) {
      if (date < first) continue;
      if ((rule.count != null && generated >= rule.count) || date > to) return out;
      generated++;
      if (date >= from) {
        out.push(formatDay(date));
        if (out.length >= MAX_RESULTS) return out;
      }
    }
  }
  return out;
}

/**
 * Occurrences of `event` overlapping the dates `fromDate..=toDate`
 * ("YYYY-MM-DD"). A non-repeating event counts as one occurrence.
 */
export function expandOccurrences(event: CalendarEvent, fromDate: string, toDate: string): Occurrence[] {
  const rule = event.recurrence ?? null;
  let startDate: string;
  let endDate: string;
  let wall: Date | null = null;
  let duration = 0;
  if (event.all_day) {
    startDate = event.start.slice(0, 10);
    endDate = event.end.slice(0, 10);
  } else {
    wall = new Date(event.start);
    const end = new Date(event.end);
    if (Number.isNaN(wall.getTime()) || Number.isNaN(end.getTime())) return [];
    duration = end.getTime() - wall.getTime();
    startDate = localDay(wall);
    endDate = localDay(end);
  }
  const span = Math.max(0, parseDay(endDate) - parseDay(startDate));
  if (!Number.isFinite(span)) return [];
  const lower = addDaysTo(fromDate, -span);
  const dates = rule
    ? ruleDates(rule, startDate, lower, toDate)
    : startDate >= lower && startDate <= toDate
      ? [startDate]
      : [];
  const skipped = new Set(rule ? (event.exceptions ?? []) : []);
  return dates
    .filter((date) => !skipped.has(date))
    .map((date) => {
      if (!wall) return { date, start: date, end: addDaysTo(date, span) };
      const start = new Date(wall);
      start.setFullYear(Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1, Number(date.slice(8, 10)));
      // setFullYear keeps the time of day; restore it if the first event's
      // date and this one sit on different sides of a DST change.
      start.setHours(wall.getHours(), wall.getMinutes(), wall.getSeconds(), 0);
      return { date, start: toLocalRfc3339(start), end: toLocalRfc3339(new Date(start.getTime() + duration)) };
    });
}

/** Move a deadline by whole days, keeping its format. */
export function shiftDue(due: string | null, days: number): string | null {
  if (!due || days === 0) return due;
  if (due.length === 10) return addDaysTo(due, days);
  const d = new Date(due);
  d.setDate(d.getDate() + days);
  return toLocalRfc3339(d);
}

/**
 * Turn stored events into the events to display between two dates
 * ("YYYY-MM-DD", inclusive). This is the function every feature that lists
 * events by day should use.
 *
 * - Non-repeating events are returned unchanged and **not** filtered by the
 *   window.
 * - Each series is replaced by one object per occurrence in the window, with
 *   `id` = `<seriesId>@<date>`, `series_id`, `occurrence_date` and concrete
 *   `start` / `end` (and `due` moved along with them). Never send an
 *   occurrence `id` to the backend; use `series_id`.
 *
 * The result is sorted by start time.
 */
export function expandEvents(events: CalendarEvent[], from: string, to: string): CalendarEvent[] {
  const out: CalendarEvent[] = [];
  for (const event of events) {
    if (!event.recurrence) {
      out.push(event);
      continue;
    }
    const anchor = event.all_day ? event.start.slice(0, 10) : localDay(new Date(event.start));
    for (const o of expandOccurrences(event, from, to)) {
      out.push({
        ...event,
        id: `${event.id}@${o.date}`,
        series_id: event.id,
        occurrence_date: o.date,
        start: o.start,
        end: o.end,
        due: shiftDue(event.due, parseDay(o.date) - parseDay(anchor)),
      });
    }
  }
  const time = (e: CalendarEvent) => new Date(e.all_day ? `${e.start}T00:00:00` : e.start).getTime();
  return out.sort((a, b) => time(a) - time(b));
}

const displayDate = (date: string) =>
  `${Number(date.slice(8, 10))} ${MONTH_NAMES[Number(date.slice(5, 7)) - 1]} ${date.slice(0, 4)}`;

/** Human summary, e.g. "Every 2 weeks on Tue, Thu until 31 Mar 2027". */
export function describeRecurrence(rule: Recurrence, start: string): string {
  const n = rule.interval;
  const unit = { daily: "day", weekly: "week", monthly: "month", yearly: "year" }[rule.freq];
  const adverb = { daily: "Daily", weekly: "Weekly", monthly: "Monthly", yearly: "Yearly" }[rule.freq];
  let text = n === 1 ? adverb : `Every ${n} ${unit}s`;
  if (rule.freq === "weekly") {
    const days = rule.by_weekday.length ? [...rule.by_weekday].sort((a, b) => a - b) : [weekdayOf(start)];
    if (n === 1 && days.join() === "0,1,2,3,4") text = "Every weekday";
    else text += ` on ${days.map((d) => WEEKDAY_NAMES[d]).join(", ")}`;
  } else if (rule.freq === "monthly") {
    text += ` on day ${Number(start.slice(8, 10))}`;
  } else if (rule.freq === "yearly") {
    text += ` on ${Number(start.slice(8, 10))} ${MONTH_NAMES[Number(start.slice(5, 7)) - 1]}`;
  }
  if (rule.until) text += ` until ${displayDate(rule.until)}`;
  if (rule.count != null) text += `, ${rule.count} ${rule.count === 1 ? "time" : "times"}`;
  return text;
}

/** Choices of the "Repeats" select. */
export type RepeatPreset =
  | "none"
  | "daily"
  | "weekdays"
  | "weekly"
  | "biweekly"
  | "monthly"
  | "yearly"
  | "custom";

/** Editable form of a rule. */
export interface RepeatDraft {
  preset: RepeatPreset;
  freq: Recurrence["freq"];
  interval: string;
  /** Empty = follow the weekday of the start date. */
  weekdays: number[];
  end: "never" | "on" | "after";
  until: string;
  count: string;
}

/** Form state for an existing (or missing) rule. */
export function draftFromRule(rule: Recurrence | null | undefined, start: string): RepeatDraft {
  const draft: RepeatDraft = {
    preset: "none",
    freq: "weekly",
    interval: "1",
    weekdays: [],
    end: "never",
    until: addDaysTo(start, 90),
    count: "10",
  };
  if (!rule) return draft;
  const { freq, interval, by_weekday } = rule;
  let preset: RepeatPreset = "custom";
  if (interval === 1 && freq === "weekly" && by_weekday.join() === "0,1,2,3,4") preset = "weekdays";
  else if (freq === "weekly" && interval <= 2) preset = interval === 1 ? "weekly" : "biweekly";
  else if (interval === 1) preset = freq;
  return {
    ...draft,
    preset,
    freq,
    interval: String(interval),
    weekdays: [...by_weekday],
    end: rule.until ? "on" : rule.count != null ? "after" : "never",
    until: rule.until ?? draft.until,
    count: rule.count != null ? String(rule.count) : draft.count,
  };
}

/**
 * The rule a form state stands for. `rule` is null for "Does not repeat";
 * `error` is set when the form cannot be saved.
 */
export function ruleFromDraft(draft: RepeatDraft, start: string): { rule: Recurrence | null; error: string | null } {
  if (draft.preset === "none") return { rule: null, error: null };
  const fail = (error: string) => ({ rule: null, error });
  const freq: Recurrence["freq"] =
    draft.preset === "custom"
      ? draft.freq
      : draft.preset === "weekdays" || draft.preset === "biweekly"
        ? "weekly"
        : draft.preset;
  const interval = draft.preset === "custom" ? Number(draft.interval) : draft.preset === "biweekly" ? 2 : 1;
  if (!Number.isInteger(interval) || interval < 1 || interval > 1000) return fail("Repeat interval must be 1 to 1000");
  let by_weekday: number[] = [];
  if (draft.preset === "weekdays") by_weekday = [0, 1, 2, 3, 4];
  else if (freq === "weekly") {
    by_weekday = [...draft.weekdays].sort((a, b) => a - b);
    // Only the start's own weekday means "follow the start".
    if (by_weekday.length === 1 && by_weekday[0] === weekdayOf(start)) by_weekday = [];
  }
  const rule: Recurrence = { freq, interval, by_weekday, until: null, count: null };
  if (draft.end === "on") {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(draft.until) || draft.until < start) {
      return fail("The repeat end date must not be before the start");
    }
    rule.until = draft.until;
  } else if (draft.end === "after") {
    const count = Number(draft.count);
    if (!Number.isInteger(count) || count < 1 || count > 10000) return fail("Number of occurrences must be 1 to 10000");
    rule.count = count;
  }
  return { rule, error: null };
}
