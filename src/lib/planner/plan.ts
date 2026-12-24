/**
 * The planner's view of the day: board tasks and note checkboxes in one
 * list, grouped by when they are due, plus free time between events.
 */
import type { CalendarEvent, TaskItem, TaskPriority, TaskProject, VaultTaskItem } from "../../types";
import { minutesOn } from "../calendar/dayLayout";
import { addDaysIso, formatShortDate, noteLabel, todayIso } from "../vaulttasks/dates";
import { PRIORITY_RANK, taskKey } from "../vaulttasks/filters";
import { plainTaskTitle } from "../vaulttasks/segments";

/** An open task from a board or a note. */
export interface PlannerTask {
  /** Stable while the task stays where it is: `board:<id>` or `note:<path>:<line>`. */
  key: string;
  title: string;
  /** `YYYY-MM-DD` or null. */
  due: string | null;
  priority: TaskPriority;
  /** Project or note name. */
  source: string;
  color: string | null;
  board?: TaskItem;
  note?: VaultTaskItem;
}

/** Open tasks of all boards and notes. */
export function plannerTasks(board: TaskItem[], projects: TaskProject[], notes: VaultTaskItem[]): PlannerTask[] {
  const byId = new Map(projects.map((p) => [p.id, p]));
  return [
    ...board
      .filter((t) => t.status !== "done")
      .map((t) => ({
        key: `board:${t.id}`,
        title: t.title,
        due: t.due_date?.slice(0, 10) || null,
        priority: t.priority,
        source: byId.get(t.project_id)?.name ?? "Tasks",
        color: byId.get(t.project_id)?.color ?? null,
        board: t,
      })),
    ...notes
      .filter((t) => t.status === "todo" || t.status === "in_progress")
      .map((t) => ({
        key: `note:${taskKey(t)}`,
        title: plainTaskTitle(t.text_clean) || t.text_clean,
        due: t.due,
        priority: t.priority,
        source: noteLabel(t.note_name, todayIso()),
        color: null,
        note: t,
      })),
  ];
}

/** A heading with its tasks. */
export interface PlannerSection {
  id: "overdue" | "today" | "tomorrow" | "week" | "later" | "none";
  label: string;
  tasks: PlannerTask[];
}

const byUrgency = (a: PlannerTask, b: PlannerTask) =>
  (a.due ?? "9999").localeCompare(b.due ?? "9999") ||
  PRIORITY_RANK[b.priority] - PRIORITY_RANK[a.priority] ||
  a.title.localeCompare(b.title);

/** Group tasks by due date; empty sections are left out, except Today. */
export function planSections(tasks: PlannerTask[], today: string): PlannerSection[] {
  const tomorrow = addDaysIso(today, 1);
  const week = addDaysIso(today, 7);
  const sectionOf = (due: string | null): PlannerSection["id"] => {
    if (!due) return "none";
    if (due < today) return "overdue";
    if (due === today) return "today";
    if (due === tomorrow) return "tomorrow";
    return due <= week ? "week" : "later";
  };
  const sections: PlannerSection[] = [
    { id: "overdue", label: "Overdue", tasks: [] },
    { id: "today", label: "Today", tasks: [] },
    { id: "tomorrow", label: "Tomorrow", tasks: [] },
    { id: "week", label: "Next 7 days", tasks: [] },
    { id: "later", label: "Later", tasks: [] },
    { id: "none", label: "No date", tasks: [] },
  ];
  const byId = new Map(sections.map((s) => [s.id, s]));
  for (const task of [...tasks].sort(byUrgency)) byId.get(sectionOf(task.due))?.tasks.push(task);
  return sections.filter((s) => s.id === "today" || s.tasks.length > 0);
}

/** First and last minute of the day that automatic planning uses. */
export const WORK_HOURS = { from: 8 * 60, to: 20 * 60 } as const;
/** Snap of drops and suggestions in the timeline. */
export const SLOT_MINUTES = 15;

/**
 * The first gap of `minutes` between the timed events of `day` inside
 * {@link WORK_HOURS}, not before `now` when the day is today. Null when the
 * day is full.
 */
export function freeSlot(events: CalendarEvent[], day: string, minutes: number, now?: Date): number | null {
  let start: number = WORK_HOURS.from;
  if (now) start = Math.max(start, Math.ceil((now.getHours() * 60 + now.getMinutes()) / SLOT_MINUTES) * SLOT_MINUTES);
  const busy = events
    .map((e) => minutesOn(e, day))
    .filter((m): m is { start: number; end: number } => m !== null)
    .sort((a, b) => a.start - b.start);
  for (const block of busy) {
    if (block.end <= start) continue;
    if (block.start - start >= minutes) break;
    start = Math.ceil(block.end / SLOT_MINUTES) * SLOT_MINUTES;
  }
  return start + minutes <= WORK_HOURS.to ? start : null;
}

/** Every gap of at least `minutes` between the timed events of `day`, inside {@link WORK_HOURS}. */
export function freeSlots(events: CalendarEvent[], day: string, minutes: number, now?: Date): { start: number; end: number }[] {
  let start: number = WORK_HOURS.from;
  if (now) start = Math.max(start, Math.ceil((now.getHours() * 60 + now.getMinutes()) / SLOT_MINUTES) * SLOT_MINUTES);
  const busy = events
    .map((e) => minutesOn(e, day))
    .filter((m): m is { start: number; end: number } => m !== null)
    .sort((a, b) => a.start - b.start);
  const slots: { start: number; end: number }[] = [];
  for (const block of [...busy, { start: WORK_HOURS.to, end: WORK_HOURS.to }]) {
    const end = Math.min(block.start, WORK_HOURS.to);
    if (end - start >= minutes) slots.push({ start, end });
    start = Math.max(start, block.end);
  }
  return slots;
}

/** `HH:MM` of a minute of the day. */
export function clock(minute: number): string {
  return `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`;
}

/** When a task is blocked in the calendar on `day` (an event with its title), e.g. "14:00". */
export function plannedAt(task: PlannerTask, events: CalendarEvent[], day: string): string | null {
  const title = task.title.trim().toLowerCase();
  const event = events.find((e) => !e.all_day && e.title.trim().toLowerCase() === title && minutesOn(e, day));
  const minutes = event && minutesOn(event, day);
  return minutes ? clock(minutes.start) : null;
}

const WEEKDAYS: Record<string, number> = {
  monday: 1, mon: 1, montag: 1, mo: 1,
  tuesday: 2, tue: 2, dienstag: 2, di: 2,
  wednesday: 3, wed: 3, mittwoch: 3, mi: 3,
  thursday: 4, thu: 4, donnerstag: 4, do: 4,
  friday: 5, fri: 5, freitag: 5, fr: 5,
  saturday: 6, sat: 6, samstag: 6, sa: 6,
  sunday: 0, sun: 0, sonntag: 0, so: 0,
};
/** Two-letter forms double as German words ("so", "do", "mi"): only accepted after "am"/"on". */
const AMBIGUOUS = new Set(["mo", "di", "mi", "do", "fr", "sa", "so", "sun", "sat", "wed"]);

/** What the quick-add line means. */
export interface QuickTask {
  title: string;
  due: string | null;
  priority: TaskPriority;
}

function parseDatePhrase(phrase: string, today: string): string | null {
  const text = phrase.toLowerCase().trim();
  if (text === "today" || text === "heute") return today;
  if (text === "tomorrow" || text === "morgen") return addDaysIso(today, 1);
  if (text === "übermorgen") return addDaysIso(today, 2);
  if (text === "next week" || text === "nächste woche") {
    const weekday = new Date(`${today}T12:00:00`).getDay();
    return addDaysIso(today, ((8 - weekday) % 7) || 7);
  }
  const inDays = /^in (\d{1,3}) (day|tag|week|woche)(s|en?|n)?$/.exec(text);
  if (inDays) return addDaysIso(today, Number(inDays[1]) * (/^[wW]/.test(inDays[2]) ? 7 : 1));
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return valid(text);
  const german = /^(\d{1,2})\.(\d{1,2})\.(\d{4})?$/.exec(text);
  if (german) {
    const month = german[2].padStart(2, "0");
    const day = german[1].padStart(2, "0");
    if (german[3]) return valid(`${german[3]}-${month}-${day}`);
    const thisYear = valid(`${today.slice(0, 4)}-${month}-${day}`);
    return thisYear && thisYear < today ? valid(`${Number(today.slice(0, 4)) + 1}-${month}-${day}`) : thisYear;
  }
  const named = /^(on |am |next |nächsten |kommenden )?([a-zäöü]+)$/.exec(text);
  const weekday = named ? WEEKDAYS[named[2]] : undefined;
  if (named && weekday !== undefined && (named[1] || !AMBIGUOUS.has(named[2]))) {
    const current = new Date(`${today}T12:00:00`).getDay();
    return addDaysIso(today, ((weekday - current + 7) % 7) || 7);
  }
  return null;
}

/** `18 Uhr`, `um 18:30`, `at 6pm` or `18:00` at the end of a line, as `HH:MM`. */
function takeTime(line: string): { rest: string; time: string | null } {
  const match = /^(.*?\S)\s+(?:(um|at)\s+)?(\d{1,2})(?:[:.](\d{2}))?\s*(uhr|am|pm)?$/i.exec(line);
  if (match) {
    const [, rest, lead, h, m, unit] = match;
    // A bare number ("Kapitel 2") is not a time.
    if (lead || unit || (m && line.includes(":"))) {
      const half = unit?.toLowerCase();
      const hour = half === "pm" || half === "am" ? (Number(h) % 12) + (half === "pm" ? 12 : 0) : Number(h);
      if (hour < 24 && Number(m ?? 0) < 60) return { rest, time: clock(hour * 60 + Number(m ?? 0)) };
    }
  }
  return { rest: line, time: null };
}

/** The date at the end of a line, and the words before it. */
function takeDate(line: string, today: string): { title: string; due: string } | null {
  const words = line.split(" ");
  for (let count = Math.min(3, words.length - 1); count >= 1; count--) {
    const phrase = words.slice(-count).join(" ").replace(/^(bis|by|until|due) /i, "");
    const due = parseDatePhrase(phrase, today);
    if (!due) continue;
    const title = words.slice(0, -count).join(" ").replace(/\s+(bis|by|until|due)$/i, "");
    return { title, due };
  }
  return null;
}

function valid(iso: string): string | null {
  return addDaysIso(iso, 0) === iso ? iso : null;
}

/**
 * Read `Call Anna tomorrow !high` (or `… am Freitag !hoch`, `… 24.12.`,
 * `… in 3 days`, `Abgabe bis Freitag 18 Uhr`). A date counts only at the end
 * of the line (tags may follow), so words like "tomorrow" inside a title stay
 * part of it. To-dos have no time of day, so a time stays in the title.
 */
export function parseQuickTask(input: string, today: string): QuickTask {
  let title = input.trim().replace(/\s+/g, " ");
  let priority: TaskPriority = "none";
  const PRIORITIES: Record<string, TaskPriority> = {
    low: "low", niedrig: "low", medium: "medium", mittel: "medium", high: "high", hoch: "high", urgent: "urgent", dringend: "urgent",
  };
  title = title
    .replace(/(^|\s)!([a-zA-Z]+)(?=\s|$)/g, (whole, before: string, word: string) => {
      const found = PRIORITIES[word.toLowerCase()];
      if (!found) return whole;
      priority = found;
      return before;
    })
    .replace(/\s+/g, " ")
    .trim();
  const tags = /(\s+#[^\s#]+)+$/.exec(title)?.[0] ?? "";
  const bare = title.slice(0, title.length - tags.length);
  const { rest, time } = takeTime(bare);
  const dated = takeDate(rest, today);
  if (!dated) return { title, due: null, priority };
  return { title: `${dated.title}${time ? ` ${time}` : ""}${tags}`, due: dated.due, priority };
}

/** "Fri, Dec 25" for a due date. */
export function dueText(due: string, today: string): string {
  const weekday = new Intl.DateTimeFormat("en-US", { weekday: "short" }).format(new Date(`${due}T12:00:00`));
  return `${weekday}, ${formatShortDate(due, today)}`;
}
