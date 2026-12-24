import type { CalendarEvent, CalendarEventPatch, Recurrence, TaskItemPatch } from "../../../types";
import {
  createCalendarEvent,
  deleteCalendarEvent,
  deleteTask,
  focusStats,
  getCalendarEvent,
  getNoteContent,
  getReminderSettings,
  getStudyOverview,
  getTask,
  intelCreateTask,
  listCalendarEvents,
  listTasks,
  listVaultTasks,
  setVaultTaskDue,
  setVaultTaskPriority,
  setVaultTaskStatus,
  updateCalendarEvent,
  updateTask,
} from "../../ipc";
import { DEFAULT_CALENDAR_COLOR } from "../../calendarColors";
import { applySeriesPlan, deleteOccurrence } from "../../calendar/applySeries";
import { describeRecurrence, draftFromRule, expandEvents, ruleFromDraft } from "../../calendar/recurrence";
import { planEdit, startDay } from "../../calendar/series";
import { useFocusStore } from "../../focusStore";
import { eventsBetween } from "../../home/agenda";
import { WORK_HOURS, clock, freeSlots } from "../../planner/plan";
import { useAetherStore } from "../../store";
import { changedEventTimes, dayOf, eventTimes, formatEventTimes, shiftDay } from "../eventTimes";
import { describeEvents, listOpenTasks } from "../lookups";
import { changeNote, dayLabel, nameOf, notePath, openNote, plural, type Runners } from "./common";

const day = (text: string | undefined) => text?.trim().slice(0, 10) || null;

/** The recurrence rule of a new event. */
function repeatRule(repeat: string | undefined, until: string | undefined, start: string): Recurrence | null {
  if (!repeat) return null;
  const draft = { ...draftFromRule(null, start), preset: repeat as ReturnType<typeof draftFromRule>["preset"] };
  const { rule, error } = ruleFromDraft(until ? { ...draft, end: "on", until: until.trim().slice(0, 10) } : draft, start);
  if (error) throw new Error(`repeat: ${error}`);
  return rule;
}

/** The event an id from `list_calendar_events` stands for: `<id>`, or `<id>@<date>` for one repetition. */
async function findEvent(id: string): Promise<CalendarEvent> {
  const events = await listCalendarEvents();
  const on = /@(\d{4}-\d{2}-\d{2})$/.exec(id)?.[1];
  const found = (on ? expandEvents(events, on, on) : events).find((e) => e.id === id);
  if (!found) throw new Error(`There is no event with the id ${id}. Look it up with list_calendar_events.`);
  return found;
}

const showCalendar = () => useAetherStore.getState().setView("calendar");

function showTasks(projectId: string): void {
  const store = useAetherStore.getState();
  store.setSelectedProjectId(projectId);
  store.setView("tasks");
}

export const plannerTools: Runners<
  | "list_tasks"
  | "list_calendar_events"
  | "find_free_time"
  | "my_progress"
  | "create_task"
  | "update_task"
  | "set_note_task"
  | "create_calendar_event"
  | "update_calendar_event"
  | "delete_calendar_event"
  | "focus"
> = {
  list_tasks: (action) => listOpenTasks(action, useAetherStore.getState().vaultPath),

  list_calendar_events: async (action) => {
    const today = dayOf(new Date());
    const word = action.query?.trim().toLowerCase();
    if (word) {
      const found = eventsBetween(await listCalendarEvents(), day(action.from) ?? today, day(action.to) ?? shiftDay(today, 366)).filter((e) =>
        `${e.title} ${e.location ?? ""}`.toLowerCase().includes(word)
      );
      return describeEvents(found.sort((a, b) => a.start.localeCompare(b.start)).slice(0, 10));
    }
    const from = day(action.from) ?? (action.to ? shiftDay(day(action.to)!, -30) : today);
    const to = day(action.to) ?? shiftDay(from, 30);
    return describeEvents(eventsBetween(await listCalendarEvents(), from, to));
  },

  find_free_time: async (action) => {
    const now = new Date();
    const today = dayOf(now);
    const from = [day(action.from) ?? today, today].sort()[1];
    const to = day(action.to) ?? shiftDay(from, 6);
    const minutes = Math.min(Math.max(action.minutes, 5), WORK_HOURS.to - WORK_HOURS.from);
    const events = await listCalendarEvents();
    const rows: string[] = [];
    for (let d = from; d <= to && rows.length < 14; d = shiftDay(d, 1)) {
      const slots = freeSlots(eventsBetween(events, d, d), d, minutes, d === today ? now : undefined);
      if (slots.length > 0) rows.push(`- ${d}: ${slots.map((s) => `${clock(s.start)}–${clock(s.end)}`).join(", ")}`);
    }
    return { message: "Looked for free time", data: rows.join("\n") || `No free slot of ${minutes} minutes between 08:00 and 20:00.` };
  },

  my_progress: async (action) => {
    const days = Math.min(Math.max(action.days ?? 7, 1), 90);
    const since = shiftDay(dayOf(new Date()), 1 - days);
    const [focus, tasks, study] = await Promise.all([
      focusStats(days),
      listTasks(),
      getStudyOverview().catch(() => null),
    ]);
    const done = tasks.filter((t) => t.status === "done" && dayOf(new Date(t.updated_at)) >= since).length;
    return {
      message: "Looked at your progress",
      data: [
        `Last ${plural(days, "day")}:`,
        `- Focus: ${focus.total_minutes} minutes (today ${focus.today_minutes}), streak ${plural(focus.streak_days, "day")}`,
        ...focus.by_day.filter((d) => d.minutes > 0).map((d) => `  ${d.date}: ${d.minutes} min`),
        `- Finished board tasks: ${done}`,
        study ? `- Flashcards: ${study.reviews_today} reviewed today, ${study.total_due} due, streak ${plural(study.streak, "day")}` : "",
      ]
        .filter(Boolean)
        .join("\n"),
    };
  },

  create_task: async (action) => {
    const created = await intelCreateTask({
      projectId: action.project_id ?? null,
      title: action.title,
      description: action.description ?? null,
      priority: action.priority ?? null,
      dueDate: action.due_date || null,
    });
    const store = useAetherStore.getState();
    if (created.created_project) store.upsertTaskProject(created.project);
    if (store.selectedProjectId === created.project.id) store.upsertTaskItem(created.task);
    return {
      message: `Added “${created.task.title}” to ${created.project.name}${action.due_date ? ` · due ${dayLabel(action.due_date)}` : ""}`,
      data: `Created task_id=${created.task.id} "${created.task.title}" in ${created.project.name}`,
      open: () => showTasks(created.project.id),
      undo: async () => {
        await deleteTask(created.task.id);
        useAetherStore.getState().removeTaskItem(created.task.id);
      },
    };
  },

  update_task: async (action) => {
    const before = await getTask(action.task_id);
    const patch: TaskItemPatch = {};
    if (action.title) patch.title = action.title;
    if (action.status) patch.status = action.status;
    if (action.priority) patch.priority = action.priority;
    // "" clears the date; leaving the field out keeps it.
    if (action.due_date !== undefined) patch.due_date = action.due_date || null;
    if (Object.keys(patch).length === 0) throw new Error("There is nothing to change: give a title, status, priority or due_date.");
    const save = async (change: TaskItemPatch) => {
      const task = await updateTask(action.task_id, change);
      const store = useAetherStore.getState();
      if (store.selectedProjectId === task.project_id) store.upsertTaskItem(task);
      return task;
    };
    const task = await save(patch);
    const what = patch.status === "done" ? "Finished" : "Changed";
    return {
      message: `${what} “${task.title}”${action.due_date ? ` · due ${dayLabel(action.due_date)}` : ""}`,
      open: () => showTasks(task.project_id),
      undo: async () => {
        const { title, status, priority, due_date } = before;
        await save({ title, status, priority, due_date });
      },
    };
  },

  set_note_task: async (action) => {
    const path = await notePath(action.path);
    let text = "";
    const undo = await changeNote(path, async () => {
      let task = (await listVaultTasks({ note_path: path })).find((t) => t.line === action.line - 1);
      if (!task) throw new Error(`Line ${action.line} of “${nameOf(path)}” is not a checkbox. Look it up with list_tasks.`);
      if (action.done !== undefined) task = await setVaultTaskStatus(task, action.done ? "done" : "todo");
      if (action.due_date !== undefined) task = await setVaultTaskDue(task, action.due_date || null);
      if (action.priority !== undefined) task = await setVaultTaskPriority(task, action.priority);
      text = task.text_clean;
      return getNoteContent(path);
    });
    const what = action.done === undefined ? "Changed" : action.done ? "Ticked off" : "Reopened";
    return { message: `${what} “${text}”`, undo, open: () => openNote(path) };
  },

  create_calendar_event: async (action) => {
    const times = eventTimes(action);
    const recurrence = repeatRule(action.repeat, action.repeat_until, times.all_day ? times.start : dayOf(new Date(times.start)));
    const event = await createCalendarEvent({
      title: action.title,
      description: action.description ?? "",
      ...times,
      due: null,
      color: DEFAULT_CALENDAR_COLOR,
      tags: [],
      attendees: [],
      location: action.location ?? null,
      source_note_path: null,
      recurrence,
    });
    useAetherStore.getState().upsertCalendarEvent(event);
    const rule = recurrence && describeRecurrence(recurrence, startDay(event));
    const repeats = rule ? `, ${rule[0].toLowerCase()}${rule.slice(1)}` : "";
    const when = `${formatEventTimes(event)}${repeats}`;
    const reminders = await getReminderSettings().then((s) => s.enabled, () => true);
    return {
      message: `Added “${event.title}” · ${when}`,
      data: `Created event id=${event.id} "${event.title}" on ${when}${
        reminders ? "" : "\nReminders are switched off, so nothing will ring. They can be switched on in Settings → General."
      }`,
      open: showCalendar,
      undo: async () => {
        await deleteCalendarEvent(event.id);
        useAetherStore.getState().removeCalendarEvent(event.id);
      },
    };
  },

  update_calendar_event: async (action) => {
    const current = await findEvent(action.id);
    const patch: CalendarEventPatch = {};
    if (action.title !== undefined) patch.title = action.title;
    if (action.description !== undefined) patch.description = action.description;
    if (action.location !== undefined) patch.location = action.location || null;
    if (action.start !== undefined || action.end !== undefined || action.all_day !== undefined) {
      Object.assign(patch, changedEventTimes(current, action));
    }
    if (current.series_id && current.occurrence_date) {
      const changed = { ...current, ...patch };
      const series = await getCalendarEvent(current.series_id);
      await applySeriesPlan(planEdit(series, current.occurrence_date, "this", changed));
      return { message: `Changed “${changed.title}” · ${formatEventTimes(changed)}, only that day`, open: showCalendar };
    }
    const save = async (change: CalendarEventPatch) => {
      const event = await updateCalendarEvent(action.id, change);
      useAetherStore.getState().upsertCalendarEvent(event);
      return event;
    };
    const event = await save(patch);
    return {
      message: `Changed “${event.title}” · ${formatEventTimes(event)}`,
      open: showCalendar,
      undo: async () => {
        const { title, description, location, start, end, all_day } = current;
        await save({ title, description, location, start, end, all_day });
      },
    };
  },

  delete_calendar_event: async (action) => {
    const event = await findEvent(action.id);
    if (event.series_id) {
      await deleteOccurrence(event, "this");
      return { message: `Deleted “${event.title}” · ${formatEventTimes(event)}, only that day` };
    }
    if (event.recurrence) {
      await deleteOccurrence(event, "all");
      return { message: `Deleted “${event.title}” and all its repetitions` };
    }
    await deleteCalendarEvent(action.id);
    useAetherStore.getState().removeCalendarEvent(action.id);
    return {
      message: `Deleted “${event.title}” · ${formatEventTimes(event)}`,
      undo: async () => {
        useAetherStore.getState().upsertCalendarEvent(await createCalendarEvent(event));
      },
    };
  },

  focus: async (action) => {
    const focus = useFocusStore.getState();
    if (action.do === "stop") {
      focus.stop();
      return { message: "Stopped the focus timer" };
    }
    if (focus.timer.status === "running") throw new Error("The focus timer is running already.");
    const usual = focus.settings.workMinutes;
    const minutes = action.minutes ? Math.min(Math.max(action.minutes, 1), 180) : usual;
    focus.updateSettings({ workMinutes: minutes });
    if (action.task) focus.startFor(action.task);
    else focus.start();
    // Only this one is longer or shorter; a running timer keeps its length.
    focus.updateSettings({ workMinutes: usual });
    return {
      message: `Started ${plural(minutes, "minute")} of focus${action.task ? ` on “${action.task}”` : ""}`,
      open: () => useAetherStore.getState().setView("focus"),
      undo: async () => useFocusStore.getState().stop(),
    };
  },
};
