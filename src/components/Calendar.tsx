import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronLeft, ChevronRight, Plus, Bell, Download, Trash2, MapPin, Users, Tag, Repeat,
} from "lucide-react";
import {
  format, parseISO, startOfWeek, endOfWeek, addDays, subDays, addMonths, subMonths,
  startOfMonth, endOfMonth, addWeeks, subWeeks, isSameDay, eachDayOfInterval, differenceInCalendarDays,
} from "date-fns";
import { useAetherStore } from "../lib/store";
import { listCalendarEvents, deleteCalendarEvent } from "../lib/ipc";
import { CALENDAR_COLORS, DEFAULT_CALENDAR_COLOR } from "../lib/calendarColors";
import type { CalendarEvent, CalendarView as CalendarViewType } from "../types";
import { Button, IconButton, Input, Popover, SegmentedControl, useToast } from "../ui";
import { expandEvents } from "../lib/calendar/recurrence";
import { deleteOccurrence } from "../lib/calendar/applySeries";
import { deleteWithUndo, retimeSeries, retimeWithUndo } from "../lib/calendar/actions";
import { movedTimes } from "../lib/calendar/drag";
import { CalendarTimeGrid, HOUR_HEIGHT_PX } from "./CalendarTimeGrid";
import { EventEditorModal, SeriesScopeDialog } from "./EventEditorModal";
import { CalendarImportExportDialog } from "./CalendarImportExportDialog";
import { ReminderSettingsDialog } from "./ReminderSettingsDialog";

const MONTH_CELL_ROWS = 6;
const MAX_DOTS_PER_CELL = 3;

/** Small repeat icon in front of the title of a series occurrence. */
function RepeatMark({ event }: { event: CalendarEvent }) {
  if (!event.series_id) return null;
  return <Repeat size={14} className="calendar-repeat-mark" role="img" aria-label="Repeating" />;
}

function parseEventStart(event: CalendarEvent): Date {
  return event.all_day ? parseISO(`${event.start}T00:00:00`) : parseISO(event.start);
}

function parseEventEnd(event: CalendarEvent): Date {
  return event.all_day ? parseISO(`${event.end}T00:00:00`) : parseISO(event.end);
}

function eventDurationMinutes(event: CalendarEvent): number {
  if (event.all_day) return 0;
  return Math.max(0, (parseEventEnd(event).getTime() - parseEventStart(event).getTime()) / 60000);
}

function eventTimeRange(event: CalendarEvent): string {
  if (event.all_day) return "All day";
  const s = parseEventStart(event);
  const e = parseEventEnd(event);
  return `${format(s, "HH:mm")} – ${format(e, "HH:mm")}`;
}

function eventsForDay(events: CalendarEvent[], day: Date): CalendarEvent[] {
  // Compare by local YYYY-MM-DD, not by timestamp. The event's `start`/
  // `end` carry hour info (or for all-day, no hour info); the `day` arg
  // is local midnight. Doing `day >= start` would be `00:00 >= 15:00` →
  // false even when the event IS on that day. So we normalise both sides
  // to "yyyy-MM-dd" in local time and compare strings.
  const dayKey = format(day, "yyyy-MM-dd");
  return events.filter((ev) => {
    if (ev.all_day) {
      const startKey = ev.start;
      const endKey = ev.end;
      if (startKey === endKey) {
        return dayKey === startKey;
      }
      return startKey <= dayKey && dayKey < endKey;
    }
    const startKey = format(parseEventStart(ev), "yyyy-MM-dd");
    const endKey = format(parseEventEnd(ev), "yyyy-MM-dd");
    return startKey <= dayKey && dayKey <= endKey;
  });
}

function formatDateInputValue(d: Date): string {
  return format(d, "yyyy-MM-dd");
}

function formatTimeInputValue(d: Date): string {
  return format(d, "HH:mm");
}

function eventsOverlapRange(
  events: CalendarEvent[],
  rangeStart: Date,
  rangeEnd: Date
): CalendarEvent[] {
  // Same fix as eventsForDay: normalise to local YYYY-MM-DD before
  // comparing, so an event at 15:00 on day X is correctly identified as
  // overlapping a [day-X 00:00, day-X+1 00:00) range.
  const startKey = format(rangeStart, "yyyy-MM-dd");
  // rangeEnd is exclusive at the day level — bump back by one day to make
  // the inclusive comparison work.
  const endKey = format(addDays(rangeEnd, -1), "yyyy-MM-dd");
  return events.filter((ev) => {
    if (ev.all_day) {
      if (ev.start === ev.end) {
        return ev.start >= startKey && ev.start <= endKey;
      }
      return ev.start <= endKey && startKey < ev.end;
    }
    const sKey = format(parseEventStart(ev), "yyyy-MM-dd");
    const eKey = format(parseEventEnd(ev), "yyyy-MM-dd");
    return sKey <= endKey && eKey >= startKey;
  });
}

function initialsOf(name: string): string {
  const trimmed = name.trim();
  if (!trimmed) return "?";
  const parts = trimmed.split(/\s+/).slice(0, 2);
  return parts.map((p) => p[0]?.toUpperCase() ?? "").join("") || trimmed[0]?.toUpperCase() || "?";
}

export function Calendar() {
  const {
    calendarEvents,
    calendarView,
    calendarDate,
    setCalendarEvents,
    setCalendarView,
    setCalendarDate,
    calendarImportExportOpen,
    setCalendarImportExportOpen,
    calendarRemindersOpen,
    setCalendarRemindersOpen,
  } = useAetherStore();

  const [editorOpen, setEditorOpen] = useState(false);
  const [editingEvent, setEditingEvent] = useState<CalendarEvent | null>(null);
  const [prefilledDate, setPrefilledDate] = useState<string | null>(null);
  const [prefilledTime, setPrefilledTime] = useState<string | null>(null);
  const [prefilledEnd, setPrefilledEnd] = useState<string | null>(null);
  /** A repeating event dropped somewhere else, until the scope is chosen. */
  const [moving, setMoving] = useState<{ event: CalendarEvent; times: { start: string; end: string } } | null>(null);

  useEffect(() => {
    let cancelled = false;
    void listCalendarEvents()
      .then((events) => {
        if (!cancelled) setCalendarEvents(events);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [setCalendarEvents]);

  const focusedDate = useMemo(() => parseISO(calendarDate), [calendarDate]);
  const toast = useToast();
  const [deleting, setDeleting] = useState<CalendarEvent | null>(null);

  // The month grid around the focused day also covers its week and the day.
  const events = useMemo(
    () =>
      expandEvents(
        calendarEvents,
        format(startOfWeek(startOfMonth(focusedDate), { weekStartsOn: 1 }), "yyyy-MM-dd"),
        format(endOfWeek(endOfMonth(focusedDate), { weekStartsOn: 1 }), "yyyy-MM-dd")
      ),
    [calendarEvents, focusedDate]
  );

  const openCreateForDate = (dateStr: string, time: string | null = null, end: string | null = null) => {
    setPrefilledEnd(end);
    setEditingEvent(null);
    setPrefilledDate(dateStr);
    setPrefilledTime(time);
    setEditorOpen(true);
  };

  const openCreateForToday = () => {
    openCreateForDate(calendarDate);
  };

  const handleEdit = (event: CalendarEvent) => {
    setEditingEvent(event);
    setPrefilledDate(null);
    setEditorOpen(true);
  };

  const handleDelete = async (event: CalendarEvent) => {
    if (event.series_id) {
      setDeleting(event);
      return;
    }
    try {
      await deleteWithUndo(event);
    } catch (error) {
      toast.error("Could not delete the event", { description: String(error) });
    }
  };

  const retime = (event: CalendarEvent, times: { start: string; end: string }) => {
    // `expandEvents` hands out occurrences; the store holds the series.
    if (event.series_id) setMoving({ event, times });
    else void retimeWithUndo(event, times);
  };

  const createAt = (start: Date, end: Date | null) =>
    openCreateForDate(formatDateInputValue(start), formatTimeInputValue(start), end && formatTimeInputValue(end));

  const weekDays = Array.from({ length: 7 }, (_, i) => addDays(startOfWeek(focusedDate, { weekStartsOn: 1 }), i));

  return (
    <div className="calendar-view">
      <CalendarToolbar
        view={calendarView}
        date={calendarDate}
        focusedDate={focusedDate}
        onViewChange={setCalendarView}
        onDateChange={setCalendarDate}
        onNewEvent={openCreateForToday}
        onOpenImportExport={() => setCalendarImportExportOpen(true)}
        onOpenReminders={() => setCalendarRemindersOpen(true)}
      />
      <div className="calendar-body">
        <div className="calendar-grid-wrap">
          {calendarView === "month" && (
            <CalendarMonthGrid
              date={focusedDate}
              events={events}
              onSelectDay={(d) => setCalendarDate(formatDateInputValue(d))}
              onEditEvent={handleEdit}
              onCreateForDay={(d) => openCreateForDate(formatDateInputValue(d))}
              onMoveToDay={(event, days) => retime(event, movedTimes(event, days, 0))}
            />
          )}
          {calendarView === "month" ? null : (
            <div className={calendarView === "week" ? "calendar-week-grid-wrap" : "calendar-day-grid-wrap"}>
              <CalendarTimeHeader days={calendarView === "week" ? weekDays : [focusedDate]} events={events} onEditEvent={handleEdit} />
              <CalendarTimeGrid
                days={calendarView === "week" ? weekDays : [focusedDate]}
                events={events}
                focusKey={`${calendarView}:${calendarDate}`}
                onEditEvent={handleEdit}
                onCreateAt={createAt}
                onRetime={retime}
                onDeleteEvent={(event) => void handleDelete(event)}
              />
            </div>
          )}
        </div>
        <CalendarEventList
          date={calendarDate}
          events={eventsForDay(events, focusedDate)}
          onEditEvent={handleEdit}
          onDeleteEvent={(event) => void handleDelete(event)}
          onNewEvent={openCreateForToday}
        />
      </div>
      {editorOpen && (
        <EventEditorModal
          event={editingEvent}
          prefilledDate={prefilledDate}
          prefilledTime={prefilledTime}
          prefilledEndTime={prefilledEnd}
          onClose={() => setEditorOpen(false)}
        />
      )}
      {deleting && (
        <SeriesScopeDialog
          action="delete"
          onCancel={() => setDeleting(null)}
          onChoose={(scope) => {
            setDeleting(null);
            void deleteOccurrence(deleting, scope).catch((error) =>
              toast.error("Could not delete the event", { description: String(error) })
            );
          }}
        />
      )}
      {moving && (
        <SeriesScopeDialog
          action="edit"
          onCancel={() => setMoving(null)}
          onChoose={(scope) => {
            setMoving(null);
            void retimeSeries(moving.event, moving.times, scope);
          }}
        />
      )}
      {calendarImportExportOpen && (
        <CalendarImportExportDialog onClose={() => setCalendarImportExportOpen(false)} />
      )}
      {calendarRemindersOpen && (
        <ReminderSettingsDialog onClose={() => setCalendarRemindersOpen(false)} />
      )}
    </div>
  );
}

function CalendarToolbar({
  view,
  date,
  focusedDate,
  onViewChange,
  onDateChange,
  onNewEvent,
  onOpenImportExport,
  onOpenReminders,
}: {
  view: CalendarViewType;
  date: string;
  focusedDate: Date;
  onViewChange: (v: CalendarViewType) => void;
  onDateChange: (d: string) => void;
  onNewEvent: () => void;
  onOpenImportExport: () => void;
  onOpenReminders: () => void;
}) {
  const step = (direction: 1 | -1) => {
    if (view === "month") {
      const next = direction === 1 ? addMonths(focusedDate, 1) : subMonths(focusedDate, 1);
      onDateChange(formatDateInputValue(next));
    } else if (view === "week") {
      const next = direction === 1 ? addWeeks(focusedDate, 1) : subWeeks(focusedDate, 1);
      onDateChange(formatDateInputValue(next));
    } else {
      const next = direction === 1 ? addDays(focusedDate, 1) : subDays(focusedDate, 1);
      onDateChange(formatDateInputValue(next));
    }
  };

  const goToday = () => onDateChange(formatDateInputValue(new Date()));

  const title = (() => {
    if (view === "month") return format(focusedDate, "MMMM yyyy");
    if (view === "week") {
      const ws = startOfWeek(focusedDate, { weekStartsOn: 1 });
      const we = endOfWeek(focusedDate, { weekStartsOn: 1 });
      if (format(ws, "MMM yyyy") === format(we, "MMM yyyy")) {
        return `${format(ws, "MMM d")} – ${format(we, "d, yyyy")}`;
      }
      return `${format(ws, "MMM d")} – ${format(we, "MMM d, yyyy")}`;
    }
    return format(focusedDate, "EEEE, MMMM d, yyyy");
  })();

  return (
    <div className="calendar-toolbar">
      <h1 className="calendar-toolbar-title">
        <Popover
          placement="bottom-start"
          aria-label="Go to date"
          trigger={
            <button type="button" className="calendar-title-button" title="Go to date">
              {title}
            </button>
          }
        >
          {(close) => (
            <form
              className="calendar-jump"
              onSubmit={(e) => {
                e.preventDefault();
                const picked = String(new FormData(e.currentTarget).get("date") ?? "");
                if (picked) onDateChange(picked);
                close();
              }}
            >
              <Input type="date" name="date" size="sm" aria-label="Date" defaultValue={date} required />
              <Button type="submit" size="sm">Go</Button>
            </form>
          )}
        </Popover>
      </h1>
      <div className="calendar-toolbar-nav">
        <IconButton label="Previous" size="sm" variant="secondary" icon={<ChevronLeft size={16} />} onClick={() => step(-1)} />
        <Button variant="secondary" size="sm" onClick={goToday}>Today</Button>
        <IconButton label="Next" size="sm" variant="secondary" icon={<ChevronRight size={16} />} onClick={() => step(1)} />
      </div>
      <div className="calendar-toolbar-spacer" />
      <SegmentedControl<CalendarViewType>
        aria-label="Calendar view"
        size="sm"
        value={view}
        onChange={onViewChange}
        options={(["month", "week", "day"] as const).map((v) => ({
          value: v,
          label: v[0].toUpperCase() + v.slice(1),
        }))}
        className="calendar-view-toggle"
      />
      <div className="calendar-toolbar-actions">
        <IconButton label="Reminders" icon={<Bell size={16} />} onClick={onOpenReminders} />
        <IconButton label="Import / Export" icon={<Download size={16} />} onClick={onOpenImportExport} />
        <Button variant="primary" size="sm" iconLeft={<Plus size={14} />} onClick={onNewEvent}>
          New event
        </Button>
      </div>
    </div>
  );
}

function CalendarMonthGrid({
  date,
  events,
  onSelectDay,
  onEditEvent,
  onCreateForDay,
  onMoveToDay,
}: {
  date: Date;
  events: CalendarEvent[];
  onSelectDay: (d: Date) => void;
  onEditEvent: (e: CalendarEvent) => void;
  onCreateForDay: (d: Date) => void;
  onMoveToDay: (event: CalendarEvent, days: number) => void;
}) {
  const [dragged, setDragged] = useState<CalendarEvent | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const monthStart = startOfMonth(date);
  const monthEnd = endOfMonth(date);
  const gridStart = startOfWeek(monthStart, { weekStartsOn: 1 });
  const gridEnd = endOfWeek(monthEnd, { weekStartsOn: 1 });
  const days = eachDayOfInterval({ start: gridStart, end: gridEnd });
  const today = new Date();
  const eventsByDay = useMemo(() => {
    const map = new Map<string, CalendarEvent[]>();
    for (const day of days) {
      const key = format(day, "yyyy-MM-dd");
      map.set(key, eventsForDay(events, day));
    }
    return map;
  }, [events, days]);

  return (
    <div className="calendar-month-grid-wrap">
      <div className="calendar-weekday-header">
        {Array.from({ length: 7 }, (_, i) => addDays(gridStart, i)).map((d) => (
          <div key={d.toISOString()} className="calendar-weekday-cell">
            {format(d, "EEE")}
          </div>
        ))}
      </div>
      <div
        className="calendar-month-grid"
        style={{ gridTemplateRows: `repeat(${MONTH_CELL_ROWS}, minmax(96px, 1fr))` }}
      >
        {days.map((day: Date) => {
          const key = format(day, "yyyy-MM-dd");
          const dayEvents = eventsByDay.get(key) ?? [];
          const isOtherMonth = day.getMonth() !== date.getMonth();
          const isToday = isSameDay(day, today);
          const visible = dayEvents.slice(0, MAX_DOTS_PER_CELL);
          const overflow = Math.max(0, dayEvents.length - MAX_DOTS_PER_CELL);
          return (
            <div
              key={key}
              className={`calendar-month-cell${isOtherMonth ? " calendar-month-cell-other" : ""}${isToday ? " calendar-month-cell-today" : ""}${over === key ? " is-drop-target" : ""}`}
              onDragOver={(e) => {
                if (!dragged) return;
                e.preventDefault();
                setOver(key);
              }}
              onDrop={(e) => {
                e.preventDefault();
                setOver(null);
                if (!dragged || dragged.all_day) return;
                const moved = differenceInCalendarDays(day, parseEventStart(dragged));
                if (moved !== 0) onMoveToDay(dragged, moved);
              }}
              onClick={() => onSelectDay(day)}
              onDoubleClick={() => onCreateForDay(day)}
            >
              <div className="calendar-month-cell-num">{format(day, "d")}</div>
              <div className="calendar-month-cell-events">
                {visible.map((ev) => (
                  <button
                    key={ev.id}
                    className="calendar-event-pill"
                    style={{ "--event-color": ev.color } as React.CSSProperties}
                    draggable={!ev.all_day}
                    onDragStart={(e) => {
                      e.dataTransfer.setData("text/plain", ev.title);
                      setDragged(ev);
                    }}
                    onDragEnd={() => {
                      setDragged(null);
                      setOver(null);
                    }}
                    onClick={(e) => {
                      e.stopPropagation();
                      onEditEvent(ev);
                    }}
                    title={ev.title}
                  >
                    <RepeatMark event={ev} />
                  {ev.title}
                  </button>
                ))}
                {dayEvents.length > MAX_DOTS_PER_CELL && (
                  <div className="calendar-event-dots">
                    {visible.map((ev) => (
                      <span
                        key={ev.id}
                        className="calendar-event-dot"
                        style={{ background: ev.color }}
                      />
                    ))}
                    <span className="calendar-event-overflow">+{overflow} more</span>
                  </div>
                )}
                {dayEvents.length === 0 && (
                  <div className="calendar-month-cell-empty" onClick={(e) => { e.stopPropagation(); onCreateForDay(day); }}>
                    +
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function CalendarTimeHeader({
  days,
  events,
  onEditEvent,
}: {
  days: Date[];
  events: CalendarEvent[];
  onEditEvent: (e: CalendarEvent) => void;
}) {
  const today = new Date();
  const week = days.length > 1;
  return (
    <div className={week ? "calendar-week-header" : "calendar-day-header"}>
      {days.map((d) => (
        <div key={formatDateInputValue(d)} className={week ? "calendar-week-header-cell" : undefined}>
          <div className={`calendar-${week ? "week" : "day"}-header-label${isSameDay(d, today) ? " today" : ""}`}>
            {format(d, week ? "EEE d" : "EEEE, MMMM d, yyyy")}
          </div>
          <div className="calendar-week-allday-strip">
            {eventsForDay(events, d)
              .filter((ev) => ev.all_day)
              .map((ev) => (
                <button
                  key={ev.id}
                  type="button"
                  className="calendar-event-pill"
                  style={{ "--event-color": ev.color } as React.CSSProperties}
                  onClick={() => onEditEvent(ev)}
                  title={ev.title}
                >
                  <RepeatMark event={ev} />
                  {ev.title}
                </button>
              ))}
          </div>
        </div>
      ))}
    </div>
  );
}

function CalendarEventList({
  date,
  events,
  onEditEvent,
  onDeleteEvent,
  onNewEvent,
}: {
  date: string;
  events: CalendarEvent[];
  onEditEvent: (e: CalendarEvent) => void;
  onDeleteEvent: (e: CalendarEvent) => void;
  onNewEvent: () => void;
}) {
  const headingDate = useMemo(() => {
    try {
      return format(parseISO(date), "EEEE, MMMM d");
    } catch {
      return date;
    }
  }, [date]);

  return (
    <div className="calendar-event-list">
      <div className="calendar-event-list-title">Events on {headingDate}</div>
      {events.length === 0 ? (
        <div className="calendar-event-list-empty">
          <p>No events for this day</p>
          <button className="btn btn-secondary btn-sm" onClick={onNewEvent}>
            <Plus size={14} /> New event
          </button>
        </div>
      ) : (
        <ul className="calendar-event-list-items">
          {events.map((ev) => (
            <li
              key={ev.id}
              className="calendar-event-row"
              onClick={() => onEditEvent(ev)}
            >
              <span className="calendar-event-row-color-stripe" style={{ background: ev.color }} />
              <div className="calendar-event-row-body">
                <div className="calendar-event-row-title">
                  <RepeatMark event={ev} />
                  {ev.title}
                </div>
                <div className="calendar-event-row-time">{eventTimeRange(ev)}</div>
                {ev.location && (
                  <div className="calendar-event-row-meta">
                    <span className="calendar-meta-chip">
                      <MapPin size={14} /> {ev.location}
                    </span>
                  </div>
                )}
                {ev.attendees.length > 0 && (
                  <div className="calendar-event-row-meta">
                    {ev.attendees.map((a) => (
                      <span key={a} className="calendar-attendee-chip" title={a}>
                        <Users size={14} /> {initialsOf(a)}
                      </span>
                    ))}
                  </div>
                )}
                {ev.tags.length > 0 && (
                  <div className="calendar-event-row-meta">
                    {ev.tags.map((t) => (
                      <span key={t} className="calendar-tag-chip">
                        <Tag size={14} /> {t}
                      </span>
                    ))}
                  </div>
                )}
              </div>
              <div className="calendar-event-row-actions">
                <button
                  className="btn btn-icon btn-icon-danger"
                  onClick={(e) => {
                    e.stopPropagation();
                    onDeleteEvent(ev);
                  }}
                  title="Delete event"
                >
                  <Trash2 size={14} />
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// Re-exports for use by other components if needed.
export {
  eventsForDay,
  eventTimeRange,
  eventDurationMinutes,
  parseEventStart,
  parseEventEnd,
  formatDateInputValue,
  formatTimeInputValue,
  eventsOverlapRange,
  HOUR_HEIGHT_PX,
  CALENDAR_COLORS,
  DEFAULT_CALENDAR_COLOR,
};