/**
 * The agent's read-only tools. Each returns a short `message` for the chat
 * and the `data` the model gets back to continue its answer.
 */
import type { AgentAction, CalendarEvent, TaskItem, TaskProject, VaultNote, VaultTaskItem } from "../../types";
import { getNoteContent, getVaultNotes, listTaskProjects, listTasks, listVaultTasks, searchQuery, semanticSearch } from "../ipc";
import { decodeEntities } from "../search/highlight";
import { dayOf, formatEventTimes, shiftDay } from "./eventTimes";
import { numbered } from "./run/common";

/** Result of a lookup. */
export interface LookupResult {
  message: string;
  data: string;
  /** Notes the answer now rests on. */
  notes?: string[];
  /** Text from outside, see `ActionOutcome`. */
  foreign?: boolean;
}

const MAX_ROWS = 40;
const DEFAULT_HITS = 8;

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const DONE_DAYS = 7;
const slashes = (path: string) => path.replace(/\\/g, "/");
const withoutExt = (path: string) => path.replace(/\.md$/i, "");

/** Vault-relative form of an absolute note path. */
export function relativePath(path: string, notes: VaultNote[], root: string | null): string {
  const p = slashes(path);
  const base = root ? slashes(root).replace(/\/+$/, "") : null;
  if (base && p.startsWith(`${base}/`)) return p.slice(base.length + 1);
  return notes.find((n) => n.path === path)?.name ?? p;
}

/**
 * The note a model means by a full path, a vault-relative path or a name.
 * Throws with the closest names when nothing or several notes match.
 */
export function findNote(target: string, notes: VaultNote[]): VaultNote {
  const wanted = withoutExt(slashes(target.trim()).replace(/^\[\[|\]\]$/g, "").replace(/^\.?\//, "")).toLowerCase();
  if (!wanted) throw new Error("The note path is empty.");
  const keyed = notes.map((note) => ({ note, key: withoutExt(slashes(note.path)).toLowerCase() }));
  const exact = keyed.filter((k) => k.key === wanted || k.key === `/${wanted}`);
  const matches = exact.length > 0 ? exact : keyed.filter((k) => k.key.endsWith(`/${wanted}`));
  if (matches.length === 1) return matches[0].note;
  if (matches.length > 1) {
    throw new Error(`Several notes are called "${target}": ${matches.slice(0, 5).map((m) => m.note.path).join(", ")}`);
  }
  const name = wanted.split("/").pop() ?? wanted;
  const similar = keyed.filter((k) => (k.key.split("/").pop() ?? "").includes(name)).slice(0, 5);
  const hint = similar.length > 0 ? ` Similar notes: ${similar.map((s) => s.note.path).join(", ")}` : " Use search_notes to find it.";
  throw new Error(`There is no note "${target}".${hint}`);
}

/** `search_notes`: the full-text index first, embeddings when it finds nothing. */
export async function searchNotes(
  action: Extract<AgentAction, { action: "search_notes" }>,
  root: string | null
): Promise<LookupResult> {
  const query = action.query.trim();
  const limit = Math.min(20, Math.max(1, Math.round(action.limit ?? DEFAULT_HITS)));
  let notes = await getVaultNotes();
  if (action.changed) {
    const days = { today: 1, week: 7, month: 31 }[action.changed];
    const since = Date.now() / 1000 - days * 86_400;
    notes = notes.filter((n) => n.mtime >= since).sort((a, b) => b.mtime - a.mtime);
    if (!query) {
      const rows = notes.slice(0, 20).map((n) => `- ${relativePath(n.path, notes, root)} (${dayOf(new Date(n.mtime * 1000))})`);
      return { message: `Looked at the notes you changed lately`, data: rows.join("\n") || "No note was changed." };
    }
  }
  const known = new Set(notes.map((n) => n.path));
  let hits = (await searchQuery(query, { kinds: ["note"], limit: action.changed ? 50 : limit }))
    .filter((h) => known.has(h.path))
    .map((h) => ({ path: h.path, text: decodeEntities(h.snippet_html.replace(/<\/?mark>/g, "")) }));
  if (hits.length === 0) {
    const semantic = await semanticSearch(query, limit).catch(() => []);
    hits = semantic.filter((m) => known.has(m.id)).map((m) => ({ path: m.id, text: m.text.slice(0, 240) }));
  }
  if (hits.length === 0) return { message: `Found no notes for “${query}”`, data: "No notes match. Try other or fewer words." };
  return {
    message: `Found ${plural(Math.min(hits.length, limit), "note")} for “${query}”`,
    data: hits.slice(0, limit).map((h) => `- ${relativePath(h.path, notes, root)}: ${h.text.replace(/\s+/g, " ").trim()}`).join("\n"),
  };
}

/** `read_note`: the text with 1-based line numbers (as `set_note_task` needs them). */
export async function readNote(
  action: Extract<AgentAction, { action: "read_note" }>,
  root: string | null
): Promise<LookupResult> {
  const notes = await getVaultNotes();
  const note = findNote(action.path, notes);
  const text = await getNoteContent(note.path);
  return {
    message: `Read “${withoutExt(note.name)}”`,
    data: `${relativePath(note.path, notes, root)}\n${numbered(text, action.from_line)}`,
    notes: [note.path],
    // Clipped pages were written by somebody else.
    foreign: /^---[\s\S]*?^(source|url):\s*["']?https?:/m.test(text.slice(0, 2_000)),
  };
}

/** Is a due date inside `scope`? Undated tasks only belong to "all". */
export function inScope(due: string | null, scope: string, today: string): boolean {
  if (scope === "all") return true;
  if (!due) return false;
  const day = due.slice(0, 10);
  if (scope === "overdue") return day < today;
  if (scope === "week") return day <= shiftDay(today, 7);
  return day <= today;
}

/** What was finished since a day, boards and notes together. */
async function doneTasks(tasks: TaskItem[], since: string, query: string): Promise<LookupResult> {
  const notes = await listVaultTasks({ status: "done" }).catch(() => [] as VaultTaskItem[]);
  const rows = [
    ...tasks.filter((t) => t.status === "done").map((t) => ({ day: dayOf(new Date(t.updated_at)), text: t.title })),
    ...notes.filter((t) => t.done_date).map((t) => ({ day: t.done_date!, text: t.text_clean })),
  ]
    .filter((r) => r.day >= since && (!query || r.text.toLowerCase().includes(query)))
    .sort((a, b) => b.day.localeCompare(a.day));
  return {
    message: `Found ${plural(rows.length, "finished task")}`,
    data: rows.slice(0, MAX_ROWS).map((r) => `- ${r.day} ${r.text}`).join("\n") || "Nothing was finished in the last 7 days.",
  };
}

/** `list_tasks`: open tasks of every board and note, soonest first. */
export async function listOpenTasks(
  action: Extract<AgentAction, { action: "list_tasks" }>,
  root: string | null,
  now: Date = new Date()
): Promise<LookupResult> {
  const scope = action.scope ?? "all";
  const today = dayOf(now);
  const query = action.query?.trim().toLowerCase() ?? "";
  const [tasks, projects, vaultTasks, notes] = await Promise.all([
    listTasks(),
    listTaskProjects(),
    listVaultTasks({ status: "open" }).catch(() => [] as VaultTaskItem[]),
    getVaultNotes().catch(() => [] as VaultNote[]),
  ]);
  if (scope === "done") return doneTasks(tasks, shiftDay(today, -DONE_DAYS), query);
  const projectName = new Map(projects.map((p: TaskProject) => [p.id, p.name]));
  const board = tasks
    .filter((t: TaskItem) => t.status !== "done")
    .map((t) => ({
      due: t.due_date?.slice(0, 10) ?? null,
      text: `[board] task_id=${t.id} "${t.title}" — ${projectName.get(t.project_id) ?? "Tasks"}, ${t.status}${
        t.priority === "none" ? "" : `, ${t.priority}`
      }`,
    }));
  const inNotes = vaultTasks.map((t) => ({
    due: t.due,
    text: `[note] "${t.text_clean}" — ${relativePath(t.note_path, notes, root)} line ${t.line + 1}${
      t.priority === "none" ? "" : `, ${t.priority}`
    }`,
  }));
  const rows = [...board, ...inNotes]
    .filter((r) => inScope(r.due, scope, today) && (!query || r.text.toLowerCase().includes(query)))
    .sort((a, b) => (a.due ?? "9999").localeCompare(b.due ?? "9999"));
  const label = scope === "all" ? "open task" : scope === "overdue" ? "overdue task" : "due task";
  if (rows.length === 0) return { message: `No ${label}s`, data: `No ${label}s match.` };
  const lines = rows.slice(0, MAX_ROWS).map((r) => {
    const due = !r.due ? "" : r.due < today ? `, due ${r.due} (overdue)` : r.due === today ? `, due ${r.due} (today)` : `, due ${r.due}`;
    return `- ${r.text}${due}`;
  });
  if (rows.length > MAX_ROWS) lines.push(`… ${rows.length - MAX_ROWS} more. Narrow it down with scope or query.`);
  return { message: `Found ${plural(rows.length, label)}`, data: lines.join("\n") };
}

/** `list_calendar_events`: `events` are already limited to the range. */
export function describeEvents(events: CalendarEvent[]): LookupResult {
  if (events.length === 0) return { message: "Found 0 events", data: "No events in that range." };
  const sorted = [...events].sort((a, b) => a.start.localeCompare(b.start));
  const lines = sorted
    .slice(0, MAX_ROWS)
    .map((e) => `- id=${e.id} ${formatEventTimes(e)} "${e.title}"${e.location ? ` @ ${e.location}` : ""}`);
  if (sorted.length > MAX_ROWS) lines.push(`… ${sorted.length - MAX_ROWS} more. Ask for a shorter range.`);
  return { message: `Found ${plural(events.length, "event")}`, data: lines.join("\n") };
}
