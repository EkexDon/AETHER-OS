import { useMemo, type CSSProperties } from "react";
import { CheckCheck, Clock, FileText } from "lucide-react";
import type { CalendarEvent } from "../../types";
import { dueLabel } from "../../lib/home/dueTasks";
import { dueText, plannedAt, planSections, type PlannerTask } from "../../lib/planner/plan";
import { usePlannerStore } from "../../lib/plannerStore";
import { priorityLabel } from "../vaulttasks/TaskMeta";
import { Badge, Button, Checkbox, EmptyState, IconButton, Tooltip, cx } from "../../ui";
import { FocusButton } from "./FocusButton";
import { MoveMenu } from "./MoveMenu";
import { QuickAdd } from "./QuickAdd";
import { startTaskDrag } from "./dnd";

interface TaskListProps {
  tasks: PlannerTask[];
  /** Events of the day the timeline shows. */
  events: CalendarEvent[];
  today: string;
  day: string;
  onOpen: (task: PlannerTask) => void;
}

/** Quick add and all open tasks, grouped by when they are due. */
export function TaskList({ tasks, events, today, day, onOpen }: TaskListProps) {
  const sections = useMemo(() => planSections(tasks, today), [tasks, today]);
  const { rollOverdue } = usePlannerStore.getState();
  return (
    <div className="planner-tasks">
      <QuickAdd />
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
        <FocusButton title={task.title} />
      </span>
      <span className="planner-task-actions">
        <MoveMenu task={task} today={today} disabled={busy} onMove={(due) => void reschedule(task, due)} />
      </span>
    </li>
  );
}
