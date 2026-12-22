import { GitCommitHorizontal, ListTodo, Sunset } from "lucide-react";
import type { Project } from "../../types";
import { gitStatusLabel } from "../../lib/home/recent";
import type { PlannerTask } from "../../lib/planner/plan";
import { Button } from "../../ui";

/** In the evening: what is still open, and one click to leave it tidy. */
export function WrapUp({
  tasks,
  projects,
  onPostpone,
  onReview,
}: {
  /** Tasks due today or earlier. */
  tasks: PlannerTask[];
  /** Projects with uncommitted changes. */
  projects: Project[];
  onPostpone: () => void;
  onReview: (project: Project) => void;
}) {
  const [project] = projects;
  if (tasks.length === 0 && !project) return null;
  return (
    <section className="today-section wrap-up" aria-label="Wrap up your day">
      <header>
        <h2>
          <Sunset size={18} aria-hidden="true" /> Wrap up your day
        </h2>
      </header>
      <ul>
        {tasks.length > 0 && (
          <li>
            <ListTodo size={16} aria-hidden="true" />
            <span>
              {tasks.length} task{tasks.length === 1 ? " is" : "s are"} still open
            </span>
            <Button size="sm" onClick={onPostpone}>
              Move to tomorrow
            </Button>
          </li>
        )}
        {project && (
          <li>
            <GitCommitHorizontal size={16} aria-hidden="true" />
            <span>
              {project.name}: {gitStatusLabel(project.git_status)}, not committed
              {projects.length > 1 && ` (and ${projects.length - 1} more project${projects.length === 2 ? "" : "s"})`}
            </span>
            <Button size="sm" onClick={() => onReview(project)}>
              Review and commit
            </Button>
          </li>
        )}
      </ul>
    </section>
  );
}
