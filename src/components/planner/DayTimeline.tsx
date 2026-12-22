import { useEffect, useMemo, useRef, useState, type CSSProperties, type DragEvent } from "react";
import { Repeat } from "lucide-react";
import type { CalendarEvent } from "../../types";
import { eventTimeLabel } from "../../lib/home/agenda";
import { layoutDay } from "../../lib/calendar/dayLayout";
import { clock, SLOT_MINUTES } from "../../lib/planner/plan";
import { BLOCK_MINUTES } from "../../lib/plannerStore";
import { cx } from "../../ui";
import { draggedTask, isTaskDrag } from "./dnd";

const HOUR_PX = 48;
const DAY_MINUTES = 24 * 60;

interface DayTimelineProps {
  day: string;
  /** Minutes since midnight when `day` is today, else null. */
  nowMinute: number | null;
  /** Events of the day, repeating ones expanded. */
  events: CalendarEvent[];
  onOpenEvent: (event: CalendarEvent) => void;
  onCreateAt: (time: string) => void;
  onDropTask: (key: string, minute: number) => void;
}

/** The day as a time grid: events, the current time, and a place to drop tasks. */
export function DayTimeline({ day, nowMinute, events, onOpenEvent, onCreateAt, onDropTask }: DayTimelineProps) {
  const scroll = useRef<HTMLDivElement>(null);
  const grid = useRef<HTMLDivElement>(null);
  const [drop, setDrop] = useState<number | null>(null);
  const allDay = events.filter((e) => e.all_day);
  const layouts = useMemo(() => layoutDay(events, day, HOUR_PX), [events, day]);
  const isToday = nowMinute !== null;

  // Open on the part of the day that matters: now, or the first event.
  useEffect(() => {
    if (!scroll.current) return;
    const first = layouts[0] ? (layouts[0].top / HOUR_PX) * 60 : 9 * 60;
    const minute = nowMinute ?? Math.min(first, 9 * 60);
    scroll.current.scrollTop = Math.max(0, (minute / 60 - 1.5) * HOUR_PX);
    // Only when another day is shown, never while the user scrolls.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [day, isToday]);

  const minuteAt = (e: DragEvent): number => {
    const top = grid.current?.getBoundingClientRect().top ?? 0;
    const minute = ((e.clientY - top) / HOUR_PX) * 60;
    const snapped = Math.floor(minute / SLOT_MINUTES) * SLOT_MINUTES;
    return Math.min(DAY_MINUTES - BLOCK_MINUTES, Math.max(0, snapped));
  };

  return (
    <div className="planner-timeline">
      {allDay.length > 0 && (
        <div className="planner-allday" aria-label="All day">
          {allDay.map((e) => (
            <button
              key={e.id}
              type="button"
              className="calendar-event-pill"
              style={{ "--event-color": e.color } as CSSProperties}
              onClick={() => onOpenEvent(e)}
            >
              {e.title}
            </button>
          ))}
        </div>
      )}
      <div className="planner-scroll" ref={scroll}>
        <div
          className="planner-hours"
          ref={grid}
          style={{ height: 24 * HOUR_PX }}
          onDragOver={(e) => {
            if (!isTaskDrag(e)) return;
            e.preventDefault();
            e.dataTransfer.dropEffect = "copy";
            setDrop(minuteAt(e));
          }}
          onDragLeave={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDrop(null);
          }}
          onDrop={(e) => {
            const key = draggedTask(e);
            setDrop(null);
            if (!key) return;
            e.preventDefault();
            onDropTask(key, minuteAt(e));
          }}
        >
          {Array.from({ length: 24 }, (_, hour) => (
            <button
              key={hour}
              type="button"
              className="planner-hour"
              style={{ height: HOUR_PX }}
              aria-label={`New event at ${clock(hour * 60)}`}
              onClick={() => onCreateAt(clock(hour * 60))}
            >
              <span className="planner-hour-label tabular" aria-hidden="true">
                {clock(hour * 60)}
              </span>
            </button>
          ))}
          <div className="planner-events">
            {nowMinute !== null && (
              <div className="calendar-now-indicator" style={{ top: (nowMinute / 60) * HOUR_PX }}>
                <span className="calendar-now-dot" />
              </div>
            )}
            {drop !== null && (
              <div className="planner-drop" style={{ top: (drop / 60) * HOUR_PX, height: (BLOCK_MINUTES / 60) * HOUR_PX }}>
                {clock(drop)}
              </div>
            )}
            {layouts.map(({ event, top, height, leftPercent, widthPercent, isCompact }) => (
              <button
                key={event.id}
                type="button"
                className={cx("calendar-event-block", isCompact && "compact")}
                style={
                  {
                    top,
                    height,
                    left: `calc(${leftPercent}% + 2px)`,
                    width: `calc(${widthPercent}% - 4px)`,
                    "--event-color": event.color,
                  } as CSSProperties
                }
                onClick={() => onOpenEvent(event)}
              >
                <span className="calendar-event-block-title">
                  {event.series_id && <Repeat size={14} className="calendar-repeat-mark" role="img" aria-label="Repeating" />}
                  {event.title}
                </span>
                <span className="calendar-event-block-time">{eventTimeLabel(event, day)}</span>
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
