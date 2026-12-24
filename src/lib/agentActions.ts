import type { AgentAction } from "../types";
import { checkCall, isToolName } from "./intel/tools";

/** What a reply asked for, including the blocks that could not be used. */
export interface ParsedActions {
  actions: AgentAction[];
  /** One readable line per unusable block, meant for the model. */
  problems: string[];
}

interface ActionBlock {
  start: number;
  end: number;
  value: unknown;
  error: string | null;
}

function tryJson(text: string): { value: unknown } | null {
  try {
    return { value: JSON.parse(text.trim()) as unknown };
  } catch {
    return null;
  }
}

/** Some models nest the fields: `{"action":"read_note","arguments":{…}}`. */
function flatten(value: unknown): unknown {
  if (!value || typeof value !== "object" || Array.isArray(value)) return value;
  const { arguments: args, parameters, ...rest } = value as Record<string, unknown>;
  const nested = args ?? parameters;
  return nested && typeof nested === "object" && !Array.isArray(nested) ? { ...nested, ...rest } : value;
}

/**
 * Every ```action block (and ```json blocks holding a known action, which
 * small models like to write). A note's content may itself contain fences,
 * so a block ends at the first fence that leaves valid JSON.
 */
function findBlocks(output: string): ActionBlock[] {
  const blocks: ActionBlock[] = [];
  const opening = /```[ \t]*(action|json)[ \t]*\r?\n/gi;
  let m: RegExpExecArray | null;
  while ((m = opening.exec(output)) !== null) {
    const from = opening.lastIndex;
    const isAction = m[1].toLowerCase() === "action";
    const fences: number[] = [];
    for (let i = output.indexOf("```", from); i >= 0; i = output.indexOf("```", i + 3)) fences.push(i);
    let end = -1;
    let parsed: { value: unknown } | null = null;
    for (const fence of fences) {
      parsed = tryJson(output.slice(from, fence));
      if (parsed) {
        end = fence + 3;
        break;
      }
    }
    if (!parsed) {
      // No closing fence (the model stopped early) or broken JSON.
      parsed = fences.length === 0 ? tryJson(output.slice(from)) : null;
      end = fences.length === 0 ? output.length : (fences.find((f) => output[f - 1] === "\n") ?? fences[0]) + 3;
    }
    const value = Array.isArray(parsed?.value) ? parsed.value.map(flatten) : flatten(parsed?.value);
    const first = (Array.isArray(value) ? value[0] : value) as { action?: unknown } | null | undefined;
    if (isAction || isToolName(String(first?.action ?? ""))) {
      blocks.push({ start: m.index, end, value, error: parsed ? null : "An action block is not valid JSON." });
    }
    opening.lastIndex = end;
  }
  return blocks;
}

/**
 * Parse agent actions from AI output. Actions are embedded as fenced code
 * blocks with language "action" containing JSON:
 *
 *   ```action
 *   {"action":"create_note","title":"Ideas","content":"# Hello"}
 *   ```
 *
 * Why a fenced block: it survives Markdown rendering unmodified (no HTML
 * escaping), it can't collide with natural prose, and it's trivially
 * human-readable while still being machine-parseable by every provider.
 */
export function parseActionBlocks(output: string): ParsedActions {
  const parsed: ParsedActions = { actions: [], problems: [] };
  for (const block of findBlocks(output)) {
    if (block.error) {
      parsed.problems.push(block.error);
      continue;
    }
    for (const value of Array.isArray(block.value) ? block.value : [block.value]) {
      const { action, ...input } = (value ?? {}) as Record<string, unknown>;
      const checked = checkCall(action, input);
      if ("problem" in checked) parsed.problems.push(checked.problem);
      else parsed.actions.push(checked.action);
    }
  }
  return parsed;
}

/** The usable actions of a reply; broken blocks are skipped. */
export function parseAgentActions(output: string): AgentAction[] {
  return parseActionBlocks(output).actions;
}

const PLACES_SHOWN = 4;

/** What a tool does, as an order: the title of an approval and the activity log. */
export function describeAction(action: AgentAction): string {
  switch (action.action) {
    case "search_notes":
      return action.query ? `Search the notes for “${clip(action.query, 60)}”` : "Look at the notes changed lately";
    case "read_note":
      return `Read “${baseName(action.path)}”`;
    case "list_tasks":
      return "Look at the tasks";
    case "list_calendar_events":
      return "Look at the calendar";
    case "find_free_time":
      return "Look for free time";
    case "search_chats":
      return `Search earlier conversations for “${clip(action.query, 60)}”`;
    case "read_page":
      return action.url ? `Read ${clip(action.url, 80)}` : "Read the open web page";
    case "read_clipboard":
      return "Read what you copied";
    case "project_info":
      return action.project ? `Look at ${baseName(action.project)}` : "Look at your projects";
    case "search_code":
      return `Search ${baseName(action.project)} for “${clip(action.query, 60)}”`;
    case "read_file":
    case "read_document":
      return `Read ${baseName(action.path)}`;
    case "git_diff":
      return `Look at the changes in ${baseName(action.project)}`;
    case "find_files":
      return action.query ? `Look for files called “${clip(action.query, 60)}”` : `Look into ${baseName(action.folder ?? "")}`;
    case "computer_status":
      return "Look at the computer";
    case "my_progress":
      return "Look at your progress";
    case "create_note":
      return `Create the note “${clip(action.title, 60)}”`;
    case "append_note":
      return `Add to “${baseName(action.path)}”`;
    case "append_daily":
      return "Add to today’s note";
    case "edit_note":
      return `Change “${baseName(action.path)}”`;
    case "rewrite_note":
      return `Rewrite “${baseName(action.path)}”`;
    case "move_note":
      return `Move “${baseName(action.from)}” to ${action.to}`;
    case "delete_note":
      return `Move “${baseName(action.path)}” to the trash`;
    case "new_from_template":
      return action.template ? `Create a note from ${action.template}` : "Look at the templates";
    case "make_flashcards":
      return `Add ${action.cards.length} flashcards to “${baseName(action.path)}”`;
    case "create_task":
      return `Add the task “${clip(action.title, 60)}”`;
    case "update_task":
      return "Change a task";
    case "set_note_task":
      return `Change a to-do in “${baseName(action.path)}”`;
    case "create_calendar_event":
      return `Add “${clip(action.title, 60)}” to the calendar`;
    case "update_calendar_event":
      return "Change an event";
    case "delete_calendar_event":
      return "Delete an event";
    case "focus":
      return action.do === "start" ? "Start the focus timer" : "Stop the focus timer";
    case "show":
      return `Open ${action.note ? `“${baseName(action.note)}”` : (action.place ?? "Today")}`;
    case "open_url":
      return `Open ${clip(action.url, 100)}`;
    case "clip_url":
      return `Save ${clip(action.url, 100)} as a note`;
    case "open_app":
      return `Start ${action.name}`;
    case "computer_set":
      return action.volume !== undefined ? `Set the volume to ${action.volume} %` : action.awake ? "Keep the computer awake" : "Let the computer sleep";
    case "move_files": {
      const names = action.paths.slice(0, PLACES_SHOWN).map(baseName).join(", ");
      return `Move ${action.paths.length === 1 ? names : `${action.paths.length} files`} to ${baseName(action.into)}`;
    }
    case "edit_file":
      return `${action.find ? "Change" : "Create"} ${baseName(action.path)}`;
    case "run_command":
      return `Run ${clip(action.command, 80)}`;
    case "git_commit":
      return `Commit in ${baseName(action.project_path)}`;
    case "git_pull":
      return `Get the newest commits of ${baseName(action.project)}`;
    case "git_push":
      return `Upload the commits of ${baseName(action.project)}`;
    case "add_memory_fact":
      return `Remember: ${clip(action.fact, 100)}`;
    case "update_memory":
      return action.text ? `Remember instead: ${clip(action.text, 100)}` : "Forget something";
    case "add_instruction":
      return `From now on: ${clip(action.text, 100)}`;
    case "set_routine":
      return `${action.id ? "Change" : "Set up"} the routine “${action.name}”`;
    case "remove_routine":
      return "Remove a routine";
  }
}

const DOING: Readonly<Record<string, string>> = {
  Add: "Adding",
  Change: "Changing",
  Commit: "Committing",
  Create: "Creating",
  Delete: "Deleting",
  Forget: "Forgetting",
  From: "From",
  Get: "Getting",
  Keep: "Keeping",
  Let: "Letting",
  Look: "Looking",
  Move: "Moving",
  Open: "Opening",
  Read: "Reading",
  Remember: "Remembering",
  "Remember:": "Remembering:",
  Remove: "Removing",
  Rewrite: "Rewriting",
  Run: "Running",
  Save: "Saving",
  Search: "Searching",
  Set: "Setting",
  Start: "Starting",
  Stop: "Stopping",
  Upload: "Uploading",
};

/** What a tool is doing right now: "Reading “Plan”…" */
export function doingAction(action: AgentAction): string {
  const words = describeAction(action);
  const verb = words.split(" ", 1)[0];
  return `${DOING[verb] ?? verb}${words.slice(verb.length)}…`;
}

function clip(text: string, max: number): string {
  const chars = Array.from(text.trim());
  return chars.length <= max ? chars.join("") : `${chars.slice(0, max - 1).join("")}…`;
}

function baseName(path: string): string {
  const trimmed = path.trim().replace(/[\\/]+$/, "");
  return (trimmed.split(/[\\/]/).pop() || trimmed).replace(/\.md$/i, "");
}

/**
 * Remove action blocks from AI output: people see what
 * was done instead of JSON.
 */
export function stripActionBlocks(output: string): string {
  const parts: string[] = [];
  let from = 0;
  for (const block of findBlocks(output)) {
    parts.push(output.slice(from, block.start));
    from = block.end;
  }
  parts.push(output.slice(from));
  return parts.map((part) => part.trim()).filter(Boolean).join("\n\n");
}

/** {@link stripActionBlocks} for a reply that is still arriving. */
export function streamingText(output: string): string {
  return stripActionBlocks(output).replace(/(^|\n)`{1,3}[ \t]*(a(c(t(i(on?)?)?)?)?)?$/, "");
}
