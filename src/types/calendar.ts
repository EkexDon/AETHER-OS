/** Calendar types — mirror `engine/calendar.rs`, `calendar_ics.rs`, `calendar_notifier.rs`. */

/** A repeat rule (mirrors `engine/recurrence.rs`). */
export interface Recurrence {
  freq: "daily" | "weekly" | "monthly" | "yearly";
  /** Every `interval` days / weeks / months / years (>= 1). */
  interval: number;
  /** Weekly only: 0 = Monday .. 6 = Sunday. Empty = weekday of the start. */
  by_weekday: number[];
  /** Last possible occurrence date "YYYY-MM-DD" (inclusive). */
  until: string | null;
  /** Total number of occurrences, counted before exceptions are removed. */
  count: number | null;
}

/** A calendar event. */
export interface CalendarEvent {
  id: string;
  uid: string;
  title: string;
  description: string;
  all_day: boolean;
  /** "YYYY-MM-DD" when all_day, RFC3339 timestamp when timed */
  start: string;
  /** Same format as start. Always present (single-day events have end == start + duration). */
  end: string;
  /** Optional deadline. Same format as start. */
  due: string | null;
  /** Hex like "#3b82f6" */
  color: string;
  tags: string[];
  attendees: string[];
  location: string | null;
  /** Set when the event was created from a vault note context by the AI. */
  source_note_path: string | null;
  created_at: string;
  updated_at: string;
  /** Repeat rule; absent or null for a single event. */
  recurrence?: Recurrence | null;
  /** Occurrence dates "YYYY-MM-DD" of a series that are skipped. */
  exceptions?: string[];
  /** Set on a single occurrence that was edited apart from its series. */
  recurring_event_id?: string | null;
  /** Only on objects from `expandEvents`: id of the stored series. */
  series_id?: string;
  /** Only on objects from `expandEvents`: local date of this occurrence. */
  occurrence_date?: string;
}

/** Partial update for `cmd_update_calendar_event` (snake_case, nested struct). */
export interface CalendarEventPatch {
  title?: string;
  description?: string;
  all_day?: boolean;
  start?: string;
  end?: string;
  due?: string | null;
  color?: string;
  tags?: string[];
  attendees?: string[];
  location?: string | null;
  /** Absent = leave, null = stop repeating. */
  recurrence?: Recurrence | null;
  exceptions?: string[];
}

/** Calendar layout mode. */
export type CalendarView = "month" | "week" | "day";

/** Outcome of an `.ics` import. */
export interface IcsImportResult {
  added: number;
  updated: number;
  skipped: number;
  errors: string[];
}

/** Desktop notification reminders for upcoming events. */
export interface ReminderSettings {
  enabled: boolean;
  lead_times_minutes: number[];
}
