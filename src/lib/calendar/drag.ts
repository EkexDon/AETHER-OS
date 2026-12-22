/** Times of events moved, resized or drawn on the week and day grid. */

/** Grid snap in minutes. */
export const DRAG_STEP = 15;

export const snap = (minutes: number) => Math.round(minutes / DRAG_STEP) * DRAG_STEP;

/** `iso` shifted by whole days and minutes of local wall-clock time. */
export function shiftIso(iso: string, days: number, minutes: number): string {
  const date = new Date(iso);
  date.setDate(date.getDate() + days);
  date.setMinutes(date.getMinutes() + minutes);
  return date.toISOString();
}

/** New start and end after moving the whole event. */
export function movedTimes(event: { start: string; end: string }, days: number, minutes: number) {
  return { start: shiftIso(event.start, days, minutes), end: shiftIso(event.end, days, minutes) };
}

/** New start and end after dragging the lower edge; never shorter than one step. */
export function resizedTimes(event: { start: string; end: string }, minutes: number) {
  const shortest = new Date(event.start).getTime() + DRAG_STEP * 60_000;
  const end = Math.max(shortest, new Date(event.end).getTime() + minutes * 60_000);
  return { start: new Date(event.start).toISOString(), end: new Date(end).toISOString() };
}

/** The block drawn between two minutes of a day, in either direction. */
export function drawnRange(from: number, to: number): { start: number; end: number } {
  const start = Math.floor(Math.min(from, to) / DRAG_STEP) * DRAG_STEP;
  const end = Math.ceil(Math.max(from, to) / DRAG_STEP) * DRAG_STEP;
  return { start, end: Math.min(24 * 60 - 1, Math.max(end, start + DRAG_STEP)) };
}
