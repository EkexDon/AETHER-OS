import React, { useEffect, useRef, useState } from "react";
import { Repeat } from "lucide-react";
import { format, isSameDay, parseISO } from "date-fns";
import type { CalendarEvent } from "../types";
import { layoutDay, minutesOn } from "../lib/calendar/dayLayout";
import { DRAG_STEP, drawnRange, movedTimes, resizedTimes, snap } from "../lib/calendar/drag";

export const HOUR_HEIGHT_PX = 48;
/** Pointer travel before a press counts as a drag. */
const DRAG_SLOP = 4;
const DAY_MINUTES = 24 * 60;

type Times = { start: string; end: string };

interface Drag {
  mode: "move" | "resize" | "create";
  event: CalendarEvent | null;
  /** Column and minute where the press began. */
  column: number;
  minute: number;
  x: number;
  y: number;
  moved: boolean;
  toColumn: number;
  toMinute: number;
}

const hhmm = (minute: number) =>
  `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`;

const range = (event: Times) => `${format(parseISO(event.start), "HH:mm")} – ${format(parseISO(event.end), "HH:mm")}`;

function timesFor(drag: Drag): Times | null {
  if (!drag.event) return null;
  if (drag.mode === "resize") return resizedTimes(drag.event, snap(drag.toMinute - drag.minute));
  return movedTimes(drag.event, drag.toColumn - drag.column, snap(drag.toMinute - drag.minute));
}

/**
 * The hours of one or several days. Events are moved by dragging, made longer
 * at their lower edge (or with Alt and the arrow keys), and a new one is drawn
 * on free time.
 */
export function CalendarTimeGrid({
  days,
  events,
  focusKey,
  onEditEvent,
  onCreateAt,
  onRetime,
  onDeleteEvent,
}: {
  days: Date[];
  events: CalendarEvent[];
  /** Scrolls to the start of the day again when it changes. */
  focusKey: string;
  onEditEvent: (e: CalendarEvent) => void;
  onCreateAt: (start: Date, end: Date | null) => void;
  onRetime: (event: CalendarEvent, times: Times) => void;
  onDeleteEvent: (event: CalendarEvent) => void;
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const columns = useRef<(HTMLDivElement | null)[]>([]);
  const [drag, setDrag] = useState<Drag | null>(null);
  const dragRef = useRef<Drag | null>(null);
  /** The click that follows a drag must not open the editor. */
  const swallowClick = useRef(false);
  const today = new Date();
  const keys = days.map((d) => format(d, "yyyy-MM-dd"));

  useEffect(() => {
    let earliest = 8;
    for (const key of keys) {
      for (const ev of events) {
        const minutes = minutesOn(ev, key);
        if (minutes && minutes.start > 0) earliest = Math.min(earliest, Math.floor(minutes.start / 60));
      }
    }
    if (scrollRef.current) scrollRef.current.scrollTop = Math.max(0, earliest - 1) * HOUR_HEIGHT_PX;
  }, [focusKey]);

  const minuteAt = (column: number, y: number) => {
    const top = columns.current[column]?.getBoundingClientRect().top ?? 0;
    return Math.max(0, Math.min(DAY_MINUTES, ((y - top) / HOUR_HEIGHT_PX) * 60));
  };
  const columnAt = (x: number, fallback: number) => {
    const found = columns.current.slice(0, days.length).findIndex((el) => {
      const rect = el?.getBoundingClientRect();
      return rect && x >= rect.left && x < rect.right;
    });
    return found < 0 ? fallback : found;
  };

  const set = (next: Drag | null) => {
    dragRef.current = next;
    setDrag(next);
  };

  useEffect(() => {
    if (!drag) return;
    const move = (e: PointerEvent) => {
      const d = dragRef.current;
      if (!d) return;
      if (!d.moved && Math.hypot(e.clientX - d.x, e.clientY - d.y) < DRAG_SLOP) return;
      const toColumn = d.mode === "move" ? columnAt(e.clientX, d.toColumn) : d.column;
      set({ ...d, moved: true, toColumn, toMinute: minuteAt(toColumn, e.clientY) });
    };
    const up = () => {
      const d = dragRef.current;
      set(null);
      if (!d?.moved) return;
      swallowClick.current = true;
      window.setTimeout(() => (swallowClick.current = false), 0);
      if (d.mode === "create") {
        const { start, end } = drawnRange(d.minute, d.toMinute);
        const at = (minute: number) => {
          const date = new Date(days[d.column]);
          date.setHours(0, minute, 0, 0);
          return date;
        };
        onCreateAt(at(start), at(end));
        return;
      }
      const times = timesFor(d);
      if (times && d.event && (times.start !== d.event.start || times.end !== d.event.end)) onRetime(d.event, times);
    };
    const cancel = (e: KeyboardEvent) => e.key === "Escape" && set(null);
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("keydown", cancel);
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("keydown", cancel);
    };
  }, [drag !== null, days, onCreateAt, onRetime]);

  const begin = (e: React.PointerEvent, mode: Drag["mode"], column: number, event: CalendarEvent | null) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    const minute = minuteAt(column, e.clientY);
    set({ mode, event, column, minute, x: e.clientX, y: e.clientY, moved: false, toColumn: column, toMinute: minute });
  };

  const onKey = (e: React.KeyboardEvent, ev: CalendarEvent) => {
    if (e.key === "Delete") {
      e.preventDefault();
      onDeleteEvent(ev);
      return;
    }
    if (!e.altKey) return;
    const step = e.key === "ArrowUp" ? -DRAG_STEP : e.key === "ArrowDown" ? DRAG_STEP : 0;
    const dayStep = e.key === "ArrowLeft" ? -1 : e.key === "ArrowRight" ? 1 : 0;
    if (!step && !dayStep) return;
    e.preventDefault();
    e.stopPropagation();
    onRetime(ev, e.shiftKey && step ? resizedTimes(ev, step) : movedTimes(ev, dayStep, step));
  };

  const preview = drag?.moved ? drag : null;
  const previewTimes = preview ? timesFor(preview) : null;
  const shown =
    preview?.event && previewTimes
      ? events.map((ev) => (ev.id === preview.event!.id ? { ...ev, ...previewTimes } : ev))
      : events;
  const drawn = preview?.mode === "create" ? drawnRange(preview.minute, preview.toMinute) : null;
  const nowTop = (today.getHours() * 60 + today.getMinutes()) * (HOUR_HEIGHT_PX / 60);

  return (
    <div className="calendar-week-scroll" ref={scrollRef}>
      <div
        className={days.length > 1 ? "calendar-week-grid" : "calendar-day-grid"}
        style={{
          gridTemplateColumns: `60px repeat(${days.length}, minmax(0, 1fr))`,
          gridTemplateRows: `repeat(24, ${HOUR_HEIGHT_PX}px)`,
        }}
      >
        {Array.from({ length: 24 }, (_, hour) => (
          <React.Fragment key={hour}>
            <div className="calendar-time-gutter" style={{ gridRow: hour + 1, gridColumn: 1 }}>
              {hhmm(hour * 60)}
            </div>
            {days.map((d, column) => (
              <div
                key={keys[column]}
                className="calendar-week-cell"
                style={{ gridRow: hour + 1, gridColumn: column + 2 }}
                onPointerDown={(e) => begin(e, "create", column, null)}
                onDoubleClick={() => {
                  const at = new Date(d);
                  at.setHours(hour, 0, 0, 0);
                  onCreateAt(at, null);
                }}
              />
            ))}
          </React.Fragment>
        ))}

        {days.map((d, column) => {
          const key = keys[column];
          return (
            <div
              key={key}
              ref={(el) => (columns.current[column] = el)}
              className="calendar-day-events-column"
              style={{ gridRow: "1 / span 24", gridColumn: column + 2 }}
            >
              {isSameDay(d, today) && (
                <div className="calendar-now-indicator" style={{ top: nowTop }} title="Current time">
                  <span className="calendar-now-dot" />
                </div>
              )}
              {layoutDay(shown, key, HOUR_HEIGHT_PX).map((layout) => {
                const ev = layout.event;
                const dragged = preview?.event?.id === ev.id;
                return (
                  <button
                    key={ev.id}
                    type="button"
                    className={`calendar-event-block${layout.isCompact ? " compact" : ""}${dragged ? " is-dragging" : ""}`}
                    style={{
                      top: layout.top,
                      height: layout.height,
                      left: `calc(${layout.leftPercent}% + 2px)`,
                      width: `calc(${layout.widthPercent}% - 4px)`,
                      ["--event-color" as string]: ev.color,
                      pointerEvents: "auto",
                    }}
                    onPointerDown={(e) => begin(e, "move", column, events.find((x) => x.id === ev.id) ?? ev)}
                    onClick={(e) => {
                      e.stopPropagation();
                      if (!swallowClick.current) onEditEvent(ev);
                    }}
                    onKeyDown={(e) => onKey(e, ev)}
                    aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown Alt+ArrowLeft Alt+ArrowRight Delete"
                    title={`${ev.title} (${range(ev)})`}
                  >
                    <span className="calendar-event-block-title">
                      {ev.series_id && <Repeat size={14} className="calendar-repeat-mark" role="img" aria-label="Repeating" />}
                      {ev.title}
                    </span>
                    <span className="calendar-event-block-time">
                      {layout.isCompact ? format(parseISO(ev.start), "HH:mm") : range(ev)}
                    </span>
                    <span
                      className="calendar-event-resize"
                      aria-hidden="true"
                      onPointerDown={(e) => begin(e, "resize", column, events.find((x) => x.id === ev.id) ?? ev)}
                    />
                  </button>
                );
              })}
              {drawn && preview?.column === column && (
                <div
                  className="calendar-draft-block"
                  style={{ top: (drawn.start * HOUR_HEIGHT_PX) / 60, height: ((drawn.end - drawn.start) * HOUR_HEIGHT_PX) / 60 }}
                >
                  {hhmm(drawn.start)} – {hhmm(drawn.end)}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
