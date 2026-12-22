import { useState, type CSSProperties } from "react";
import { ArrowRight, FileText, Sparkles } from "lucide-react";
import { dueLabel } from "../../lib/home/dueTasks";
import type { PlannerTask } from "../../lib/planner/plan";
import { usePlannerStore } from "../../lib/plannerStore";
import { Badge, Button, Checkbox, cx } from "../../ui";
import { FocusButton } from "../planner/FocusButton";
import { MoveMenu } from "../planner/MoveMenu";
import { QuickAdd } from "../planner/QuickAdd";
import { priorityLabel } from "../vaulttasks/TaskMeta";

/** Rows shown before "more in the planner". */
const MAX_ROWS = 7;
/** How long a ticked task stays to be seen as done. */
export const DONE_MS = 520;

/** What is due today or earlier, from the boards and the notes alike. */
export function TodoList({
  tasks,
  today,
  loaded,
  error,
  onOpen,
  onOpenPlanner,
}: {
  tasks: PlannerTask[];
  today: string;
  loaded: boolean;
  error: string | null;
  onOpen: (task: PlannerTask) => void;
  onOpenPlanner: () => void;
}) {
  // Whether something was finished here: an empty list is an achievement then.
  const [finished, setFinished] = useState(false);
  return (
    <section className="today-section today-todos" aria-label="To do">
      <header>
        <h2>To do</h2>
        <Button size="sm" variant="ghost" iconRight={<ArrowRight size={14} />} onClick={onOpenPlanner}>
          Plan my day
        </Button>
      </header>
      {error && (
        <p className="ui-notice ui-notice-danger" role="alert">
          {error}
        </p>
      )}
      {loaded && !error && tasks.length === 0 && (
        <p className={cx("today-clear", finished && "is-earned")}>
          <Sparkles size={18} aria-hidden="true" />
          {finished ? "All done for today. Well done!" : "Nothing due today."}
        </p>
      )}
      <ul>
        {tasks.slice(0, MAX_ROWS).map((task) => (
          <TodoRow key={task.key} task={task} today={today} onOpen={onOpen} onDone={() => setFinished(true)} />
        ))}
      </ul>
      {tasks.length > MAX_ROWS && (
        <button type="button" className="today-more" onClick={onOpenPlanner}>
          {tasks.length - MAX_ROWS} more in the planner
        </button>
      )}
      <QuickAdd placeholder="Add a task… “Fix the login tomorrow !high”" />
    </section>
  );
}

function TodoRow({ task, today, onOpen, onDone }: { task: PlannerTask; today: string; onOpen: (task: PlannerTask) => void; onDone: () => void }) {
  const [done, setDone] = useState(false);
  const { complete, reschedule } = usePlannerStore.getState();
  const late = task.due !== null && task.due < today;

  const tick = () => {
    setDone(true);
    window.setTimeout(() => {
      onDone();
      // Still here afterwards means it could not be saved.
      void complete(task).finally(() => setDone(false));
    }, DONE_MS);
  };

  return (
    <li className={cx("today-todo", done && "is-done")}>
      <Checkbox checked={done} disabled={done} aria-label={`Complete ${task.title}`} onChange={(checked) => checked && tick()} />
      <button type="button" className="today-todo-text" onClick={() => onOpen(task)}>
        <span className="today-todo-title">{task.title}</span>
        <span className="today-todo-source">
          {task.board ? (
            <span className="today-dot" style={task.color ? ({ "--dot-color": task.color } as CSSProperties) : undefined} aria-hidden="true" />
          ) : (
            <FileText size={12} aria-hidden="true" />
          )}
          {task.source}
        </span>
      </button>
      {(task.priority === "urgent" || task.priority === "high") && (
        <Badge variant={task.priority === "urgent" ? "danger" : "warning"}>{priorityLabel(task.priority)}</Badge>
      )}
      {late && task.due && <Badge variant="danger">{dueLabel(task.due, today).label}</Badge>}
      <span className="today-todo-move">
        <FocusButton title={task.title} />
        <MoveMenu task={task} today={today} disabled={done} onMove={(due) => void reschedule(task, due)} />
      </span>
    </li>
  );
}
