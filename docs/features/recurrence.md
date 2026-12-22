# Repeating events

Weekly meetings, birthdays, gym, rent: a calendar event can repeat.

## How to use

- In the event editor choose **Repeats**: Daily, Weekdays, Weekly, Every 2 weeks,
  Monthly, Yearly or Custom (interval and unit). Weekly rules have weekday chips.
  The series ends never, on a date, or after a number of times; a summary line
  shows the result, e.g. "Every 2 weeks on Tue, Thu until 31 Mar 2027".
- Occurrences carry a repeat icon in month, week, day view and the day sidebar.
- Saving or deleting an occurrence asks **This event**, **This and following**
  or **All events**. "This event" is not offered when the rule itself changed.
  - This event: the date is skipped (`exceptions`); an edit also creates a
    detached event.
  - This and following: the old series ends the day before; an edit starts a new one.
  - All events: the series is changed; moving the date moves the whole series.
- Deleting all (or following) also removes the matching detached events.

## Rules

- Monthly on the 31st skips shorter months; yearly on 29 Feb fires in leap years.
- "After N times" counts skipped dates too.
- Timed occurrences keep their local wall-clock time across DST changes.
- Reminders fire once per occurrence. All-day events have no reminders.
- ICS export writes RRULE / EXDATE (series in floating local time). Import reads
  FREQ, INTERVAL, BYDAY (weekly), UNTIL, COUNT, EXDATE and RECURRENCE-ID. A rule
  with other parts (e.g. "second Tuesday") is imported as a single event and
  reported in the import errors.

## Limitations

- A `TZID` in an imported file is read as local time.
- Exceptions are stored as local dates; after changing the computer's time zone,
  a skipped late-night occurrence can shift by a day.
- A deadline on a series moves with each occurrence.

## Data

`<app data>/calendar/events/<id>.json`, with the optional fields `recurrence`,
`exceptions` and `recurring_event_id` (older files load unchanged). Delivered
reminders are keyed `<id>@<date>` in `calendar/reminders_state.json`.

## For other features

`expandEvents(events, from, to)` in `src/lib/calendar/recurrence.ts` turns stored
events into what should be shown between two dates. Non-repeating events pass
through unfiltered; each occurrence gets `id = <series>@<date>`, `series_id` and
`occurrence_date`. In Rust: `engine::recurrence::expand(event, from, to)`.

## IPC

| Command | Change |
| --- | --- |
| `cmd_create_calendar_event` | optional `recurrence`, `exceptions`, `recurringEventId` |
| `cmd_update_calendar_event` | patch takes `recurrence` (null stops repeating) and `exceptions` |
