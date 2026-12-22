import { useEffect, useMemo, useRef, useState } from "react";
import { X, Calendar, MapPin, Tag as TagIcon, User, Trash2 } from "lucide-react";
import { Button, Input, Modal, Select } from "../ui";
import { format } from "date-fns";
import { useAetherStore } from "../lib/store";
import {
  createCalendarEvent,
  updateCalendarEvent,
  deleteCalendarEvent,
  getCalendarEvent,
  listCalendarEvents,
} from "../lib/ipc";
import {
  WEEKDAY_NAMES,
  describeRecurrence,
  draftFromRule,
  expandOccurrences,
  ruleFromDraft,
  shiftDue,
  parseDay,
  weekdayOf,
  type RepeatDraft,
  type RepeatPreset,
} from "../lib/calendar/recurrence";
import {
  firstOccurrenceDate,
  planDelete,
  planEdit,
  startDay,
  type SeriesPlan,
  type SeriesScope,
} from "../lib/calendar/series";
import { CALENDAR_COLORS, DEFAULT_CALENDAR_COLOR } from "../lib/calendarColors";
import type { CalendarEvent, CalendarEventPatch } from "../types";

type ChipInputProps = {
  label: string;
  values: string[];
  placeholder: string;
  icon?: React.ReactNode;
  onChange: (next: string[]) => void;
};

function ChipInput({ label, values, placeholder, icon, onChange }: ChipInputProps) {
  const [text, setText] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);

  const addValue = (raw: string) => {
    const v = raw.trim();
    if (!v) return;
    if (values.includes(v)) {
      setText("");
      return;
    }
    onChange([...values, v]);
    setText("");
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") {
      e.preventDefault();
      addValue(text);
    } else if (e.key === "Backspace" && !text && values.length > 0) {
      onChange(values.slice(0, -1));
    } else if (e.key === "," && text.trim()) {
      e.preventDefault();
      addValue(text);
    }
  };

  return (
    <div className="event-editor-field">
      <span className="event-editor-field-label">{label}</span>
      <div
        className="event-editor-chip-input"
        onClick={() => inputRef.current?.focus()}
      >
        {values.map((v) => (
          <span key={v} className="event-editor-chip">
            {icon}
            <span>{v}</span>
            <button
              type="button"
              className="event-editor-chip-remove"
              onClick={() => onChange(values.filter((x) => x !== v))}
              aria-label={`Remove ${v}`}
            >
              <X size={14} />
            </button>
          </span>
        ))}
        <input
          ref={inputRef}
          className="event-editor-chip-input-field"
          type="text"
          placeholder={placeholder}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={handleKeyDown}
          onBlur={() => text.trim() && addValue(text)}
        />
      </div>
    </div>
  );
}

const REPEAT_OPTIONS: { value: RepeatPreset; label: string }[] = [
  { value: "none", label: "Does not repeat" },
  { value: "daily", label: "Daily" },
  { value: "weekdays", label: "Weekdays" },
  { value: "weekly", label: "Weekly" },
  { value: "biweekly", label: "Every 2 weeks" },
  { value: "monthly", label: "Monthly" },
  { value: "yearly", label: "Yearly" },
  { value: "custom", label: "Custom…" },
];

/** Run a plan (creates first, deletes last) and reload the store. */
async function applySeriesPlan(plan: SeriesPlan): Promise<void> {
  try {
    for (const input of plan.create) await createCalendarEvent(input);
    for (const { id, patch } of plan.patch) await updateCalendarEvent(id, patch);
    for (const id of plan.remove) await deleteCalendarEvent(id);
  } finally {
    // Also after a partial failure, so the screen matches the disk.
    useAetherStore.getState().setCalendarEvents(await listCalendarEvents());
  }
}

/** Delete the occurrence `occurrence` (from `expandEvents`) with the chosen scope. */
export async function deleteOccurrence(occurrence: CalendarEvent, scope: SeriesScope): Promise<void> {
  const series = await getCalendarEvent(occurrence.series_id ?? occurrence.id);
  const date = occurrence.occurrence_date ?? firstOccurrenceDate(series);
  await applySeriesPlan(planDelete(series, date, scope, useAetherStore.getState().calendarEvents));
}

/** Asks which occurrences of a series an edit or deletion applies to. */
export function SeriesScopeDialog({
  action,
  allowThis = true,
  onChoose,
  onCancel,
}: {
  action: "edit" | "delete";
  allowThis?: boolean;
  onChoose: (scope: SeriesScope) => void;
  onCancel: () => void;
}) {
  const choices: [SeriesScope, string][] = [
    ["this", "This event"],
    ["following", "This and following"],
    ["all", "All events"],
  ];
  return (
    <Modal
      open
      onClose={onCancel}
      size="sm"
      title={action === "edit" ? "Edit repeating event" : "Delete repeating event"}
      description={allowThis ? undefined : "The repeat rule changed, so it cannot apply to a single event."}
      footer={
        <Button variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
      }
    >
      <div className="series-scope">
        {choices
          .filter(([scope]) => allowThis || scope !== "this")
          .map(([scope, label]) => (
            <Button
              key={scope}
              fullWidth
              variant={action === "delete" ? "danger" : "secondary"}
              onClick={() => onChoose(scope)}
            >
              {label}
            </Button>
          ))}
      </div>
    </Modal>
  );
}

function RepeatFields({
  draft,
  start,
  onChange,
}: {
  draft: RepeatDraft;
  start: string;
  onChange: (next: RepeatDraft) => void;
}) {
  const set = (patch: Partial<RepeatDraft>) => onChange({ ...draft, ...patch });
  const custom = draft.preset === "custom";
  const showWeekdays =
    draft.preset === "weekly" || draft.preset === "biweekly" || (custom && draft.freq === "weekly");
  const selected = draft.weekdays.length ? draft.weekdays : [weekdayOf(start)];
  const { rule, error } = ruleFromDraft(draft, start);

  return (
    <div className="event-editor-field">
      <label className="event-editor-field-label" htmlFor="event-repeats">
        Repeats
      </label>
      <Select
        id="event-repeats"
        value={draft.preset}
        options={REPEAT_OPTIONS}
        onChange={(e) => set({ preset: e.target.value as RepeatPreset })}
      />
      {custom && (
        <div className="event-editor-field-row">
          <span className="event-editor-inline-label">Every</span>
          <Input
            type="number"
            min={1}
            max={1000}
            aria-label="Repeat interval"
            className="event-editor-number"
            value={draft.interval}
            onChange={(e) => set({ interval: e.target.value })}
          />
          <Select
            aria-label="Repeat unit"
            value={draft.freq}
            options={[
              { value: "daily", label: "days" },
              { value: "weekly", label: "weeks" },
              { value: "monthly", label: "months" },
              { value: "yearly", label: "years" },
            ]}
            onChange={(e) => set({ freq: e.target.value as RepeatDraft["freq"] })}
          />
        </div>
      )}
      {showWeekdays && (
        <div className="event-editor-weekdays" role="group" aria-label="Repeat on">
          {WEEKDAY_NAMES.map((name, day) => (
            <button
              key={name}
              type="button"
              className="event-editor-weekday"
              aria-pressed={selected.includes(day)}
              onClick={() =>
                set({
                  weekdays: selected.includes(day) ? selected.filter((d) => d !== day) : [...selected, day],
                })
              }
            >
              {name}
            </button>
          ))}
        </div>
      )}
      {draft.preset !== "none" && (
        <div className="event-editor-field-row">
          <span className="event-editor-inline-label">Ends</span>
          <Select
            aria-label="Repeat ends"
            value={draft.end}
            options={[
              { value: "never", label: "Never" },
              { value: "on", label: "On date" },
              { value: "after", label: "After" },
            ]}
            onChange={(e) => set({ end: e.target.value as RepeatDraft["end"] })}
          />
          {draft.end === "on" && (
            <Input
              type="date"
              aria-label="Repeat end date"
              value={draft.until}
              onChange={(e) => set({ until: e.target.value })}
            />
          )}
          {draft.end === "after" && (
            <>
              <Input
                type="number"
                min={1}
                aria-label="Number of occurrences"
                className="event-editor-number"
                value={draft.count}
                onChange={(e) => set({ count: e.target.value })}
              />
              <span className="event-editor-inline-label">times</span>
            </>
          )}
        </div>
      )}
      {rule && <span className="event-editor-duration">{describeRecurrence(rule, start)}</span>}
      {error && (
        <span className="event-editor-repeat-error" role="alert">
          {error}
        </span>
      )}
    </div>
  );
}

export function EventEditorModal({
  event,
  prefilledDate,
  onClose,
}: {
  event: CalendarEvent | null;
  prefilledDate: string | null;
  onClose: () => void;
}) {
  const { upsertCalendarEvent, removeCalendarEvent } = useAetherStore();

  const initial = useMemo(() => {
    if (event) {
      // A stored series (not an occurrence) stands for the clicked date if
      // that is one of its occurrences, else for its first one.
      let shown = event;
      let occurrence: string | null = event.series_id ? (event.occurrence_date ?? null) : null;
      if (!event.series_id && event.recurrence) {
        const onDate = (date: string) =>
          expandOccurrences(event, date, date).find((o) => o.date === date);
        const found =
          (prefilledDate ? onDate(prefilledDate) : undefined) ?? onDate(firstOccurrenceDate(event));
        if (found) {
          occurrence = found.date;
          const days = parseDay(found.date) - parseDay(startDay(event));
          shown = { ...event, start: found.start, end: found.end, due: shiftDue(event.due, days) };
        }
      }
      const pad = (n: number) => String(n).padStart(2, "0");
      // Stored times may be UTC or carry another offset; show local time.
      const split = (value: string): [string, string] => {
        if (value.length === 10) return [value, "00:00"];
        const d = new Date(value);
        return [
          `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`,
          `${pad(d.getHours())}:${pad(d.getMinutes())}`,
        ];
      };
      const [startDate, startTime] = split(shown.start);
      const [endDate, endTime] = split(shown.end);
      const [dueDate, dueTime] = shown.due ? split(shown.due) : ["", "00:00"];
      return {
        title: event.title,
        description: event.description,
        all_day: event.all_day,
        startDate,
        startTime,
        endDate,
        endTime,
        dueDate,
        dueTime,
        dueAllDay: !!shown.due && shown.due.length === 10,
        color: event.color || DEFAULT_CALENDAR_COLOR,
        tags: [...event.tags],
        attendees: [...event.attendees],
        location: event.location ?? "",
        source_note_path: event.source_note_path,
        repeat: draftFromRule(event.recurrence, startDate),
        occurrence,
      };
    }
    const fallbackDate = prefilledDate ?? new Date().toISOString().slice(0, 10);
    const now = new Date();
    const startHour = now.getHours();
    const endHour = (startHour + 1) % 24;
    const pad = (n: number) => String(n).padStart(2, "0");
    return {
      title: "",
      description: "",
      all_day: false,
      startDate: fallbackDate,
      startTime: `${pad(startHour)}:00`,
      endDate: fallbackDate,
      endTime: `${pad(endHour)}:00`,
      dueDate: "",
      dueTime: "00:00",
      dueAllDay: false,
      color: DEFAULT_CALENDAR_COLOR,
      tags: [],
      attendees: [],
      location: "",
      source_note_path: null,
      repeat: draftFromRule(null, fallbackDate),
      occurrence: null as string | null,
    };
  }, [event, prefilledDate]);
  const seriesId = event && initial.occurrence ? (event.series_id ?? event.id) : null;

  const [title, setTitle] = useState(initial.title);
  const [description, setDescription] = useState(initial.description);
  const [allDay, setAllDay] = useState(initial.all_day);
  const [startDate, setStartDate] = useState(initial.startDate);
  const [startTime, setStartTime] = useState(initial.startTime);
  const [endDate, setEndDate] = useState(initial.endDate);
  const [endTime, setEndTime] = useState(initial.endTime);
  const [dueDate, setDueDate] = useState(initial.dueDate);
  const [dueTime, setDueTime] = useState(initial.dueTime);
  const [dueAllDay, setDueAllDay] = useState(initial.dueAllDay);
  const [color, setColor] = useState(initial.color);
  const [tags, setTags] = useState<string[]>(initial.tags);
  const [attendees, setAttendees] = useState<string[]>(initial.attendees);
  const [location, setLocation] = useState(initial.location);
  const [repeat, setRepeat] = useState<RepeatDraft>(initial.repeat);
  const [askScope, setAskScope] = useState<"edit" | "delete" | null>(null);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const titleRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setTimeout(() => titleRef.current?.focus(), 50);
  }, []);

  useEffect(() => {
    if (!confirmingDelete) return;
    const t = setTimeout(() => setConfirmingDelete(false), 3000);
    return () => clearTimeout(t);
  }, [confirmingDelete]);

  const parseYmdHm = (date: string, time: string): Date | null => {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
    if (!m) return null;
    const [_, y, mo, d] = m;
    const tm = /^(\d{1,2}):(\d{2})$/.exec(time);
    if (!tm) return null;
    const hh = Number(tm[1]);
    const mm = Number(tm[2]);
    return new Date(Number(y), Number(mo) - 1, Number(d), hh, mm);
  };

  const durationText = useMemo(() => {
    if (allDay) return "—";
    const s = parseYmdHm(startDate, startTime);
    const e = parseYmdHm(endDate, endTime);
    if (!s || !e) return "—";
    const mins = Math.max(0, Math.round((e.getTime() - s.getTime()) / 60000));
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    if (h === 0) return `${m}m`;
    if (m === 0) return `${h}h`;
    return `${h}h ${m}m`;
  }, [allDay, startDate, startTime, endDate, endTime]);

  const repeated = ruleFromDraft(repeat, startDate);
  const ruleChanged =
    JSON.stringify(repeated.rule) !== JSON.stringify(ruleFromDraft(initial.repeat, initial.startDate).rule);

  const isValid = useMemo(() => {
    if (!title.trim() || repeated.error) return false;
    if (allDay) {
      return startDate && endDate && startDate <= endDate;
    }
    const s = parseYmdHm(startDate, startTime);
    const e = parseYmdHm(endDate, endTime);
    return !!s && !!e && e >= s;
  }, [title, allDay, startDate, startTime, endDate, endTime, repeated.error]);

  /** The form as a create input, or null while a date is incomplete. */
  const buildInput = () => {
    const startDt = allDay ? null : parseYmdHm(startDate, startTime);
    const endDt = allDay ? null : parseYmdHm(endDate, endTime);
    if (!allDay && (!startDt || !endDt)) return null;
    let due: string | null = null;
    if (dueDate) {
      if (dueAllDay) due = dueDate;
      else {
        const dt = parseYmdHm(dueDate, dueTime);
        if (dt) due = dt.toISOString();
      }
    }
    return {
      title: title.trim(),
      description,
      all_day: allDay,
      start: startDt ? startDt.toISOString() : startDate,
      end: endDt ? endDt.toISOString() : endDate,
      due,
      color,
      tags,
      attendees,
      location: location.trim() || null,
      source_note_path: event?.source_note_path ?? null,
      recurrence: ruleChanged || !event ? repeated.rule : (event.recurrence ?? null),
    };
  };

  const run = async (work: () => Promise<void>) => {
    setSaving(true);
    setError(null);
    try {
      await work();
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  };

  const handleSave = async () => {
    if (!isValid || saving) return;
    if (seriesId) {
      setAskScope("edit");
      return;
    }
    const input = buildInput();
    if (!input) return;
    await run(async () => {
      if (event) {
        const { source_note_path: _kept, ...patch } = input;
        upsertCalendarEvent(await updateCalendarEvent(event.id, patch satisfies CalendarEventPatch));
      } else {
        upsertCalendarEvent(await createCalendarEvent(input));
      }
    });
  };

  const handleScope = async (scope: SeriesScope) => {
    const action = askScope;
    const date = initial.occurrence;
    setAskScope(null);
    if (!event || !seriesId || !date) return;
    await run(async () => {
      if (action === "delete") {
        await deleteOccurrence({ ...event, series_id: seriesId, occurrence_date: date }, scope);
        return;
      }
      const input = buildInput();
      if (!input) return;
      await applySeriesPlan(planEdit(await getCalendarEvent(seriesId), date, scope, input));
    });
  };

  const handleDelete = async () => {
    if (!event) return;
    if (seriesId) {
      setAskScope("delete");
      return;
    }
    if (!confirmingDelete) {
      setConfirmingDelete(true);
      return;
    }
    await run(async () => {
      await deleteCalendarEvent(event.id);
      removeCalendarEvent(event.id);
    });
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
      e.preventDefault();
      void handleSave();
    } else if (e.key === "Escape") {
      e.preventDefault();
      onClose();
    }
  };

  return (
    <>
    <Modal
      open
      onClose={onClose}
      title={event ? "Edit event" : "New event"}
      icon={Calendar}
      size="md"
      className="event-editor-modal"
      footerStart={
        event && (
          <button
            type="button"
            className={`event-editor-delete${confirmingDelete ? " confirming" : ""}`}
            onClick={() => void handleDelete()}
            disabled={saving}
          >
            <Trash2 size={14} /> {confirmingDelete ? "Confirm delete" : "Delete"}
          </button>
        )
      }
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" onClick={() => void handleSave()} disabled={!isValid || saving} loading={saving}>
            Save
          </Button>
        </>
      }
    >
        <div className="event-editor-body" onKeyDown={handleKeyDown}>
          <label className="event-editor-field">
            <span className="event-editor-field-label">Title</span>
            <input
              ref={titleRef}
              className="settings-input"
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              required
            />
          </label>

          <label className="event-editor-field-row">
            <input
              type="checkbox"
              checked={allDay}
              onChange={(e) => setAllDay(e.target.checked)}
            />
            <span>All day</span>
          </label>

          <div className="event-editor-field">
            <span className="event-editor-field-label">Starts</span>
            <div className="event-editor-field-row">
              <input
                className="settings-input"
                type="date"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
              />
              {!allDay && (
                <input
                  className="settings-input"
                  type="time"
                  value={startTime}
                  onChange={(e) => setStartTime(e.target.value)}
                />
              )}
            </div>
          </div>

          <div className="event-editor-field">
            <span className="event-editor-field-label">Ends</span>
            <div className="event-editor-field-row">
              <input
                className="settings-input"
                type="date"
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
              />
              {!allDay && (
                <input
                  className="settings-input"
                  type="time"
                  value={endTime}
                  onChange={(e) => setEndTime(e.target.value)}
                />
              )}
            </div>
            <span className="event-editor-duration">Duration: {durationText}</span>
          </div>

          <RepeatFields draft={repeat} start={startDate} onChange={setRepeat} />

          <div className="event-editor-field">
            <span className="event-editor-field-label">Reminder deadline</span>
            <div className="event-editor-field-row">
              <input
                className="settings-input"
                type="date"
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
              />
              {dueDate && !dueAllDay && (
                <input
                  className="settings-input"
                  type="time"
                  value={dueTime}
                  onChange={(e) => setDueTime(e.target.value)}
                />
              )}
              {dueDate && (
                <>
                  <label className="event-editor-field-row" style={{ gap: 4 }}>
                    <input
                      type="checkbox"
                      checked={dueAllDay}
                      onChange={(e) => setDueAllDay(e.target.checked)}
                    />
                    <span className="event-editor-inline-label">All day</span>
                  </label>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => {
                      setDueDate("");
                      setDueTime("00:00");
                      setDueAllDay(false);
                    }}
                  >
                    Clear
                  </button>
                </>
              )}
            </div>
          </div>

          <ChipInput
            label="Tags"
            values={tags}
            placeholder="Type a tag and press Enter"
            icon={<TagIcon size={14} />}
            onChange={setTags}
          />

          <ChipInput
            label="Attendees"
            values={attendees}
            placeholder="Name or email"
            icon={<User size={14} />}
            onChange={setAttendees}
          />

          <label className="event-editor-field">
            <span className="event-editor-field-label">Location</span>
            <div className="event-editor-field-row">
              <MapPin size={14} className="text-tertiary" />
              <input
                className="settings-input"
                type="text"
                value={location}
                onChange={(e) => setLocation(e.target.value)}
                placeholder="Optional location"
              />
            </div>
          </label>

          <label className="event-editor-field">
            <span className="event-editor-field-label">Description (markdown)</span>
            <textarea
              className="settings-input"
              rows={6}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
          </label>

          <div className="event-editor-field">
            <span className="event-editor-field-label">Color</span>
            <div className="event-editor-color-row">
              {CALENDAR_COLORS.map((c) => (
                <button
                  key={c}
                  type="button"
                  className={`calendar-color-swatch${c === color ? " selected" : ""}`}
                  style={{ background: c }}
                  onClick={() => setColor(c)}
                  aria-label={`Color ${c}`}
                />
              ))}
            </div>
          </div>

          {initial.source_note_path && (
            <div className="event-editor-source-note">
              Source: {initial.source_note_path}
            </div>
          )}

          {error && <div className="calendar-dialog-status error">{error}</div>}
        </div>
    </Modal>
    {askScope && (
      <SeriesScopeDialog
        action={askScope}
        allowThis={askScope === "delete" || !ruleChanged}
        onChoose={(scope) => void handleScope(scope)}
        onCancel={() => setAskScope(null)}
      />
    )}
    </>
  );
}