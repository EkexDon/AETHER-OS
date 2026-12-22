import { shiftDateKey } from "./focusStats";

/** Badge text and tone for a due date relative to `today`. */
export function dueLabel(due: string, today: string): { label: string; tone: "danger" | "warning" | "neutral" } {
  if (due === today) return { label: "Today", tone: "warning" };
  if (due > today) return { label: due === shiftDateKey(today, 1) ? "Tomorrow" : due, tone: "neutral" };
  if (due === shiftDateKey(today, -1)) return { label: "Yesterday", tone: "danger" };
  const [y1, m1, d1] = due.split("-").map(Number);
  const [y2, m2, d2] = today.split("-").map(Number);
  const days = Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / 86_400_000);
  return { label: `${days}d overdue`, tone: "danger" };
}
