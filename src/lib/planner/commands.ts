/** Command palette contributions of the Planner. */
import { CalendarClock, ListPlus, Sparkles, TrendingUp } from "lucide-react";
import type { CommandContribution } from "../commands/registry";
import { usePlannerStore } from "../plannerStore";

const GROUP = "Planner";

export const plannerCommands: CommandContribution[] = [
  {
    id: "planner.today",
    title: "Plan today",
    group: GROUP,
    icon: CalendarClock,
    shortcut: "mod+alt+j",
    keywords: ["planner", "day", "tasks", "schedule", "agenda", "time blocking"],
    run: (ctx) => {
      usePlannerStore.getState().setDay(null);
      ctx.setView("planner");
    },
  },
  {
    id: "planner.add",
    title: "Add task to the planner",
    group: GROUP,
    icon: ListPlus,
    keywords: ["new", "todo", "due"],
    run: (ctx) => {
      ctx.setView("planner");
      usePlannerStore.getState().requestAddFocus();
    },
  },
  {
    id: "planner.briefing",
    title: "Daily briefing",
    group: GROUP,
    icon: Sparkles,
    keywords: ["ai", "morning", "focus", "plan"],
    run: async (ctx) => {
      ctx.setView("planner");
      await usePlannerStore.getState().refresh();
      await usePlannerStore.getState().brief("day");
    },
  },
  {
    id: "planner.review",
    title: "Weekly review",
    group: GROUP,
    icon: TrendingUp,
    keywords: ["ai", "week", "done", "summary"],
    run: async (ctx) => {
      ctx.setView("planner");
      await usePlannerStore.getState().refresh();
      await usePlannerStore.getState().brief("week");
    },
  },
];
