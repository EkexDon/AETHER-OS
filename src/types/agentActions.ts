/** The tools of the agent. */

import type { ClippedPage } from "./notes";

type Priority = "none" | "low" | "medium" | "high" | "urgent";

/**
 * A tool call of the agent. Names, fields and risk of every tool come from
 * `src-tauri/src/engine/intel/tools.json`; `lib/intel/tools.ts` checks what a
 * model sent against it, so the fields below can be relied on.
 */
export type AgentAction =
  // Looking things up: the result goes back to the model.
  | { action: "search_notes"; query: string; changed?: "today" | "week" | "month"; limit?: number }
  | { action: "read_note"; path: string; from_line?: number }
  | { action: "list_tasks"; scope?: "overdue" | "today" | "week" | "all" | "done"; query?: string }
  | { action: "list_calendar_events"; from?: string; to?: string; query?: string }
  | { action: "find_free_time"; minutes: number; from?: string; to?: string }
  | { action: "search_chats"; query: string }
  | { action: "read_page"; url?: string }
  | { action: "read_clipboard"; query?: string }
  | { action: "project_info"; project?: string }
  | { action: "search_code"; project: string; query: string }
  | { action: "read_file"; path: string; from_line?: number }
  | { action: "git_diff"; project: string; file?: string }
  | { action: "find_files"; query?: string; folder?: string; days?: number }
  | { action: "read_document"; path: string; from_line?: number }
  | { action: "computer_status" }
  | { action: "my_progress"; days?: number }
  // Notes
  | { action: "create_note"; title: string; content: string }
  | { action: "append_note"; path: string; content: string }
  | { action: "append_daily"; content: string }
  | { action: "edit_note"; path: string; find: string; replace: string }
  | { action: "rewrite_note"; path: string; content: string }
  | { action: "move_note"; from: string; to: string }
  | { action: "delete_note"; path: string }
  | { action: "new_from_template"; template?: string; title?: string }
  | { action: "make_flashcards"; path: string; cards: { front: string; back: string }[] }
  // Tasks, calendar, focus
  | { action: "create_task"; title: string; project_id?: string; description?: string; priority?: Priority; due_date?: string }
  | {
      action: "update_task";
      task_id: string;
      title?: string;
      status?: "backlog" | "todo" | "in_progress" | "done";
      priority?: Priority;
      due_date?: string;
    }
  | { action: "set_note_task"; path: string; line: number; done?: boolean; due_date?: string; priority?: Exclude<Priority, "urgent"> }
  | {
      action: "create_calendar_event";
      title: string;
      start: string;
      end?: string;
      all_day?: boolean;
      description?: string;
      location?: string;
      repeat?: "daily" | "weekdays" | "weekly" | "biweekly" | "monthly" | "yearly";
      repeat_until?: string;
    }
  | {
      action: "update_calendar_event";
      id: string;
      title?: string;
      start?: string;
      end?: string;
      all_day?: boolean;
      description?: string;
      location?: string;
    }
  | { action: "delete_calendar_event"; id: string }
  | { action: "focus"; do: "start" | "stop"; minutes?: number; task?: string }
  // The app, the web, the computer
  | { action: "show"; note?: string; place?: string }
  | { action: "open_url"; url: string }
  | { action: "clip_url"; url: string }
  | { action: "open_app"; name: string }
  | { action: "computer_set"; volume?: number; awake?: boolean }
  | { action: "move_files"; paths: string[]; into: string }
  // Projects
  | { action: "edit_file"; path: string; find: string; replace: string }
  | { action: "run_command"; command: string; cwd?: string }
  | { action: "git_commit"; project_path: string; message: string }
  | { action: "git_pull"; project: string }
  | { action: "git_push"; project: string }
  // What it knows and does by itself
  | { action: "add_memory_fact"; fact: string; category?: string; until?: string }
  | { action: "update_memory"; id: string; text?: string }
  | { action: "add_instruction"; text: string }
  | { action: "set_routine"; id?: string; name: string; ask: string; time: string; days?: number[]; note?: string }
  | { action: "remove_routine"; id: string };

/** The `action` discriminator of every agent action. */
export type AgentActionKind = AgentAction["action"];

/** Result of the `cmd_agent_*` commands. */
export type AgentActionResult =
  /** The address is open in the browser. */
  | { kind: "opened"; url: string }
  /** The page as HTML; the interface turns it into Markdown. */
  | { kind: "clipped_page"; path: ClippedPage };
