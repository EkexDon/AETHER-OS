import { useMemo, useState, type CSSProperties } from "react";
import { ArrowUpRight, NotebookPen } from "lucide-react";
import type { CalendarEvent } from "../../types";
import { agendaFor, eventTimeLabel, isEventNow, isEventPast } from "../../lib/home/agenda";
import { shiftDateKey } from "../../lib/home/focusStats";
import { Badge, Button, Input, cx } from "../../ui";

/** Today's events, a look at tomorrow, and a line for the daily note. */
export function Schedule({
  events,
  today,
  now,
  error,
  hasVault,
  onOpenEvent,
  onNewEvent,
  onOpenDaily,
  onAppendDaily,
}: {
  events: CalendarEvent[];
  today: string;
  now: Date;
  error: string | null;
  hasVault: boolean;
  onOpenEvent: (event: CalendarEvent) => void;
  onNewEvent: () => void;
  onOpenDaily: () => void;
  onAppendDaily: (text: string) => Promise<void>;
}) {
  const tomorrow = shiftDateKey(today, 1);
  const days = useMemo(
    () => [
      { key: today, label: "Today", events: agendaFor(events, today) },
      { key: tomorrow, label: "Tomorrow", events: agendaFor(events, tomorrow) },
    ],
    [events, today, tomorrow]
  );
  return (
    <section className="today-section today-schedule" aria-label="Schedule">
      <header>
        <h2>Schedule</h2>
        <Button size="sm" variant="ghost" onClick={onNewEvent}>
          New event
        </Button>
      </header>
      {error && (
        <p className="ui-notice ui-notice-danger" role="alert">
          {error}
        </p>
      )}
      {days.map((day) =>
        day.events.length > 0 ? (
          <div key={day.key} className="today-day">
            <h3>{day.label}</h3>
            <ul>
              {day.events.map((event) => (
                <li key={event.id}>
                  <button
                    type="button"
                    className={cx("today-event", isEventPast(event, now) && "is-past")}
                    style={{ "--event-color": event.color } as CSSProperties}
                    onClick={() => onOpenEvent(event)}
                  >
                    <span className="today-event-title">{event.title}</span>
                    <span className="today-event-time">
                      {eventTimeLabel(event, day.key)}
                      {event.location && ` · ${event.location}`}
                    </span>
                    {isEventNow(event, now) && <Badge variant="accent">Now</Badge>}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ) : (
          day.key === today && !error && (
            <p key={day.key} className="today-none">
              No events today.
            </p>
          )
        )
      )}
      {hasVault && <DailyLine onOpen={onOpenDaily} onAppend={onAppendDaily} />}
    </section>
  );
}

function DailyLine({ onOpen, onAppend }: { onOpen: () => void; onAppend: (text: string) => Promise<void> }) {
  const [text, setText] = useState("");
  const [saving, setSaving] = useState(false);
  const submit = async () => {
    if (!text.trim() || saving) return;
    setSaving(true);
    try {
      await onAppend(text.trim());
      setText("");
    } catch {
      // Reported by the caller; the text stays to try again.
    } finally {
      setSaving(false);
    }
  };
  return (
    <form
      className="today-daily"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <h3>
        Daily note
        <button type="button" onClick={onOpen}>
          Open <ArrowUpRight size={12} aria-hidden="true" />
        </button>
      </h3>
      <Input
        iconLeft={<NotebookPen size={14} />}
        aria-label="Add a line to today's daily note"
        placeholder="What is on your mind?"
        value={text}
        disabled={saving}
        onChange={(e) => setText(e.target.value)}
      />
    </form>
  );
}
