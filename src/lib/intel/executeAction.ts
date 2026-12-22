/**
 * Execute one agent action: route it to the right IPC command, apply the
 * side effects to the app stores (vault list, open note, calendar, task
 * board) and make sure it lands in the audit log.
 *
 * The `cmd_intel_*` commands audit themselves in Rust; everything routed
 * through other commands is recorded here with `cmd_intel_audit_record`
 * right after it ran (best effort — an audit failure never hides the
 * action's own result).
 */
import type {
  AgentAction,
  CalendarEvent,
  CalendarEventPatch,
  CommandOutput,
  Recurrence,
  TaskItemPatch,
  TaskPriority,
  TaskStatus,
} from "../../types";
import {
  agentAddMemoryFact,
  agentClipUrl,
  agentOpenUrl,
  agentSaveAetherNote,
  createCalendarEvent,
  createNote,
  deleteCalendarEvent,
  executeAgentAction,
  getAetherNotes,
  getCalendarEvent,
  getVaultNotes,
  getVaultPrefs,
  importCalendarIcs,
  intelCreateTask,
  intelDeleteNote,
  intelGitCommit,
  intelMoveNote,
  intelRunCommand,
  intelToggleVaultTask,
  listCalendarEvents,
  readIcsFromPath,
  recordAgentAudit,
  updateCalendarEvent,
  updateTask,
} from "../ipc";
import { useAetherStore } from "../store";
import { buildClipNote, clipNoteName } from "../clipper";
import { DEFAULT_CALENDAR_COLOR } from "../calendarColors";
import { applyRemap } from "../files/actions";
import { reloadOpenNote, waitForCleanNote } from "./noteEdits";
import { applySeriesPlan, deleteOccurrence } from "../calendar/applySeries";
import { describeRecurrence, draftFromRule, expandEvents, ruleFromDraft } from "../calendar/recurrence";
import { planEdit, startDay } from "../calendar/series";
import { eventsBetween } from "../home/agenda";
import { isDailyNote } from "../home/daily";
import { todayIso } from "../vaulttasks/dates";
import { changedEventTimes, dayOf, eventTimes, formatEventTimes, shiftDay } from "./eventTimes";
import { describeEvents, listOpenTasks, readNote, searchNotes } from "./lookups";

/** What an executed action reports back to the chat. */
export interface ActionOutcome {
  /** One line for the result chip. */
  message: string;
  /** Shell output of `run_command`. */
  output?: CommandOutput;
  /** What the model gets back; without it, `message`. */
  data?: string;
  /** Notes a lookup read. */
  notes?: string[];
}

/** Kinds executed (and audited) by `cmd_intel_*` commands. */
export const RUST_AUDITED_KINDS: ReadonlySet<AgentAction["action"]> = new Set([
  "run_command",
  "delete_note",
  "move_note",
  "git_commit",
  "create_task",
  "toggle_vault_task",
]);

async function refreshVaultNotes(): Promise<void> {
  const notes = await getVaultNotes();
  useAetherStore.getState().setVaultNotes(notes);
}

/** The absolute path of the note being edited, when an action targets it by name or path. */
function openNoteMatching(target: string): string | null {
  const selected = useAetherStore.getState().selectedNotePath;
  if (!selected) return null;
  const t = target.trim().replace(/\\/g, "/").replace(/\.md$/i, "").toLowerCase();
  const s = selected.replace(/\\/g, "/").replace(/\.md$/i, "").toLowerCase();
  if (!t) return null;
  return s === t || s.endsWith(`/${t}`) ? selected : null;
}

const REPEATS = ["daily", "weekdays", "weekly", "biweekly", "monthly", "yearly"] as const;

/** The recurrence rule of a `create_calendar_event` action. */
function repeatRule(action: Extract<AgentAction, { action: "create_calendar_event" }>, start: string): Recurrence | null {
  if (!action.repeat || /^(none|never|no)$/i.test(action.repeat.trim())) return null;
  const draft = { ...draftFromRule(null, start), preset: oneOf(action.repeat, REPEATS, "repeat") };
  const { rule, error } = ruleFromDraft(
    action.repeat_until ? { ...draft, end: "on", until: action.repeat_until.trim().slice(0, 10) } : draft,
    start
  );
  if (error) throw new Error(`repeat: ${error}`);
  return rule;
}

/** The event an id from `list_calendar_events` stands for: `<id>`, or `<id>@<date>` for one repetition. */
async function findEvent(id: string): Promise<CalendarEvent> {
  const events = await listCalendarEvents();
  const day = /@(\d{4}-\d{2}-\d{2})$/.exec(id)?.[1];
  const found = (day ? expandEvents(events, day, day) : events).find((e) => e.id === id);
  if (!found) throw new Error(`There is no event with the id ${id}. Look it up with list_calendar_events.`);
  return found;
}

const MAX_COMMAND_CHARS = 6_000;
const TASK_STATUSES: readonly TaskStatus[] = ["backlog", "todo", "in_progress", "done"];
const TASK_PRIORITIES: readonly TaskPriority[] = ["none", "low", "medium", "high", "urgent"];

function oneOf<T extends string>(value: string, allowed: readonly T[], field: string): T {
  const found = allowed.find((a) => a === value.trim().toLowerCase().replace(/[\s-]+/g, "_"));
  if (!found) throw new Error(`${field} "${value}" does not exist. Use ${allowed.join(", ")}.`);
  return found;
}

/** Keep the start and the (usually more telling) end of long output. */
function clipMiddle(text: string, max: number): string {
  if (text.length <= max) return text;
  const head = Math.floor(max / 3);
  return `${text.slice(0, head)}\n… ${text.length - max} characters left out …\n${text.slice(-(max - head))}`;
}

async function route(action: AgentAction): Promise<ActionOutcome> {
  const store = useAetherStore.getState();
  switch (action.action) {
    case "create_note": {
      const message = await executeAgentAction(action);
      await refreshVaultNotes();
      return { message };
    }
    case "append_daily": {
      const selected = store.selectedNotePath;
      const prefs = await getVaultPrefs().catch(() => null);
      const open = selected && isDailyNote(selected, new Date(), prefs) ? selected : null;
      if (open) await waitForCleanNote(open);
      const message = await executeAgentAction(action);
      await refreshVaultNotes();
      if (open) await reloadOpenNote(open);
      return { message };
    }
    case "append_note": {
      const open = openNoteMatching(action.path);
      if (open) await waitForCleanNote(open);
      const message = await executeAgentAction(action);
      await refreshVaultNotes();
      if (open) await reloadOpenNote(open);
      return { message };
    }
    case "add_memory_fact": {
      const result = await agentAddMemoryFact(action.fact, action.category);
      return { message: result.kind === "fact_saved" ? `Remembered: "${action.fact}"` : "Fact saved" };
    }
    case "save_aether_note": {
      await agentSaveAetherNote(action.title, action.content);
      store.setAetherNotes(await getAetherNotes());
      return { message: `Saved to AETHER Notes: "${action.title}"` };
    }
    case "open_url": {
      await agentOpenUrl(action.url);
      return { message: `Opened ${action.url}` };
    }
    case "clip_url": {
      // The backend fetches the HTML; turndown (a JS dependency) converts it.
      const result = await agentClipUrl(action.url);
      if (result.kind !== "clipped_page") throw new Error("The page could not be clipped.");
      const now = new Date();
      const created = await createNote(`clips/${clipNoteName(result.path.title, now)}`, buildClipNote(result.path, now));
      await refreshVaultNotes();
      return { message: `Clipped to ${created}` };
    }
    case "create_calendar_event": {
      const times = eventTimes(action);
      const recurrence = repeatRule(action, times.all_day ? times.start : dayOf(new Date(times.start)));
      const event = await createCalendarEvent({
        title: action.title,
        description: action.description ?? "",
        ...times,
        due: action.due ?? null,
        color: action.color ?? DEFAULT_CALENDAR_COLOR,
        tags: action.tags ?? [],
        attendees: action.attendees ?? [],
        location: action.location ?? null,
        source_note_path: null,
        recurrence,
      });
      store.upsertCalendarEvent(event);
      const rule = recurrence && describeRecurrence(recurrence, startDay(event));
      const repeats = rule ? `, ${rule[0].toLowerCase()}${rule.slice(1)}` : "";
      return {
        message: `Created event "${event.title}" on ${formatEventTimes(event)}${repeats}`,
        data: `Created event id=${event.id} "${event.title}" on ${formatEventTimes(event)}${repeats}`,
      };
    }
    case "update_calendar_event": {
      const current = await findEvent(action.id);
      const patch: CalendarEventPatch = {};
      if (action.title != null) patch.title = action.title;
      if (action.description != null) patch.description = action.description;
      if (action.start != null || action.end != null || action.all_day != null) {
        Object.assign(patch, changedEventTimes(current, action));
      }
      if (action.due != null) patch.due = action.due || null;
      if (action.color != null) patch.color = action.color;
      if (action.tags != null) patch.tags = action.tags;
      if (action.attendees != null) patch.attendees = action.attendees;
      if (action.location != null) patch.location = action.location || null;
      if (current.series_id && current.occurrence_date) {
        const changed = { ...current, ...patch };
        const series = await getCalendarEvent(current.series_id);
        await applySeriesPlan(planEdit(series, current.occurrence_date, "this", changed));
        return { message: `Updated event "${changed.title}" (${formatEventTimes(changed)}), only on that day` };
      }
      const event = await updateCalendarEvent(action.id, patch);
      store.upsertCalendarEvent(event);
      return { message: `Updated event "${event.title}" (${formatEventTimes(event)})` };
    }
    case "delete_calendar_event": {
      const event = await findEvent(action.id);
      if (event.series_id) {
        await deleteOccurrence(event, "this");
        return { message: `Deleted event "${event.title}" (${formatEventTimes(event)}), only on that day` };
      }
      if (event.recurrence) await deleteOccurrence(event, "all");
      else {
        await deleteCalendarEvent(action.id);
        store.removeCalendarEvent(action.id);
      }
      return { message: `Deleted event "${event.title}"` };
    }
    case "list_calendar_events": {
      const events = await listCalendarEvents();
      const from = action.from?.trim().slice(0, 10) || (action.to ? shiftDay(action.to.trim().slice(0, 10), -30) : todayIso());
      const to = action.to?.trim().slice(0, 10) || shiftDay(from, 30);
      return describeEvents(eventsBetween(events, from, to));
    }
    case "search_notes":
      return searchNotes(action, store.vaultPath);
    case "read_note":
      return readNote(action.path, store.vaultPath);
    case "list_tasks":
      return listOpenTasks(action, store.vaultPath);
    case "import_calendar_ics": {
      const content = await readIcsFromPath(action.path);
      const r = await importCalendarIcs(content, action.overwrite_existing, action.default_color ?? DEFAULT_CALENDAR_COLOR);
      store.setCalendarEvents(await listCalendarEvents());
      return { message: `Imported: ${r.added} added, ${r.updated} updated, ${r.skipped} skipped` };
    }
    case "run_command": {
      const output = await intelRunCommand(action.command, action.cwd ?? null);
      const where = output.cwd.split(/[\\/]/).filter(Boolean).pop() ?? output.cwd;
      const message = output.timed_out
        ? `Timed out in ${where}`
        : output.exit_code === 0
          ? `Ran in ${where}`
          : output.exit_code === null
            ? `Stopped in ${where}`
            : `Exited with code ${output.exit_code} in ${where}`;
      const text = [output.stdout, output.stderr].map((t) => t.trim()).filter(Boolean).join("\n--- stderr ---\n");
      return { message, output, data: `${message}\n${clipMiddle(text, MAX_COMMAND_CHARS) || "(no output)"}` };
    }
    case "delete_note": {
      const open = openNoteMatching(action.path);
      if (open) await waitForCleanNote(open);
      const trashed = await intelDeleteNote(action.path);
      const s = useAetherStore.getState();
      if (s.openNoteTabs.includes(trashed.original_path)) s.closeNoteTab(trashed.original_path);
      if (open && open !== trashed.original_path && s.openNoteTabs.includes(open)) s.closeNoteTab(open);
      await refreshVaultNotes();
      return { message: `Moved to trash: ${trashed.trash_path.split(/[\\/]/).pop() ?? trashed.trash_path}` };
    }
    case "move_note": {
      const open = openNoteMatching(action.from);
      // Links are rewritten on disk, also in the note that is open right now.
      const selected = store.selectedNotePath;
      if (selected) await waitForCleanNote(selected);
      const moved = await intelMoveNote(action.from, action.to);
      applyRemap((path) => (path === moved.from || path === open ? moved.to : path));
      await refreshVaultNotes();
      if (selected && useAetherStore.getState().selectedNotePath === selected) await reloadOpenNote(selected);
      const links = moved.updated_links;
      return { message: `Moved to ${moved.to}${links > 0 ? ` (${links} link${links === 1 ? "" : "s"} updated)` : ""}` };
    }
    case "git_commit": {
      const commit = await intelGitCommit(action.project_path, action.message);
      return {
        message: `Committed ${commit.commit_id.slice(0, 7)} on ${commit.branch} (${commit.files.length} file${commit.files.length === 1 ? "" : "s"})`,
      };
    }
    case "create_task": {
      const created = await intelCreateTask({
        projectId: action.project_id ?? null,
        title: action.title,
        description: action.description ?? null,
        priority: action.priority ?? null,
        dueDate: action.due_date ?? null,
      });
      const s = useAetherStore.getState();
      if (created.created_project) s.upsertTaskProject(created.project);
      if (s.selectedProjectId === created.project.id) s.upsertTaskItem(created.task);
      return { message: `Task "${created.task.title}" added to ${created.project.name}` };
    }
    case "update_task": {
      const patch: TaskItemPatch = {};
      if (action.title) patch.title = action.title;
      if (action.status) patch.status = oneOf(action.status, TASK_STATUSES, "status");
      if (action.priority) patch.priority = oneOf(action.priority, TASK_PRIORITIES, "priority");
      // "" clears the date; leaving the field out keeps it.
      if (action.due_date != null) patch.due_date = action.due_date || null;
      if (Object.keys(patch).length === 0) throw new Error("There is nothing to change: give a title, status, priority or due_date.");
      const task = await updateTask(action.task_id, patch);
      const s = useAetherStore.getState();
      if (s.selectedProjectId === task.project_id) s.upsertTaskItem(task);
      return { message: `Updated task "${task.title}"` };
    }
    case "toggle_vault_task": {
      const open = openNoteMatching(action.note_path);
      if (open) await waitForCleanNote(open);
      const toggled = await intelToggleVaultTask(action.note_path, action.line);
      await reloadOpenNote(toggled.path);
      return { message: `${toggled.checked ? "Checked" : "Unchecked"} "${toggled.text}"` };
    }
  }
}

/**
 * Run an (already approved) action. Resolves with its outcome or rejects
 * with a readable error; either way the action is in the audit log.
 */
export async function runAgentAction(action: AgentAction): Promise<ActionOutcome> {
  const auditHere = !RUST_AUDITED_KINDS.has(action.action);
  try {
    const outcome = await route(action);
    if (auditHere) void recordAgentAudit(action, "ok", outcome.message).catch(() => undefined);
    return outcome;
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    if (auditHere) void recordAgentAudit(action, "error", message).catch(() => undefined);
    throw new Error(message);
  }
}

/** Record that the user denied an action (best effort). */
export function recordDenied(action: AgentAction): void {
  void recordAgentAudit(action, "denied", null).catch(() => undefined);
}
