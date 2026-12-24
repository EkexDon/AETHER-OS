/** Things to ask right now, taken from the real day instead of a fixed list. */
import type { CalendarEvent, TaskItem } from "../../types";
import { eventsBetween } from "../home/agenda";
import { dayOf } from "./eventTimes";
import type { ScreenItem } from "./screen";

export interface Suggestion {
  /** On the button. */
  label: string;
  /** What is asked. */
  ask: string;
}

const MAX = 4;
const quoted = (text: string) => `“${text.length > 34 ? `${text.slice(0, 33)}…` : text}”`;

export function suggestions(screen: ScreenItem[], events: CalendarEvent[], tasks: TaskItem[], now: Date): Suggestion[] {
  const out: Suggestion[] = [];
  const add = (label: string, ask = label) => out.push({ label, ask });
  const has = (kind: ScreenItem["kind"]) => screen.find((s) => s.kind === kind);
  if (has("selection")) {
    add("Make the selection clearer", "Rewrite the selected text so it is clearer and shorter, and put it into the note.");
    add("Explain the selection", "Explain the selected text in simple words.");
  } else if (has("note")) {
    add("Summarise this note");
    add("Make flashcards from this note");
  }
  if (has("file")) {
    add(`Explain ${has("file")!.label}`, "Explain what is open here in simple words.");
    add("What did I change here?", "What did I change in this project since the last commit? Explain it shortly.");
  }
  if (has("page")) add("Summarise this page");

  const today = dayOf(now);
  const next = eventsBetween(events, today, today)
    .filter((e) => !e.all_day && new Date(e.start) > now)
    .sort((a, b) => a.start.localeCompare(b.start))[0];
  if (next) add(`Prepare me for ${quoted(next.title)}`, `Prepare me for “${next.title}” today: what is it about, and what do my notes and tasks say?`);
  const overdue = tasks.filter((t) => t.status !== "done" && t.due_date && t.due_date.slice(0, 10) < today).length;
  if (overdue > 0) {
    add(
      overdue === 1 ? "Find a new day for my overdue task" : `Find new days for my ${overdue} overdue tasks`,
      "Look at my overdue tasks and my calendar and move each task to a day that has room for it."
    );
  }
  if (now.getHours() < 14) add("Plan my day", "Plan my day around my events and what is due. Keep it realistic.");
  else if (now.getHours() < 18) add("What should I do next?");
  else add("What did I get done today?");
  add("What did I write about this week?");
  return out.slice(0, MAX);
}
