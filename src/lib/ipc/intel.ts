/** The agent's steps (`commands/agent_commands.rs`) and the `intel` commands
 *  (`commands/intel_commands.rs`). */
import type {
  ActionPreview,
  AddTagResult,
  AgentAction,
  AiProvider,
  AuditEntry,
  AuditStatus,
  ChatMessageRecord,
  CommandOutput,
  CompactionResult,
  Conversation,
  CreatedTask,
  GitCommitOutcome,
  IntelSettings,
  MovedNote,
  RelatedSuggestion,
  StepReply,
  StepRequest,
  TrashedNote,
} from "../../types";
import { call, listenSafe, type UnlistenFn } from "./core";

// ── Settings ───────────────────────────────────────────────────────────

/** Current intelligence-layer settings. */
export const getIntelSettings = () => call<IntelSettings>("cmd_intel_get_settings");
/** Store settings (numbers are clamped); resolves to what was stored. */
export const setIntelSettings = (settings: IntelSettings) =>
  call<IntelSettings>("cmd_intel_set_settings", { settings });

// ── Chat ───────────────────────────────────────────────────────────────

/** One message of the model, with the whole conversation in view. */
export const agentStep = (request: StepRequest) => call<StepReply>("cmd_agent_step", { request });
/** Text of the running steps, piece by piece. */
export const onAgentStream = (handler: (piece: { turn: string; text: string }) => void): Promise<UnlistenFn> =>
  listenSafe<{ turn: string; text: string }>("agent-stream", handler);
/** Stop a turn; its running step resolves with the text written so far. */
export const stopAgentStep = (turn: string) => call<void>("cmd_agent_stop", { turn });

/**
 * Run one prompt through a model and get the whole answer (no streaming, no
 * vault context, no agent actions). Rejects with a readable message.
 */
export const intelComplete = (input: {
  system: string;
  user: string;
  model: string;
  provider: AiProvider;
}) =>
  call<string>("cmd_intel_complete", {
    system: input.system,
    user: input.user,
    model: input.model,
    provider: input.provider,
  });

/** Summarise all but the last `keepRecent` messages with the current model
 *  (extractive fallback when the model fails). */
export const intelCompact = (input: {
  messages: ChatMessageRecord[];
  model: string;
  provider: AiProvider;
  previousSummary?: string | null;
  keepRecent?: number | null;
}) =>
  call<CompactionResult>("cmd_intel_compact", {
    messages: input.messages,
    model: input.model,
    provider: input.provider,
    previousSummary: input.previousSummary ?? null,
    keepRecent: input.keepRecent ?? null,
  });

/** Create (no `id`) or replace a chat session in the memory store, with an
 *  optional compaction summary in its `summary` field. */
export const saveIntelConversation = (input: {
  id: string | null;
  messages: ChatMessageRecord[];
  contextNotes: string[];
  summary?: string | null;
}) =>
  call<Conversation>("cmd_intel_save_conversation", {
    id: input.id,
    messages: input.messages,
    contextNotes: input.contextNotes,
    summary: input.summary ?? null,
  });

// ── Suggestions ────────────────────────────────────────────────────────

/** Notes related to `text` (semantic, or keyword fallback). */
export const suggestRelated = (text: string, excludePath: string | null, limit = 8) =>
  call<RelatedSuggestion[]>("cmd_intel_suggest_related", { text, excludePath, limit });
/** Existing vault tags that fit `text`; `model`/`provider` enable the
 *  optional LLM re-ranking (when switched on in settings). */
export const suggestTags = (
  text: string,
  limit = 6,
  model: string | null = null,
  provider: AiProvider | null = null
) => call<string[]>("cmd_intel_suggest_tags", { text, limit, model, provider });
/** Add a tag to a note (frontmatter-aware). */
export const addNoteTag = (path: string, tag: string) =>
  call<AddTagResult>("cmd_intel_add_tag", { path, tag });

// ── Approval-gated actions ─────────────────────────────────────────────

/** `run_command`: shell command in a project root or the vault. */
export const intelRunCommand = (command: string, cwd: string | null) =>
  call<CommandOutput>("cmd_intel_run_command", { command, cwd });
/** `delete_note`: move a note to `<vault>/.trash/`. */
export const intelDeleteNote = (path: string) => call<TrashedNote>("cmd_intel_delete_note", { path });
/** `move_note`: move or rename a note. */
export const intelMoveNote = (from: string, to: string) =>
  call<MovedNote>("cmd_intel_move_note", { from, to });
/** `git_commit`: commit staged changes (or all changes). */
export const intelGitCommit = (projectPath: string, message: string) =>
  call<GitCommitOutcome>("cmd_intel_git_commit", { projectPath, message });
/** `create_task`: add a task to the board (defaults to "Inbox"). */
export const intelCreateTask = (input: {
  projectId?: string | null;
  title: string;
  description?: string | null;
  priority?: string | null;
  dueDate?: string | null;
}) =>
  call<CreatedTask>("cmd_intel_create_task", {
    projectId: input.projectId ?? null,
    title: input.title,
    description: input.description ?? null,
    priority: input.priority ?? null,
    dueDate: input.dueDate ?? null,
  });
/** Resolve what an action would touch (for the approval dialog). */
export const previewAgentAction = (action: AgentAction) =>
  call<ActionPreview>("cmd_intel_preview_action", { action });

// ── Audit log ──────────────────────────────────────────────────────────

/** Newest audit entries first. */
export const listAgentAudit = (limit = 50) => call<AuditEntry[]>("cmd_intel_audit_list", { limit });
/** Record an action executed through another command, or a denial. */
export const recordAgentAudit = (tool: string, summary: string, status: AuditStatus, detail: string | null) =>
  call<AuditEntry>("cmd_intel_audit_record", { tool, summary, status, detail });
/** Delete the audit log. */
export const clearAgentAudit = () => call<void>("cmd_intel_audit_clear");
