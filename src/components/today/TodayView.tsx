import { useEffect, useMemo, useState } from "react";
import { Search } from "lucide-react";
import type { CalendarEvent, Project, TaskItem } from "../../types";
import { openConversation } from "../../lib/agentChatBus";
import { agendaFor } from "../../lib/home/agenda";
import { EVENING_HOUR, uncommittedProjects } from "../../lib/home/day";
import { livePinDeps, openPin, PIN_KIND_META } from "../../lib/home/pinActions";
import { useHomeStore } from "../../lib/homeStore";
import { useIdeStore } from "../../lib/ideStore";
import { appendDaily, dailyNote } from "../../lib/ipc";
import { usePinsStore } from "../../lib/pinsStore";
import { plannerTasks, type PlannerTask } from "../../lib/planner/plan";
import { usePlannerStore } from "../../lib/plannerStore";
import { useAetherStore } from "../../lib/store";
import { addDaysIso, todayIso } from "../../lib/vaulttasks/dates";
import { useVaultTasksStore } from "../../lib/vaultTasksStore";
import { useShellStore } from "../../shell/shellStore";
import { Button, Kbd, toast } from "../../ui";
import { EventEditorModal } from "../EventEditorModal";
import { useNow } from "../home/hooks";
import { TaskDetailModal } from "../TaskDetailModal";
import { ContinueCards } from "./ContinueCards";
import { GettingStarted, isStarterNote } from "./GettingStarted";
import { Schedule } from "./Schedule";
import { SkyHero } from "./SkyHero";
import { TodoList } from "./TodoList";
import { RoutineResults } from "./RoutineResults";
import { WrapUp } from "./WrapUp";

const errorMessage = (e: unknown) => (e instanceof Error ? e.message : String(e));

/**
 * Today — where every day in the app starts and ends: the day at a glance,
 * the way back into the last work, what is due and what is on, and in the
 * evening a tidy end.
 */
export function TodayView() {
  const now = new Date(useNow(30_000));
  const today = todayIso(now);
  const { vaultPath, vaultNotes, projects, calendarEvents, setView, setChatOpen, selectNote } = useAetherStore();
  const home = useHomeStore();
  const noteTasks = useVaultTasksStore((s) => s.tasks);
  const noteError = useVaultTasksStore((s) => s.error);
  const shell = useShellStore.getState();
  const [editing, setEditing] = useState<{ event: CalendarEvent } | { task: TaskItem } | null>(null);

  useEffect(() => {
    void useHomeStore.getState().refresh();
    if (vaultPath) void useVaultTasksStore.getState().load({ silent: true }).catch(() => undefined);
  }, [vaultPath]);

  const events = useMemo(() => agendaFor(calendarEvents, today), [calendarEvents, today]);
  const open = useMemo(() => plannerTasks(home.boardTasks, home.taskProjects, noteTasks), [home.boardTasks, home.taskProjects, noteTasks]);
  const due = useMemo(
    () => open.filter((t) => t.due !== null && t.due <= today).sort((a, b) => a.due!.localeCompare(b.due!)),
    [open, today]
  );

  const openNote = (path: string) => {
    selectNote(path);
    setView("editor");
  };
  const openDaily = async () => {
    try {
      const path = await dailyNote();
      if (!vaultNotes.some((n) => n.path === path)) await home.refreshVault().catch(() => undefined);
      openNote(path);
    } catch (e) {
      toast.error("Could not open today's note", { description: errorMessage(e) });
    }
  };
  const addToDaily = async (text: string) => {
    try {
      await appendDaily(text);
      toast.success("Added to today's note", { description: text });
      await home.refreshVault().catch(() => undefined);
    } catch (e) {
      toast.error("Could not add to today's note", { description: errorMessage(e) });
      throw e;
    }
  };
  const openProject = (project: Project) => {
    useIdeStore.getState().setRoot(project.path);
    setView("ide");
  };
  const openTask = (task: PlannerTask) => {
    if (task.board) setEditing({ task: task.board });
    else if (task.note) useVaultTasksStore.getState().openTaskNote(task.note);
  };

  return (
    <div className="view today">
      <div className="view-body today-scroll">
        <SkyHero now={now} events={events} openTasks={due.length} onOpenEvent={(event) => setEditing({ event })} />
        <div className="today-column">
          <button type="button" className="today-ask" onClick={() => shell.setLauncherOpen(true)}>
            <Search size={18} aria-hidden="true" />
            <span className="today-ask-text">Find a note, open a project, run a command…</span>
            <Kbd shortcut="mod+k" />
          </button>

          <RoutineResults today={today} />

          {home.loaded && (
            <GettingStarted
              progress={{
                notes: vaultNotes.some((n) => !isStarterNote(n.name)),
                code: projects.length > 0,
                task: home.boardTasks.length + events.length > 0 || noteTasks.some((t) => !isStarterNote(t.note_name)),
                agent: home.conversations.length > 0,
              }}
            />
          )}

          {now.getHours() >= EVENING_HOUR && (
            <WrapUp
              tasks={due}
              projects={uncommittedProjects(projects)}
              onPostpone={() => void usePlannerStore.getState().moveAll(due, addDaysIso(today, 1))}
              onReview={openProject}
            />
          )}

          <ContinueCards
            now={now.getTime()}
            vaultPath={vaultPath}
            notes={vaultNotes}
            projects={projects}
            conversations={home.conversations}
            onOpenNote={openNote}
            onOpenProject={openProject}
            onOpenConversation={(c) =>
              void openConversation(c.id).catch((e: unknown) => toast.error("Could not open the conversation", { description: errorMessage(e) }))
            }
            onNewNote={() => (vaultPath ? shell.setNewNoteOpen(true) : shell.openSettings("vault"))}
            onAddProject={() => setView("projects")}
            onAskAgent={() => setChatOpen(true)}
          />
          <PinnedRow />

          <div className="today-columns">
            <TodoList
              tasks={due}
              today={today}
              loaded={home.loaded}
              error={[home.errors.tasks, vaultPath ? noteError : null].filter(Boolean).join(" ") || null}
              onOpen={openTask}
              onOpenPlanner={() => setView("planner")}
            />
            <Schedule
              events={calendarEvents}
              today={today}
              now={now}
              error={home.errors.events ?? null}
              hasVault={vaultPath !== null}
              onOpenEvent={(event) => setEditing({ event })}
              onNewEvent={() => shell.setCreating("event")}
              onOpenDaily={() => void openDaily()}
              onAppendDaily={addToDaily}
            />
          </div>
        </div>
      </div>

      {editing && "event" in editing && <EventEditorModal event={editing.event} prefilledDate={null} onClose={() => setEditing(null)} />}
      {editing && "task" in editing && (
        <TaskDetailModal
          task={editing.task}
          defaultStatus="todo"
          onClose={() => {
            setEditing(null);
            void useHomeStore.getState().refreshTasks();
          }}
        />
      )}
    </div>
  );
}

/** Pinned things as a row of chips; nothing at all without pins. */
function PinnedRow() {
  const groups = usePinsStore((s) => s.groups);
  const setPinsDrawerOpen = useHomeStore((s) => s.setPinsDrawerOpen);
  const pins = groups.flatMap((g) => g.items);
  if (pins.length === 0) return null;
  return (
    <section className="today-pins" aria-label="Pinned">
      {pins.slice(0, 8).map((pin) => {
        const Icon = PIN_KIND_META[pin.kind].icon;
        return (
          <button
            key={pin.id}
            type="button"
            className="today-pin"
            onClick={() =>
              void openPin(pin, livePinDeps()).catch((e: unknown) => toast.error("Could not open the pin", { description: errorMessage(e) }))
            }
          >
            <Icon size={14} aria-hidden="true" />
            <span>{pin.label}</span>
          </button>
        );
      })}
      <Button size="sm" variant="ghost" onClick={() => setPinsDrawerOpen(true)}>
        {pins.length > 8 ? `All ${pins.length} pins` : "Edit"}
      </Button>
    </section>
  );
}
