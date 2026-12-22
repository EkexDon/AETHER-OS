import type { CSSProperties } from "react";
import type { CalendarEvent } from "../../types";
import { ARC_END, ARC_START, arcPath, arcPoint, daySummary, nextEvent } from "../../lib/home/day";
import { isEventNow, isEventPast } from "../../lib/home/agenda";
import { formatLongDate, formatTime, greetingFor } from "../../lib/home/format";
import { dateKey } from "../../lib/home/focusStats";
import { hourOf } from "../../shell/sky";
import { Tooltip, cx } from "../../ui";

const at = (hour: number): CSSProperties => {
  const { x, y } = arcPoint(hour);
  return { left: `${x}%`, bottom: `${y}%` };
};

/**
 * The top of Today: the sky at this hour, with the sun on its way along the
 * day and the day's events waiting on its path.
 */
export function SkyHero({
  now,
  events,
  openTasks,
  onOpenEvent,
}: {
  now: Date;
  /** Today's events. */
  events: CalendarEvent[];
  openTasks: number;
  onOpenEvent: (event: CalendarEvent) => void;
}) {
  const hour = hourOf(now);
  const night = hour < ARC_START || hour >= ARC_END;
  const next = nextEvent(events, now);
  const today = dateKey(now);
  const stops = events.filter((e) => !e.all_day && dateKey(new Date(e.start)) === today);

  return (
    <header className="sky-hero">
      <div className="sky-stars" aria-hidden="true" />
      <div className="sky-text">
        <p className="sky-date">{formatLongDate(now)}</p>
        <h1>{greetingFor(now)}</h1>
        <p className="sky-summary">{daySummary(events, openTasks, now)}</p>
      </div>
      <div className="sky-arc">
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
          <path d={arcPath()} vectorEffect="non-scaling-stroke" />
        </svg>
        <span className={cx("sky-sun", night && "is-moon")} style={night ? undefined : at(hour)} aria-hidden="true" />
        {stops.map((event) => {
          const start = new Date(event.start);
          const label = `${formatTime(start)} ${event.title}`;
          return (
            <Tooltip key={event.id} content={label} placement="top" delay={100}>
              <button
                type="button"
                className={cx("sky-stop", isEventPast(event, now) && "is-past", isEventNow(event, now) && "is-now")}
                style={{ ...at(hourOf(start)), "--event-color": event.color } as CSSProperties}
                aria-label={label}
                onClick={() => onOpenEvent(event)}
              >
                {event === next && <span className="sky-stop-label">{label}</span>}
              </button>
            </Tooltip>
          );
        })}
      </div>
    </header>
  );
}
