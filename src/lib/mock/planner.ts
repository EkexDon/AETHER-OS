/** Fake daily briefing and weekly review for the browser preview. */
import { registerMockCompletion } from "./completion";

const rows = (user: string, heading: string): string[] => {
  const block = user.split("\n\n").find((part) => part.startsWith(heading)) ?? "";
  return block
    .split("\n")
    .slice(1)
    .map((line) => line.replace(/^- /, "").replace(/ \([^()]*\)(?:, already.*)?$/, ""))
    .filter((line) => line && line !== "none");
};

const bullets = (items: string[], empty: string) => (items.length ? items.map((i) => `- ${i}`).join("\n") : `- ${empty}`);

registerMockCompletion("You are the planner of AETHER-OS", (user, system) => {
  if (system.includes("Task: review")) {
    return [
      `**Done**\n${bullets(rows(user, "Finished since").slice(0, 5), "Nothing ticked off yet")}`,
      `**Open**\n${bullets(rows(user, "Overdue").slice(0, 3), "Nothing is overdue")}`,
      `**Next week**\n${bullets(rows(user, "Due in the next").slice(0, 4), "No deadlines")}`,
      "Which open task could you drop?",
    ].join("\n\n");
  }
  const events = rows(user, "Events today").map((e) => e.replace(/^\d{4}-\d{2}-\d{2} /, ""));
  const due = rows(user, "Overdue and due today");
  return [
    `You have ${events.length} event${events.length === 1 ? "" : "s"} and ${due.length} task${due.length === 1 ? "" : "s"} today.`,
    `**Focus**\n${bullets(due.slice(0, 3), "Nothing is due")}`,
    `**Plan**\n${bullets(events.slice(0, 4), "No fixed times")}`,
  ].join("\n\n");
});
