/** Geometry of a day column: which events overlap and where each block goes. */
import type { CalendarEvent } from "../../types/calendar";
import { toIsoDate } from "../vaulttasks/dates";

const DAY_MINUTES = 24 * 60;
const MIN_HEIGHT_PX = 26;

/** One timed event placed in a day column. */
export interface TimedEventLayout {
  event: CalendarEvent;
  top: number;
  height: number;
  leftPercent: number;
  widthPercent: number;
  isCompact: boolean;
}

/** The part of a timed event that lies on local day `day`, in minutes; null when none does. */
export function minutesOn(event: CalendarEvent, day: string): { start: number; end: number } | null {
  const start = new Date(event.start);
  const end = new Date(event.end);
  if (event.all_day || Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return null;
  const startDay = toIsoDate(start);
  const endDay = toIsoDate(end);
  if (startDay > day || endDay < day) return null;
  const from = startDay < day ? 0 : start.getHours() * 60 + start.getMinutes();
  const to = endDay > day ? DAY_MINUTES : end.getHours() * 60 + end.getMinutes();
  // Ends at midnight of the next day: nothing left on that day.
  if (to === 0 && startDay < day) return null;
  return { start: from, end: to > from ? to : Math.min(DAY_MINUTES, from + 30) };
}

/** Place the timed events of `day`; overlapping ones share the width. */
export function layoutDay(events: CalendarEvent[], day: string, hourHeightPx: number): TimedEventLayout[] {
  const parsed = events
    .map((event) => ({ event, minutes: minutesOn(event, day) }))
    .filter((p): p is { event: CalendarEvent; minutes: { start: number; end: number } } => p.minutes !== null)
    .sort((a, b) => a.minutes.start - b.minutes.start || b.minutes.end - a.minutes.end);

  const layouts: TimedEventLayout[] = [];
  let cluster: { item: (typeof parsed)[number]; lane: number }[] = [];
  let lanes: number[] = [];

  const flush = () => {
    for (const { item, lane } of cluster) {
      const { start, end } = item.minutes;
      const height = Math.max(MIN_HEIGHT_PX, (end - start) * (hourHeightPx / 60));
      layouts.push({
        event: item.event,
        top: start * (hourHeightPx / 60),
        height,
        leftPercent: (lane / lanes.length) * 100,
        widthPercent: 100 / lanes.length,
        isCompact: height < 42,
      });
    }
    cluster = [];
    lanes = [];
  };

  for (const item of parsed) {
    const { start, end } = item.minutes;
    if (lanes.length > 0 && start >= Math.max(...lanes)) flush();
    const free = lanes.findIndex((laneEnd) => laneEnd <= start);
    const lane = free >= 0 ? free : lanes.length;
    lanes[lane] = end;
    cluster.push({ item, lane });
  }
  flush();
  return layouts;
}
