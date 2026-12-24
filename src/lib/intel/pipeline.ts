/** Keeping and shortening the conversation with the agent. */
import type { CompactionResult, Conversation } from "../../types";
import { intelCompact, saveIntelConversation } from "../ipc";
import { activeMessages, useIntelStore } from "../intelStore";
import { useAetherStore, type AiProvider } from "../store";
import { estimateConversationTokens, needsCompaction } from "./tokens";

/** A cloud model reads long conversations without trouble. */
const CLOUD_THRESHOLD_TOKENS = 40_000;

/** Save the session (replacing its previous record) and update the history list. */
export async function persistSession(contextNotes: string[]): Promise<Conversation | null> {
  const { session } = useIntelStore.getState();
  if (session.messages.length === 0) return null;
  const conversation = await saveIntelConversation({
    id: session.conversationId,
    messages: session.messages.map(({ role, content }) => ({ role, content })),
    contextNotes,
    summary: session.compaction?.summary ?? null,
  });
  useIntelStore.getState().setConversationId(conversation.id);
  const aether = useAetherStore.getState();
  aether.setConversations([conversation, ...aether.conversations.filter((c) => c.id !== conversation.id)].slice(0, 20));
  return conversation;
}

/** Estimated tokens of what the next prompt carries. */
export function sessionTokens(): number {
  const { session } = useIntelStore.getState();
  return estimateConversationTokens(session.compaction?.summary, activeMessages(session));
}

/** Tokens after which the conversation is shortened. */
export function compactionThreshold(): number {
  const { compact_threshold_tokens } = useIntelStore.getState().settings;
  return useAetherStore.getState().provider === "ollama"
    ? compact_threshold_tokens
    : Math.max(compact_threshold_tokens, CLOUD_THRESHOLD_TOKENS);
}

/** True when auto mode should compact now. */
export function shouldAutoCompact(): boolean {
  const { settings, session, compacting } = useIntelStore.getState();
  if (!settings.auto_compact || compacting) return false;
  return needsCompaction(
    sessionTokens(),
    compactionThreshold(),
    activeMessages(session).length,
    settings.keep_recent_messages
  );
}

/** True when there is something older than the kept window to summarise. */
export function canCompact(): boolean {
  const { settings, session, compacting } = useIntelStore.getState();
  return !compacting && activeMessages(session).length > Math.max(1, settings.keep_recent_messages);
}

/**
 * Compact the session with the current model; the summary replaces
 * everything but the last `keep_recent_messages` messages in the prompt
 * window (the transcript itself is kept and saved).
 */
export async function compactSession(model: string, provider: AiProvider): Promise<CompactionResult | null> {
  const state = useIntelStore.getState();
  if (!canCompact()) return null;
  const session = state.session;
  const previousCompacted = session.compaction?.compactedCount ?? 0;
  state.setCompacting(true);
  try {
    const result = await intelCompact({
      messages: activeMessages(session),
      model,
      provider,
      previousSummary: session.compaction?.summary ?? null,
      keepRecent: state.settings.keep_recent_messages,
    });
    useIntelStore.getState().applyCompaction(result, previousCompacted);
    return result;
  } finally {
    useIntelStore.getState().setCompacting(false);
  }
}
