/**
 * State and actions of the Planner. The data itself stays where it lives:
 * board tasks in `homeStore`, note tasks in `vaultTasksStore`, events in the
 * global `calendarEvents`. Every change reports with a toast and can be
 * undone from it.
 */
import { create } from "zustand";
import type { TaskProject } from "../types";
import { toast } from "../ui/Toast";
import { DEFAULT_CALENDAR_COLOR } from "./calendarColors";
import { eventsBetween } from "./home/agenda";
import { useHomeStore } from "./homeStore";
import { createCalendarEvent, createTask, createTaskProject, deleteCalendarEvent, intelComplete } from "./ipc";
import { briefingPrompt, type BriefingKind } from "./planner/briefing";
import { clock, dueText, freeSlot, parseQuickTask, plannerTasks, type PlannerTask } from "./planner/plan";
import { useAetherStore } from "./store";
import { addDaysIso, todayIso } from "./vaulttasks/dates";
import { composeTaskText } from "./vaulttasks/edit";
import { useVaultTasksStore } from "./vaultTasksStore";
import { cleanAnswer } from "./writing/clean";

/** Length of a block made from a task. */
export const BLOCK_MINUTES = 60;
/** Quick-add target that writes to today's daily note instead of a project. */
export const DAILY_TARGET = "daily";
const TARGET_KEY = "aether-planner-target";

/** An AI summary being written or shown. */
export interface Briefing {
  kind: BriefingKind;
  status: "loading" | "done" | "error";
  text: string;
}

interface PlannerState {
  /** The day the timeline shows; `null` follows today. */
  day: string | null;
  /** Keys of tasks being saved. */
  busy: Record<string, true>;
  briefing: Briefing | null;
  /** Where the quick-add line puts tasks: a project id or {@link DAILY_TARGET}. */
  target: string | null;
  /** Bumped to focus the quick-add field. */
  addFocusToken: number;

  setDay: (day: string | null) => void;
  setTarget: (target: string) => void;
  requestAddFocus: () => void;
  /** Reload tasks and events. */
  refresh: () => Promise<void>;
  complete: (task: PlannerTask) => Promise<void>;
  reschedule: (task: PlannerTask, due: string | null) => Promise<void>;
  /** Move all overdue tasks to today. */
  rollOverdue: () => Promise<void>;
  /** Give several tasks the same new date. */
  moveAll: (tasks: PlannerTask[], due: string) => Promise<void>;
  /** Block time for a task in the calendar; without a minute, the next free slot of `day`. */
  schedule: (task: PlannerTask, day: string, minute?: number) => Promise<void>;
  /** Add a task from the quick-add line; resolves to whether it was saved. */
  add: (line: string) => Promise<boolean>;
  brief: (kind: BriefingKind) => Promise<void>;
  closeBriefing: () => void;
}

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

function loadTarget(): string | null {
  try {
    return window.localStorage.getItem(TARGET_KEY);
  } catch {
    return null;
  }
}

/** The open tasks as the planner shows them. */
export function currentPlannerTasks(): PlannerTask[] {
  const { boardTasks, taskProjects } = useHomeStore.getState();
  return plannerTasks(boardTasks, taskProjects, useVaultTasksStore.getState().tasks);
}

/** The target in use: the stored one if it still exists, else the first project or the daily note. */
export function resolveTarget(target: string | null, projects: TaskProject[]): string {
  if (target === DAILY_TARGET || projects.some((p) => p.id === target)) return target as string;
  return projects[0]?.id ?? DAILY_TARGET;
}

/** `today`, `tomorrow` or the date. */
function dayName(due: string): string {
  const today = todayIso();
  if (due === today) return "today";
  return due === addDaysIso(today, 1) ? "tomorrow" : dueText(due, today);
}

async function saveDue(task: PlannerTask, due: string | null): Promise<void> {
  if (task.board) await useHomeStore.getState().updateBoardTask(task.board.id, { due_date: due });
  else if (task.note) {
    // Its line may have been rewritten since the row was drawn.
    const current = useVaultTasksStore.getState().tasks.find((t) => t.note_path === task.note?.note_path && t.line === task.note?.line);
    await useVaultTasksStore.getState().setDue(current ?? task.note, due);
  }
}

let briefingRun = 0;

export const usePlannerStore = create<PlannerState>((set, get) => {
  const saving = async (task: PlannerTask, work: () => Promise<void>) => {
    if (get().busy[task.key]) return;
    set((s) => ({ busy: { ...s.busy, [task.key]: true } }));
    try {
      await work();
    } finally {
      set((s) => {
        const busy = { ...s.busy };
        delete busy[task.key];
        return { busy };
      });
    }
  };

  const undoable = (title: string, description: string, undo: () => Promise<unknown>) =>
    toast.success(title, {
      description,
      action: {
        label: "Undo",
        onClick: () => void undo().catch((e: unknown) => toast.error("Could not undo", { description: message(e) })),
      },
    });

  return {
    day: null,
    busy: {},
    briefing: null,
    target: loadTarget(),
    addFocusToken: 0,

    setDay: (day) => set({ day: day === todayIso() ? null : day }),
    setTarget: (target) => {
      set({ target });
      try {
        window.localStorage.setItem(TARGET_KEY, target);
      } catch {
        // storage unavailable — kept for this session
      }
    },
    requestAddFocus: () => set((s) => ({ addFocusToken: s.addFocusToken + 1 })),

    refresh: async () => {
      const home = useHomeStore.getState();
      await Promise.all([
        home.refreshTasks(),
        home.refreshEvents(),
        // Its error shows in the planner through the store.
        useVaultTasksStore.getState().load().catch(() => undefined),
      ]);
    },

    complete: (task) =>
      saving(task, async () => {
        try {
          if (task.board) {
            const { id, status } = task.board;
            await useHomeStore.getState().updateBoardTask(id, { status: "done" });
            undoable("Task completed", task.title, () => useHomeStore.getState().updateBoardTask(id, { status }));
          } else if (task.note) {
            const { status } = task.note;
            const done = await useVaultTasksStore.getState().toggle(task.note, true);
            undoable("Task completed", `${task.title} · ${task.source}`, () => useVaultTasksStore.getState().setStatus(done, status));
          }
        } catch (e) {
          toast.error("Could not complete the task", { description: message(e) });
        }
      }),

    reschedule: (task, due) =>
      saving(task, async () => {
        if (task.due === due) return;
        try {
          await saveDue(task, due);
          undoable(due ? `Moved to ${dueText(due, todayIso())}` : "Date removed", task.title, () => saveDue(task, task.due));
        } catch (e) {
          toast.error("Could not move the task", { description: message(e) });
        }
      }),

    rollOverdue: () => {
      const today = todayIso();
      return get().moveAll(
        currentPlannerTasks().filter((t) => t.due !== null && t.due < today),
        today
      );
    },

    moveAll: async (tasks, due) => {
      const moved: PlannerTask[] = [];
      const failed: string[] = [];
      const some = (list: unknown[]) => `${list.length} task${list.length === 1 ? "" : "s"}`;
      // One after the other: several tasks can live in the same note.
      for (const task of tasks) {
        await saving(task, async () => {
          try {
            await saveDue(task, due);
            moved.push(task);
          } catch (e) {
            failed.push(`${task.title}: ${message(e)}`);
          }
        });
      }
      if (moved.length > 0) {
        undoable(`Moved ${some(moved)} to ${dayName(due)}`, moved.map((t) => t.title).join(", "), async () => {
          for (const task of moved) await saveDue(task, task.due);
        });
      }
      if (failed.length > 0) toast.error(`Could not move ${some(failed)}`, { description: failed.join("\n") });
    },

    schedule: (task, day, minute) =>
      saving(task, async () => {
        const now = new Date();
        const events = eventsBetween(useAetherStore.getState().calendarEvents, day, day);
        const start = minute ?? freeSlot(events, day, BLOCK_MINUTES, day === todayIso(now) ? now : undefined);
        if (start === null) {
          toast.info("No free hour left on that day", { description: "Pick another day, or drag the task to a time." });
          return;
        }
        const from = new Date(`${day}T${clock(start)}:00`);
        try {
          const event = await createCalendarEvent({
            title: task.title,
            description: `From ${task.source}`,
            all_day: false,
            start: from.toISOString(),
            end: new Date(from.getTime() + BLOCK_MINUTES * 60_000).toISOString(),
            due: null,
            color: task.color ?? DEFAULT_CALENDAR_COLOR,
            tags: [],
            attendees: [],
            location: null,
            source_note_path: task.note?.note_path ?? null,
          });
          useAetherStore.getState().upsertCalendarEvent(event);
          undoable(`Planned for ${clock(start)}`, task.title, async () => {
            await deleteCalendarEvent(event.id);
            useAetherStore.getState().removeCalendarEvent(event.id);
          });
        } catch (e) {
          toast.error("Could not add the event", { description: message(e) });
        }
      }),

    add: async (line) => {
      const { title, due, priority } = parseQuickTask(line, todayIso());
      if (!title) return false;
      try {
        const { taskProjects } = useHomeStore.getState();
        const target = resolveTarget(get().target, taskProjects);
        if (target === DAILY_TARGET && useAetherStore.getState().vaultPath) {
          await useVaultTasksStore.getState().addToDailyNote(composeTaskText(title, due, priority));
        } else {
          const project =
            taskProjects.find((p) => p.id === target) ??
            taskProjects[0] ??
            (await createTaskProject({ name: "Inbox", description: "", color: DEFAULT_CALENDAR_COLOR }));
          await createTask({ projectId: project.id, title, description: "", status: "todo", priority, dueDate: due, labels: [] });
          await useHomeStore.getState().refreshTasks();
        }
        toast.success("Task added", { description: due ? `${title} · ${dueText(due, todayIso())}` : title });
        return true;
      } catch (e) {
        toast.error("Could not add the task", { description: message(e) });
        return false;
      }
    },

    brief: async (kind) => {
      const run = ++briefingRun;
      set({ briefing: { kind, status: "loading", text: "" } });
      const finish = (briefing: Briefing) => {
        if (run === briefingRun) set({ briefing });
      };
      const { provider, modelByProvider, calendarEvents, vaultNotes } = useAetherStore.getState();
      const { system, user } = briefingPrompt(kind, {
        now: new Date(),
        tasks: currentPlannerTasks(),
        board: useHomeStore.getState().boardTasks,
        noteTasks: useVaultTasksStore.getState().tasks,
        events: calendarEvents,
        notes: vaultNotes,
      });
      try {
        const text = cleanAnswer(await intelComplete({ system, user, model: modelByProvider[provider], provider }));
        finish(
          text
            ? { kind, status: "done", text }
            : { kind, status: "error", text: "The model returned an empty answer. Try again or pick another model." }
        );
      } catch (e) {
        finish({ kind, status: "error", text: message(e) });
      }
    },

    closeBriefing: () => {
      briefingRun++;
      set({ briefing: null });
    },
  };
});
