/**
 * State of the agent: settings, the conversation, what it does right now,
 * the approvals it waits for with the "always allow" rules, and the related
 * notes of the editor.
 *
 * It lives here and not in the panel, so closing the panel changes nothing.
 */
import { create } from "zustand";
import type {
  ActionRisk,
  AgentAction,
  CommandOutput,
  CompactionResult,
  Conversation,
  IntelSettings,
  RelatedSuggestion,
  SummarySource,
  Transcript,
} from "../types";
import type { TurnPart } from "./intel/agentLoop";
import type { ScreenKind } from "./intel/screen";
import { getIntelSettings, setIntelSettings } from "./ipc";
import { actionRisk, canAlwaysAllow, ruleMatches, ruleScope, type AllowRule } from "./intel/risk";
import { toolRisk } from "./intel/tools";
import { isCompactionSummary } from "./intel/summary";
import { DEFAULT_KEEP_RECENT, DEFAULT_THRESHOLD_TOKENS } from "./intel/tokens";

/** Defaults until the backend answered (same as Rust `IntelSettings::default`). */
export const DEFAULT_INTEL_SETTINGS: IntelSettings = {
  auto_compact: true,
  compact_threshold_tokens: DEFAULT_THRESHOLD_TOKENS,
  keep_recent_messages: DEFAULT_KEEP_RECENT,
  related_suggestions: true,
  llm_tag_suggestions: false,
  command_timeout_secs: 60,
  local_context_tokens: 8192,
  agent_max_steps: 6,
};

/** localStorage key of persisted ("confirm"-level) allow rules. */
export const ALLOW_RULES_KEY = "aether-intel-allow-rules";

/** One chat message in the current session. */
export interface ChatMessage {
  role: "user" | "assistant";
  /** As it is saved; an answer also lists what was done (`contentOf` in `intel/chat.ts`). */
  content: string;
  /** Notes an answer rests on. Like the fields below only known since the app started. */
  sources?: string[];
  /** What was said and done, in order. */
  parts?: TurnPart[];
  /** Why an answer is not complete. */
  ended?: "stopped" | "error";
  error?: string;
}

/** The session's compaction state. */
export interface CompactionState {
  summary: string;
  /** Messages at the start of the transcript covered by the summary. */
  compactedCount: number;
  source: SummarySource;
  tokensBefore: number;
  tokensAfter: number;
  modelError: string | null;
  /** Epoch ms of the last compaction (0 when restored from history). */
  at: number;
}

/** The chat session shown in the agent panel. */
export interface ChatSession {
  /** Memory-store conversation id once saved. */
  conversationId: string | null;
  /** Full transcript (what the user sees). */
  messages: ChatMessage[];
  compaction: CompactionState | null;
  /** The conversation as the model of this provider knows it. */
  transcript: { provider: string; value: Transcript } | null;
  /** Text from outside (a page, a file, the clipboard) was read in it. */
  foreign: boolean;
}

/** The answer being written. */
export interface LiveTurn {
  prompt: string;
  parts: TurnPart[];
  /** Text of the running step. */
  writing: string;
}

/** Lifecycle of one agent action. */
export type ActionRunStatus = "queued" | "awaiting" | "running" | "done" | "error" | "denied" | "undone";

/** One agent action and its outcome. */
export interface ActionRun {
  id: string;
  action: AgentAction;
  risk: ActionRisk;
  status: ActionRunStatus;
  /** Result or error text. */
  message?: string;
  /** Shell output of `run_command`. */
  output?: CommandOutput;
  /** What the model gets back instead of `message`. */
  data?: string;
  /** Notes a lookup read. */
  notes?: string[];
  /** Take the change back. */
  undo?: () => Promise<void>;
  /** Show the result in the app. */
  open?: () => void;
}

export type ApprovalDecision = "approved" | "denied";

/** Cached suggestions for one note. */
export interface RelatedEntry {
  /** Hash of the text the suggestions were computed for. */
  key: string;
  loading: boolean;
  suggestions: RelatedSuggestion[];
  tags: string[];
  error: string | null;
  updatedAt: number;
}

interface IntelState {
  settings: IntelSettings;
  settingsLoaded: boolean;
  loadSettings: () => Promise<IntelSettings>;
  updateSettings: (patch: Partial<IntelSettings>) => Promise<IntelSettings>;

  session: ChatSession;
  compacting: boolean;
  setCompacting: (v: boolean) => void;
  /** What the agent does right now. */
  live: LiveTurn | null;
  /** A question that was not answered at all. */
  failed: { prompt: string; error: string } | null;
  startTurn: (prompt: string) => void;
  setLive: (patch: Partial<LiveTurn>) => void;
  finishTurn: (prompt: string, answer: ChatMessage, known: Pick<ChatSession, "transcript" | "foreign">) => void;
  failTurn: (error: string) => void;
  /** A question that waits until the agent is done. */
  queued: string | null;
  setQueued: (prompt: string | null) => void;
  /** Parts of the screen the person took out of this conversation. */
  hiddenScreen: ScreenKind[];
  hideFromAgent: (kind: ScreenKind) => void;
  /** A question handed to the agent panel's input from elsewhere. */
  draft: string | null;
  setDraft: (draft: string | null) => void;
  setConversationId: (id: string | null) => void;
  applyCompaction: (result: CompactionResult, previousCompacted: number) => void;
  loadConversation: (conversation: Conversation) => void;
  resetSession: () => void;

  /** Everything done in this conversation; answers refer to it by id. */
  runs: ActionRun[];
  addRun: (action: AgentAction, risk?: ActionRisk) => ActionRun;
  updateRun: (id: string, patch: Partial<Omit<ActionRun, "id" | "action">>) => void;
  undoRun: (id: string) => Promise<void>;

  /** Runs that wait for the person, oldest first. */
  approvals: string[];
  askApproval: (run: ActionRun) => Promise<ApprovalDecision>;
  answerApproval: (runId: string, decision: ApprovalDecision, always?: boolean) => void;
  declineAll: () => void;

  allowRules: AllowRule[];
  isAllowed: (action: AgentAction) => boolean;
  addAllowRule: (action: AgentAction) => AllowRule;
  removeAllowRule: (id: string) => void;

  related: Record<string, RelatedEntry>;
  relatedOpen: boolean;
  setRelatedOpen: (open: boolean) => void;
  toggleRelated: () => void;
  setRelated: (path: string, patch: Partial<RelatedEntry>) => void;
}

const resolvers = new Map<string, (decision: ApprovalDecision) => void>();
let counter = 0;
const nextId = (prefix: string) => `${prefix}-${Date.now().toString(36)}-${(counter++).toString(36)}`;

function loadPersistedRules(): AllowRule[] {
  try {
    const raw = localStorage.getItem(ALLOW_RULES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (r): r is AllowRule =>
        typeof r === "object" &&
        r !== null &&
        typeof (r as AllowRule).id === "string" &&
        typeof (r as AllowRule).kind === "string" &&
        // Dangerous rules never survive a restart, whatever the file says.
        toolRisk((r as AllowRule).kind) === "confirm"
    );
  } catch {
    return [];
  }
}

function persistRules(rules: AllowRule[]): void {
  try {
    localStorage.setItem(ALLOW_RULES_KEY, JSON.stringify(rules.filter((r) => toolRisk(r.kind) === "confirm")));
  } catch {
    // storage unavailable — rules still apply for this session
  }
}

const emptySession = (): ChatSession => ({ conversationId: null, messages: [], compaction: null, transcript: null, foreign: false });

/** Let the model know that something it did is no longer so. */
function tellUndone(transcript: ChatSession["transcript"], run: ActionRun | undefined): ChatSession["transcript"] {
  if (!transcript || !run) return transcript;
  const entry = { kind: "user", context: "", text: `(I took this back: ${run.message ?? run.action.action})` };
  return { ...transcript, value: { ...transcript.value, entries: [...transcript.value.entries, entry] } };
}

/** What a new or another conversation does not take along. */
const CLEAN = { runs: [], failed: null, queued: null, hiddenScreen: [] };

export const useIntelStore = create<IntelState>((set, get) => ({
  settings: DEFAULT_INTEL_SETTINGS,
  settingsLoaded: false,
  loadSettings: async () => {
    const settings = await getIntelSettings();
    set({ settings, settingsLoaded: true });
    return settings;
  },
  updateSettings: async (patch) => {
    const next = { ...get().settings, ...patch };
    const stored = await setIntelSettings(next);
    set({ settings: stored, settingsLoaded: true });
    return stored;
  },

  session: emptySession(),
  compacting: false,
  setCompacting: (compacting) => set({ compacting }),
  live: null,
  failed: null,
  startTurn: (prompt) => set({ live: { prompt, parts: [], writing: "" }, failed: null }),
  setLive: (patch) => set((s) => (s.live ? { live: { ...s.live, ...patch } } : {})),
  finishTurn: (prompt, answer, known) =>
    set((s) => ({
      live: null,
      session: { ...s.session, ...known, messages: [...s.session.messages, { role: "user", content: prompt }, answer] },
    })),
  failTurn: (error) => set((s) => ({ live: null, failed: s.live ? { prompt: s.live.prompt, error } : null })),
  queued: null,
  setQueued: (queued) => set({ queued }),
  hiddenScreen: [],
  hideFromAgent: (kind) => set((s) => ({ hiddenScreen: [...s.hiddenScreen.filter((k) => k !== kind), kind] })),
  draft: null,
  setDraft: (draft) => set({ draft }),
  setConversationId: (conversationId) => set((s) => ({ session: { ...s.session, conversationId } })),
  applyCompaction: (result, previousCompacted) =>
    set((s) => ({
      session: {
        ...s.session,
        // The model goes on from the summary.
        transcript: null,
        compaction: {
          summary: result.summary,
          compactedCount: Math.min(s.session.messages.length, previousCompacted + result.dropped_count),
          source: result.source,
          tokensBefore: result.tokens_before,
          tokensAfter: result.tokens_after,
          modelError: result.model_error,
          at: Date.now(),
        },
      },
    })),
  loadConversation: (conversation) => {
    const messages: ChatMessage[] = conversation.messages.map((m) => ({
      role: m.role === "user" ? "user" : "assistant",
      content: m.content,
    }));
    const keep = get().settings.keep_recent_messages;
    const compaction: CompactionState | null = isCompactionSummary(conversation.summary)
      ? {
          summary: conversation.summary,
          compactedCount: Math.max(0, messages.length - keep),
          source: "model",
          tokensBefore: 0,
          tokensAfter: 0,
          modelError: null,
          at: 0,
        }
      : null;
    set({ ...CLEAN, session: { ...emptySession(), conversationId: conversation.id, messages, compaction } });
  },
  resetSession: () => set({ ...CLEAN, session: emptySession() }),

  runs: [],
  addRun: (action, risk = actionRisk(action)) => {
    const run: ActionRun = { id: nextId("run"), action, risk, status: "queued" };
    set((s) => ({ runs: [...s.runs, run] }));
    return run;
  },
  updateRun: (id, patch) => set((s) => ({ runs: s.runs.map((r) => (r.id === id ? { ...r, ...patch } : r)) })),
  undoRun: async (id) => {
    const undo = get().runs.find((r) => r.id === id)?.undo;
    if (!undo) return;
    // Once is enough, also when it is pressed twice.
    get().updateRun(id, { undo: undefined });
    try {
      await undo();
      get().updateRun(id, { status: "undone" });
      set((s) => ({ session: { ...s.session, transcript: tellUndone(s.session.transcript, get().runs.find((r) => r.id === id)) } }));
    } catch (e) {
      get().updateRun(id, { undo });
      throw e;
    }
  },

  approvals: [],
  askApproval: (run) =>
    new Promise<ApprovalDecision>((resolve) => {
      resolvers.set(run.id, resolve);
      get().updateRun(run.id, { status: "awaiting" });
      set((s) => ({ approvals: [...s.approvals, run.id] }));
    }),
  answerApproval: (runId, decision, always = false) => {
    const run = get().runs.find((r) => r.id === runId);
    if (!run || !get().approvals.includes(runId)) return;
    const settled = new Set([runId]);
    if (decision === "approved" && always && canAlwaysAllow(run.action)) {
      const rule = get().addAllowRule(run.action);
      for (const other of get().runs) {
        if (get().approvals.includes(other.id) && ruleMatches(rule, other.action)) settled.add(other.id);
      }
    }
    set((s) => ({ approvals: s.approvals.filter((id) => !settled.has(id)) }));
    settled.forEach((id) => {
      resolvers.get(id)?.(decision);
      resolvers.delete(id);
    });
  },
  declineAll: () => {
    const waiting = get().approvals;
    set({ approvals: [] });
    waiting.forEach((id) => {
      resolvers.get(id)?.("denied");
      resolvers.delete(id);
    });
  },

  allowRules: loadPersistedRules(),
  isAllowed: (action) => get().allowRules.some((rule) => ruleMatches(rule, action)),
  addAllowRule: (action) => {
    const existing = get().allowRules.find(
      (r) => r.kind === action.action && r.scope === ruleScope(action)
    );
    if (existing) return existing;
    const rule: AllowRule = {
      id: nextId("rule"),
      kind: action.action,
      scope: ruleScope(action),
      risk: actionRisk(action),
      createdAt: Date.now(),
    };
    const rules = [...get().allowRules, rule];
    set({ allowRules: rules });
    persistRules(rules);
    return rule;
  },
  removeAllowRule: (id) => {
    const rules = get().allowRules.filter((r) => r.id !== id);
    set({ allowRules: rules });
    persistRules(rules);
  },

  related: {},
  relatedOpen: false,
  setRelatedOpen: (relatedOpen) => set({ relatedOpen }),
  toggleRelated: () => set((s) => ({ relatedOpen: !s.relatedOpen })),
  setRelated: (path, patch) =>
    set((s) => {
      const previous: RelatedEntry = s.related[path] ?? {
        key: "",
        loading: false,
        suggestions: [],
        tags: [],
        error: null,
        updatedAt: 0,
      };
      return { related: { ...s.related, [path]: { ...previous, ...patch } } };
    }),
}));

/** Messages after the compaction point — what is sent verbatim. */
export function activeMessages(session: ChatSession): ChatMessage[] {
  return session.messages.slice(session.compaction?.compactedCount ?? 0);
}
