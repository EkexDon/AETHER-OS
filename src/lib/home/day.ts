/** The day as one picture: the arc on Today, its one-line summary and the evening wrap-up. */
import type { CalendarEvent, Project } from "../../types";
import { isEventNow, isEventPast } from "./agenda";
import { formatTime } from "./format";

/** The hours the arc spans, sunrise to sunset. */
export const ARC_START = 6;
export const ARC_END = 22;
/** Height of the arc's top in percent of the hero. */
const ARC_HEIGHT = 40;
const ARC_INSET = 5;

/** Where an hour sits on the arc, in percent from the left and from the bottom. */
export function arcPoint(hour: number): { x: number; y: number } {
  const t = Math.min(1, Math.max(0, (hour - ARC_START) / (ARC_END - ARC_START)));
  return { x: ARC_INSET + t * (100 - 2 * ARC_INSET), y: Math.sin(Math.PI * t) * ARC_HEIGHT };
}

/** The arc as an SVG path in a 100 × 100 box. */
export function arcPath(steps = 48): string {
  return Array.from({ length: steps + 1 }, (_, i) => {
    const { x, y } = arcPoint(ARC_START + (i / steps) * (ARC_END - ARC_START));
    return `${i === 0 ? "M" : "L"}${x.toFixed(2)} ${(100 - y).toFixed(2)}`;
  }).join(" ");
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** One or two sentences about the day: how much there is, and what is next. */
export function daySummary(events: CalendarEvent[], openTasks: number, now: Date): string {
  const ahead = events.filter((e) => !isEventPast(e, now));
  const parts = [ahead.length > 0 && plural(ahead.length, "event"), openTasks > 0 && plural(openTasks, "task")].filter(Boolean);
  const amount = parts.length > 0 ? `${parts.join(" and ")} for today.` : "Nothing left for today.";
  const running = ahead.find((e) => isEventNow(e, now));
  if (running) return `${amount} ${running.title} is on until ${formatTime(new Date(running.end))}.`;
  const next = nextEvent(ahead, now);
  return next ? `${amount} Next: ${next.title} at ${formatTime(new Date(next.start))}.` : amount;
}

/** The next timed event that has not started yet. */
export function nextEvent(events: CalendarEvent[], now: Date): CalendarEvent | null {
  return events.find((e) => !e.all_day && new Date(e.start).getTime() > now.getTime()) ?? null;
}

/** From this hour on, Today offers to wrap up the day. */
export const EVENING_HOUR = 17;

/** Projects with changes that are not committed yet, most recently used first. */
export function uncommittedProjects(projects: Project[]): Project[] {
  return projects
    .filter((p) => p.git_status !== null && p.git_status !== "clean")
    .sort((a, b) => (b.last_commit_date ?? 0) - (a.last_commit_date ?? 0));
}
