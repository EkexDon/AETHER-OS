import type { AgentAction, AgentActionKind } from "../types";

/** Fields an action cannot do without; everything else is optional. */
const REQUIRED: Readonly<Record<AgentActionKind, readonly string[]>> = {
  create_note: ["title", "content"],
  append_note: ["path", "content"],
  append_daily: ["content"],
  open_url: ["url"],
  clip_url: ["url"],
  add_memory_fact: ["fact"],
  save_aether_note: ["title", "content"],
  create_calendar_event: ["title", "start"],
  update_calendar_event: ["id"],
  delete_calendar_event: ["id"],
  list_calendar_events: [],
  import_calendar_ics: ["path"],
  search_notes: ["query"],
  read_note: ["path"],
  list_tasks: [],
  run_command: ["command"],
  delete_note: ["path"],
  move_note: ["from", "to"],
  git_commit: ["project_path", "message"],
  create_task: ["title"],
  update_task: ["task_id"],
  toggle_vault_task: ["note_path", "line"],
};

const isKind = (kind: unknown): kind is AgentActionKind =>
  typeof kind === "string" && Object.prototype.hasOwnProperty.call(REQUIRED, kind);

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
    if (isAction || isKind(first?.action)) {
      blocks.push({ start: m.index, end, value, error: parsed ? null : "An action block is not valid JSON." });
    }
    opening.lastIndex = end;
  }
  return blocks;
}

function checkAction(value: unknown): string | null {
  const action = value as Record<string, unknown> | null;
  if (!action || typeof action !== "object" || typeof action.action !== "string") {
    return 'An action block has no "action" name.';
  }
  if (!isKind(action.action)) return `There is no action "${action.action.slice(0, 40)}".`;
  for (const field of REQUIRED[action.action]) {
    const given = action[field];
    const ok = field === "line" ? Number.isInteger(given) : typeof given === "string";
    if (!ok) return `${action.action}: "${field}" is missing.`;
  }
  return null;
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
      const problem = checkAction(value);
      if (problem) parsed.problems.push(problem);
      else parsed.actions.push(value as AgentAction);
    }
  }
  return parsed;
}

/** The usable actions of a reply; broken blocks are skipped. */
export function parseAgentActions(output: string): AgentAction[] {
  return parseActionBlocks(output).actions;
}

/**
 * Human-readable one-line description for the approval UI / chips.
 * The full set of action variants is mirrored on the Rust side in
 * `src-tauri/src/engine/agent_actions.rs`; keep them in lockstep. The
 * approval level of each variant lives in `src/lib/intel/risk.ts`.
 */
export function describeAction(action: AgentAction): string {
  switch (action.action) {
    case "create_note":
      return `Create note "${action.title}"`;
    case "append_note":
      return `Append to ${action.path.split("/").pop() ?? action.path}`;
    case "append_daily":
      return `Add to daily note: ${action.content.slice(0, 60)}`;
    case "open_url":
      return `Open ${action.url}`;
    case "clip_url":
      return `Clip ${action.url} into vault`;
    case "add_memory_fact":
      return `Remember fact: ${action.fact.slice(0, 60)}`;
    case "save_aether_note":
      return `Save answer as AETHER Note`;
    case "create_calendar_event":
      return `Create event "${action.title}" on ${action.start}`;
    case "update_calendar_event":
      return `Update event ${action.id}`;
    case "delete_calendar_event":
      return `Delete event ${action.id}`;
    case "list_calendar_events":
      return action.from ? `Look at the calendar from ${action.from}${action.to ? ` to ${action.to}` : ""}` : "Look at the calendar";
    case "search_notes":
      return `Search notes for "${clip(action.query, 60)}"`;
    case "read_note":
      return `Read ${baseName(action.path)}`;
    case "list_tasks":
      return action.scope && action.scope !== "all" ? `Look at tasks (${action.scope})` : "Look at open tasks";
    case "update_task": {
      const changes = [
        action.title && `title "${clip(action.title, 40)}"`,
        action.status && `status ${action.status}`,
        action.priority && `priority ${action.priority}`,
        action.due_date && `due ${action.due_date}`,
      ].filter(Boolean);
      return `Change task ${action.task_id}${changes.length ? `: ${changes.join(", ")}` : ""}`;
    }
    case "import_calendar_ics":
      return `Import ICS from ${action.path}`;
    case "run_command":
      return action.cwd ? `Run \`${clip(action.command, 80)}\` in ${action.cwd}` : `Run \`${clip(action.command, 80)}\` in the notes folder`;
    case "delete_note":
      return `Move ${baseName(action.path)} to the trash`;
    case "move_note":
      return `Move ${baseName(action.from)} → ${action.to}`;
    case "git_commit":
      return `Commit in ${baseName(action.project_path)}: ${clip(action.message.split("\n")[0] ?? "", 60)}`;
    case "create_task":
      return `Create task "${clip(action.title, 60)}"${action.project_id ? ` in ${action.project_id}` : ""}`;
    case "toggle_vault_task":
      return `Toggle task on line ${action.line} of ${baseName(action.note_path)}`;
  }
}

/**
 * Human-readable chip label (short, no truncation, for the inline message UI).
 */
export function actionLabel(action: AgentAction): string {
  switch (action.action) {
    case "create_note":
      return `Created "${action.title}"`;
    case "append_note":
      return `Updated ${action.path.split("/").pop() ?? action.path}`;
    case "append_daily":
      return "Added to daily note";
    case "open_url":
      return `Opened ${shortenUrl(action.url)}`;
    case "clip_url":
      return `Clipped ${shortenUrl(action.url)}`;
    case "add_memory_fact":
      return "Remembered fact";
    case "save_aether_note":
      return "Saved to AETHER Notes";
    case "create_calendar_event":
      return `Created event "${action.title}"`;
    case "update_calendar_event":
      return "Updated event";
    case "delete_calendar_event":
      return "Deleted event";
    case "list_calendar_events":
      return "Looked at the calendar";
    case "search_notes":
      return `Searched "${clip(action.query, 40)}"`;
    case "read_note":
      return `Read ${baseName(action.path)}`;
    case "list_tasks":
      return "Looked at tasks";
    case "update_task":
      return "Updated task";
    case "import_calendar_ics":
      return "Imported calendar";
    case "run_command":
      return `Ran ${clip(action.command, 40)}`;
    case "delete_note":
      return `Trashed ${baseName(action.path)}`;
    case "move_note":
      return `Moved ${baseName(action.from)}`;
    case "git_commit":
      return `Committed in ${baseName(action.project_path)}`;
    case "create_task":
      return `Added task "${clip(action.title, 40)}"`;
    case "toggle_vault_task":
      return `Toggled task in ${baseName(action.note_path)}`;
  }
}

function clip(text: string, max: number): string {
  const chars = Array.from(text.trim());
  return chars.length <= max ? chars.join("") : `${chars.slice(0, max - 1).join("")}…`;
}

function baseName(path: string): string {
  const trimmed = path.trim().replace(/[\\/]+$/, "");
  return trimmed.split(/[\\/]/).pop() || trimmed;
}

function shortenUrl(url: string): string {
  try {
    const u = new URL(url);
    return u.hostname + (u.pathname === "/" ? "" : u.pathname).slice(0, 24);
  } catch {
    return url.slice(0, 40);
  }
}

/**
 * Remove action blocks from AI output: people see a normal chat message and
 * the "Tools used" list instead of JSON.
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

/**
 * Returns true if the AI output contained at least one parseable action.
 */
export function hasActions(output: string): boolean {
  return /```action\s*\n[\s\S]*?"action":\s*"[a-z_]+"/.test(output);
}
