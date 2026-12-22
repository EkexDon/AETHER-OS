import { useEffect, useMemo, useState } from "react";
import { CalendarClock, CalendarPlus, RefreshCw, Sparkles, X } from "lucide-react";
import type { CalendarEvent, TaskItem } from "../../types";
import { eventsBetween } from "../../lib/home/agenda";
import { useHomeStore } from "../../lib/homeStore";
import { plannerTasks, type PlannerTask } from "../../lib/planner/plan";
import { usePlannerStore } from "../../lib/plannerStore";
import { useAetherStore } from "../../lib/store";
import { formatLongDate, todayIso } from "../../lib/vaulttasks/dates";
import { useVaultTasksStore } from "../../lib/vaultTasksStore";
import { Button, Card, IconButton, Spinner, ViewHeader } from "../../ui";
import { EventEditorModal } from "../EventEditorModal";
import { useNow } from "../home/hooks";
import { MarkdownRenderer } from "../MarkdownRenderer";
import { TaskDetailModal } from "../TaskDetailModal";
import { DayStrip } from "./DayStrip";
import { DayTimeline } from "./DayTimeline";
import { TaskList } from "./TaskList";

type Editor = { kind: "event"; event: CalendarEvent | null; time: string | null } | { kind: "task"; task: TaskItem } | null;

/**
 * Planner — every open task from the boards and the notes on the left, the
 * day in the calendar on the right. Tasks are dragged onto a time to block
 * it, or onto a day to move them.
 */
export function PlannerView() {
  const now = new Date(useNow(30_000));
  const today = todayIso(now);
  const selected = usePlannerStore((s) => s.day);
  // A day that has passed since it was chosen falls back to today.
  const day = selected && selected > today ? selected : today;
  const boardTasks = useHomeStore((s) => s.boardTasks);
  const projects = useHomeStore((s) => s.taskProjects);
  const errors = useHomeStore((s) => s.errors);
  const loadingTasks = useHomeStore((s) => s.loading.tasks);
  const noteTasks = useVaultTasksStore((s) => s.tasks);
  const noteError = useVaultTasksStore((s) => s.error);
  const calendarEvents = useAetherStore((s) => s.calendarEvents);
  const vaultPath = useAetherStore((s) => s.vaultPath);
  const [editor, setEditor] = useState<Editor>(null);
  const { setDay, refresh, schedule, reschedule, brief } = usePlannerStore.getState();

  useEffect(() => {
    void refresh();
  }, [refresh, vaultPath]);

  const tasks = useMemo(() => plannerTasks(boardTasks, projects, noteTasks), [boardTasks, projects, noteTasks]);
  const events = useMemo(() => eventsBetween(calendarEvents, day, day), [calendarEvents, day]);
  const dueToday = tasks.filter((t) => t.due !== null && t.due <= today).length;
  const problems = [errors.tasks, errors.events, vaultPath ? noteError : null].filter(Boolean);

  const open = (task: PlannerTask) => {
    if (task.board) setEditor({ kind: "task", task: task.board });
    else if (task.note) useVaultTasksStore.getState().openTaskNote(task.note);
  };
  const byKey = (key: string) => tasks.find((t) => t.key === key);

  return (
    <div className="view planner">
      <ViewHeader
        title="Planner"
        icon={CalendarClock}
        subtitle={`${formatLongDate(day)} · ${dueToday === 0 ? "nothing due" : `${dueToday} due today`}`}
        actions={
          <>
            <Button size="sm" iconLeft={<Sparkles size={14} />} onClick={() => void brief("day")}>
              Briefing
            </Button>
            <Button size="sm" variant="ghost" onClick={() => void brief("week")}>
              Weekly review
            </Button>
            <Button
              size="sm"
              variant="primary"
              iconLeft={<CalendarPlus size={14} />}
              onClick={() => setEditor({ kind: "event", event: null, time: null })}
            >
              New event
            </Button>
          </>
        }
      />
      <div className="view-body planner-body">
        {problems.length > 0 && (
          <p className="ui-notice ui-notice-danger planner-problem" role="alert">
            {problems.join(" ")}
            <Button size="sm" variant="ghost" iconLeft={<RefreshCw size={14} />} loading={loadingTasks} onClick={() => void refresh()}>
              Try again
            </Button>
          </p>
        )}
        <BriefingCard />
        <div className="planner-columns">
          <TaskList
            tasks={tasks}
            projects={projects}
            events={events}
            today={today}
            day={day}
            hasVault={vaultPath !== null}
            onOpen={open}
          />
          <section className="planner-calendar" aria-label="Day">
            <DayStrip
              today={today}
              day={day}
              tasks={tasks}
              onSelect={setDay}
              onDropTask={(key, target) => {
                const task = byKey(key);
                if (task) void reschedule(task, target);
              }}
            />
            <DayTimeline
              day={day}
              nowMinute={day === today ? now.getHours() * 60 + now.getMinutes() : null}
              events={events}
              onOpenEvent={(event) => setEditor({ kind: "event", event, time: null })}
              onCreateAt={(time) => setEditor({ kind: "event", event: null, time })}
              onDropTask={(key, minute) => {
                const task = byKey(key);
                if (task) void schedule(task, day, minute);
              }}
            />
          </section>
        </div>
      </div>
      {editor?.kind === "event" && (
        <EventEditorModal
          event={editor.event}
          prefilledDate={editor.event ? null : day}
          prefilledTime={editor.time}
          onClose={() => setEditor(null)}
        />
      )}
      {editor?.kind === "task" && (
        <TaskDetailModal
          task={editor.task}
          defaultStatus="todo"
          onClose={() => {
            setEditor(null);
            void useHomeStore.getState().refreshTasks();
          }}
        />
      )}
    </div>
  );
}

function BriefingCard() {
  const briefing = usePlannerStore((s) => s.briefing);
  const { brief, closeBriefing } = usePlannerStore.getState();
  if (!briefing) return null;
  const title = briefing.kind === "day" ? "Daily briefing" : "Weekly review";
  return (
    <Card className="planner-briefing" role="region" aria-label={title}>
      <header>
        <Sparkles size={16} aria-hidden="true" />
        <h2>{title}</h2>
        {briefing.status !== "loading" && (
          <Button size="sm" variant="ghost" iconLeft={<RefreshCw size={14} />} onClick={() => void brief(briefing.kind)}>
            {briefing.status === "error" ? "Try again" : "Write again"}
          </Button>
        )}
        <IconButton size="sm" label={`Close ${title.toLowerCase()}`} icon={<X size={14} />} onClick={closeBriefing} />
      </header>
      {briefing.status === "loading" ? (
        <Spinner size={16} label="Reading your tasks and events" />
      ) : briefing.status === "error" ? (
        <p className="ui-notice ui-notice-danger" role="alert">
          {briefing.text}
        </p>
      ) : (
        <MarkdownRenderer content={briefing.text} allowMedia={false} />
      )}
    </Card>
  );
}
