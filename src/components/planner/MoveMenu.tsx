import { CalendarArrowUp } from "lucide-react";
import { addDaysIso } from "../../lib/vaulttasks/dates";
import { dueText, type PlannerTask } from "../../lib/planner/plan";
import { Button, IconButton, Input, Popover } from "../../ui";

interface MoveMenuProps {
  task: PlannerTask;
  today: string;
  disabled: boolean;
  onMove: (due: string | null) => void;
}

/** Days until next Monday (1–7). */
const toMonday = (today: string) => (8 - new Date(`${today}T12:00:00`).getDay()) % 7 || 7;

/** Pick a new due date for a task. */
export function MoveMenu({ task, today, disabled, onMove }: MoveMenuProps) {
  const options: [string, string][] = [
    ["Today", today],
    ["Tomorrow", addDaysIso(today, 1)],
    ["Next Monday", addDaysIso(today, toMonday(today))],
    ["In a week", addDaysIso(today, 7)],
  ];
  return (
    <Popover
      placement="bottom-end"
      width={232}
      aria-label={`Move ${task.title}`}
      trigger={
        <IconButton size="sm" label={`Change the date of ${task.title}`} icon={<CalendarArrowUp size={14} />} disabled={disabled} />
      }
    >
      {(close) => {
        const pick = (due: string | null) => {
          close();
          onMove(due);
        };
        return (
          <div className="planner-move">
            {options.map(([label, due]) => (
              <Button key={label} variant="ghost" size="sm" fullWidth disabled={task.due === due} onClick={() => pick(due)}>
                <span className="planner-move-option">
                  {label}
                  <span className="planner-muted">{dueText(due, today)}</span>
                </span>
              </Button>
            ))}
            <form
              className="planner-move-date"
              onSubmit={(e) => {
                e.preventDefault();
                const due = String(new FormData(e.currentTarget).get("due") ?? "");
                if (due) pick(due);
              }}
            >
              <Input type="date" name="due" size="sm" aria-label="Another date" defaultValue={task.due ?? ""} required />
              <Button type="submit" size="sm">
                Set
              </Button>
            </form>
            {task.due && (
              <Button variant="ghost" size="sm" fullWidth onClick={() => pick(null)}>
                Remove the date
              </Button>
            )}
          </div>
        );
      }}
    </Popover>
  );
}
