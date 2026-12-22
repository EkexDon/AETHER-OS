import { useState } from "react";
import { addDaysIso, formatLongDate } from "../../lib/vaulttasks/dates";
import type { PlannerTask } from "../../lib/planner/plan";
import { cx } from "../../ui";
import { draggedTask, isTaskDrag } from "./dnd";

interface DayStripProps {
  today: string;
  day: string;
  tasks: PlannerTask[];
  onSelect: (day: string) => void;
  onDropTask: (key: string, day: string) => void;
}

const weekday = (iso: string) => new Intl.DateTimeFormat("en-US", { weekday: "short" }).format(new Date(`${iso}T12:00:00`));

/** The coming seven days; select one, or drop a task on it to move its date. */
export function DayStrip({ today, day, tasks, onSelect, onDropTask }: DayStripProps) {
  const [over, setOver] = useState<string | null>(null);
  const days = Array.from({ length: 7 }, (_, i) => addDaysIso(today, i));
  return (
    <div className="planner-days" role="group" aria-label="Day">
      {days.map((d) => {
        const due = tasks.filter((t) => t.due === d).length;
        return (
          <button
            key={d}
            type="button"
            className={cx("planner-day", over === d && "is-over")}
            aria-pressed={d === day}
            aria-label={`${formatLongDate(d)}, ${due} due`}
            onClick={() => onSelect(d)}
            onDragOver={(e) => {
              if (!isTaskDrag(e)) return;
              e.preventDefault();
              e.dataTransfer.dropEffect = "move";
              setOver(d);
            }}
            onDragLeave={() => setOver(null)}
            onDrop={(e) => {
              const key = draggedTask(e);
              setOver(null);
              if (!key) return;
              e.preventDefault();
              onDropTask(key, d);
            }}
          >
            <span className="planner-day-name">{d === today ? "Today" : weekday(d)}</span>
            <span className="planner-day-number tabular">{Number(d.slice(8))}</span>
            <span className={cx("planner-day-count tabular", due === 0 && "is-empty")}>{due || "–"}</span>
          </button>
        );
      })}
    </div>
  );
}
