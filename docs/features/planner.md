# Planner: tasks and calendar side by side

One view for the day (Life → **Planner**, `mod+alt+j`): on the left every open task from the project boards *and* from the checkboxes in your notes, on the right the day in the calendar. It stores nothing of its own: a change goes to the board, the Markdown line or the calendar it came from.

## Tasks

- Grouped as Overdue, Today, Tomorrow, Next 7 days, Later, No date; urgent ones first.
- **Quick add** reads a date at the end of the line and a priority anywhere: `Call Anna friday !high`, `Bericht abgeben am Freitag !hoch`, `Geschenke 24.12.`, `Review in 3 days`, `Plan trip next week`, `2027-01-15`. The menu beside it picks the target: a project or today's daily note. The choice is remembered. Without a project, the first task creates *Inbox*.
- Tick to complete; the calendar icon moves the date; **Move all to today** clears the overdue list. Each has **Undo** in its toast.
- Clicking a task opens the board card, or the note at that line.

## Planning time

- Drag a task onto a time to block one hour, or onto a day in the strip to move its date. The clock icon does the same by keyboard: it takes the next free hour between 08:00 and 20:00, around existing events and never in the past.
- The block is a normal calendar event with the task's title. A task whose title has a block that day shows its time.
- Click an hour to create an event there; click an event to edit it. Repeating events are included.

## Briefing and weekly review

**Briefing** sends today's events, due tasks and the next three days to the model selected in the agent panel and shows what to do first and when. **Weekly review** does the same with what you finished, edited and missed in the last seven days and what comes next. Only titles, dates, projects and locations are sent, not the contents of notes. With Ollama nothing leaves the machine. Both are also commands (`mod+k` → *Daily briefing*, *Weekly review*).

## Code

`src/lib/planner/` (`plan.ts` grouping, free time and quick-add parsing; `briefing.ts` prompts), `src/lib/plannerStore.ts` (actions with undo), `src/lib/calendar/dayLayout.ts` (day column geometry, shared with the Calendar), `src/components/planner/`. No new IPC commands; the AI texts use `cmd_intel_complete`.

Limits: blocks are always one hour until edited; a block is matched to its task by title, so renaming one of them unlinks them.
