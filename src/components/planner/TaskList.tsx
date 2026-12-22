import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { CheckCheck, Clock, FileText, Plus } from "lucide-react";
import type { CalendarEvent, TaskProject } from "../../types";
import { dueLabel } from "../../lib/home/dueTasks";
import { dueText, parseQuickTask, plannedAt, planSections, type PlannerTask } from "../../lib/planner/plan";
import { DAILY_TARGET, resolveTarget, usePlannerStore } from "../../lib/plannerStore";
import { priorityLabel } from "../vaulttasks/TaskMeta";
import { Badge, Button, Checkbox, EmptyState, IconButton, Input, Select, Tooltip, cx } from "../../ui";
import { MoveMenu } from "./MoveMenu";
import { startTaskDrag } from "./dnd";

interface TaskListProps {
  tasks: PlannerTask[];
  projects: TaskProject[];
  /** Events of the day the timeline shows. */
  events: CalendarEvent[];
  today: string;
  day: string;
  hasVault: boolean;
  onOpen: (task: PlannerTask) => void;
}

/** Quick add and all open tasks, grouped by when they are due. */
export function TaskList({ tasks, projects, events, today, day, hasVault, onOpen }: TaskListProps) {
  const sections = useMemo(() => planSections(tasks, today), [tasks, today]);
  const { rollOverdue } = usePlannerStore.getState();
  return (
    <div className="planner-tasks">
      <QuickAdd projects={projects} today={today} hasVault={hasVault} />
      {tasks.length === 0 ? (
        <EmptyState
          icon={CheckCheck}
          title="No open tasks"
          description="Add one above, or write “- [ ] something” in any note."
        />
      ) : (
        sections.map((section) => (
          <section key={section.id} className="planner-section" aria-label={section.label}>
            <header className="planner-section-header">
              <h2 className={cx("ui-section-label", section.id === "overdue" && "is-overdue")}>{section.label}</h2>
              <span className="planner-muted tabular">{section.tasks.length || ""}</span>
              {section.id === "overdue" && (
                <Button variant="ghost" size="sm" onClick={() => void rollOverdue()}>
                  Move all to today
                </Button>
              )}
            </header>
            {section.tasks.length === 0 ? (
              <p className="planner-none">Nothing due today.</p>
            ) : (
              <ul>
                {section.tasks.map((task) => (
                  <TaskRow
                    key={task.key}
                    task={task}
                    today={today}
                    day={day}
                    planned={plannedAt(task, events, day)}
                    showDue={section.id === "overdue" || section.id === "week" || section.id === "later"}
                    onOpen={onOpen}
                  />
                ))}
              </ul>
            )}
          </section>
        ))
      )}
    </div>
  );
}

function TaskRow({
  task,
  today,
  day,
  planned,
  showDue,
  onOpen,
}: {
  task: PlannerTask;
  today: string;
  day: string;
  planned: string | null;
  showDue: boolean;
  onOpen: (task: PlannerTask) => void;
}) {
  const busy = usePlannerStore((s) => s.busy[task.key] === true);
  const { complete, reschedule, schedule } = usePlannerStore.getState();
  return (
    <li
      className={cx("planner-task", busy && "is-busy")}
      draggable={!busy}
      onDragStart={(e) => startTaskDrag(e, task.key, task.title)}
    >
      <Checkbox
        checked={false}
        disabled={busy}
        aria-label={`Complete ${task.title}`}
        onChange={() => void complete(task)}
      />
      <button type="button" className="planner-task-main" onClick={() => onOpen(task)}>
        <span className="planner-task-title">{task.title}</span>
        <span className="planner-task-source">
          {task.note ? (
            <FileText size={14} aria-label="From a note" />
          ) : (
            <span
              className="home-color-dot"
              style={task.color ? ({ "--dot-color": task.color } as CSSProperties) : undefined}
              aria-hidden="true"
            />
          )}
          {task.source}
        </span>
      </button>
      {(task.priority === "high" || task.priority === "urgent") && (
        <Badge variant={task.priority === "urgent" ? "danger" : "warning"}>{priorityLabel(task.priority)}</Badge>
      )}
      {showDue && task.due && (
        <Badge variant={task.due < today ? "danger" : "neutral"} title={dueText(task.due, today)}>
          {task.due < today ? dueLabel(task.due, today).label : dueText(task.due, today)}
        </Badge>
      )}
      {planned ? (
        <Badge variant="accent">{planned}</Badge>
      ) : (
        <span className="planner-task-actions">
          <Tooltip content={day === today ? "Block the next free hour" : "Block a free hour on that day"}>
            <IconButton
              size="sm"
              label={`Plan ${task.title}`}
              icon={<Clock size={14} />}
              disabled={busy}
              onClick={() => void schedule(task, day)}
            />
          </Tooltip>
        </span>
      )}
      <span className="planner-task-actions">
        <MoveMenu task={task} today={today} disabled={busy} onMove={(due) => void reschedule(task, due)} />
      </span>
    </li>
  );
}

function QuickAdd({ projects, today, hasVault }: { projects: TaskProject[]; today: string; hasVault: boolean }) {
  const [text, setText] = useState("");
  const [saving, setSaving] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const target = usePlannerStore((s) => s.target);
  const focusToken = usePlannerStore((s) => s.addFocusToken);
  const { add, setTarget } = usePlannerStore.getState();
  const parsed = useMemo(() => parseQuickTask(text, today), [text, today]);
  const options = [
    ...projects.map((p) => ({ value: p.id, label: p.name })),
    ...(hasVault ? [{ value: DAILY_TARGET, label: "Today’s note" }] : []),
  ];

  useEffect(() => {
    if (focusToken > 0) input.current?.focus();
  }, [focusToken]);

  const submit = async () => {
    if (!text.trim() || saving) return;
    setSaving(true);
    const saved = await add(text);
    setSaving(false);
    if (saved) setText("");
    // Disabled while saving, so it lost the focus.
    window.setTimeout(() => input.current?.focus(), 0);
  };

  const hints = [
    parsed.due && dueText(parsed.due, today),
    parsed.priority !== "none" && `${priorityLabel(parsed.priority)} priority`,
  ].filter(Boolean);
  return (
    <form
      className="planner-add"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <Input
        ref={input}
        iconLeft={<Plus size={14} />}
        aria-label="Add a task"
        placeholder="Add a task… “Call Anna friday !high”"
        value={text}
        disabled={saving}
        onChange={(e) => setText(e.target.value)}
      />
      {options.length > 1 && (
        <Select
          aria-label="Where the task goes"
          value={resolveTarget(target, projects)}
          options={options}
          onChange={(e) => setTarget(e.target.value)}
        />
      )}
      {hints.length > 0 && (
        <p className="planner-hint" role="status">
          {hints.join(" · ")}
        </p>
      )}
    </form>
  );
}
