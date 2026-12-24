import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetMockState, setMockLatency } from "../mock/backend";
import { MOCK_VAULT_ROOT } from "../mock/fixtures/vault";
import { DEFAULT_INTEL_SETTINGS, useIntelStore } from "../intelStore";
import { useAetherStore } from "../store";
import { openConversation, startNewConversation } from "../agentChatBus";
import { canCompact, compactSession, persistSession, sessionTokens, shouldAutoCompact } from "./pipeline";

function appendTurn(user: string, assistant: string) {
  const store = useIntelStore.getState();
  store.startTurn(user);
  store.finishTurn(user, { role: "assistant", content: assistant }, { transcript: { provider: "ollama", value: { system: "s", entries: [] } }, foreign: false });
}

function longTurn(i: number): [string, string] {
  return [`Question ${i}? ${"detail ".repeat(60)}`, `Answer ${i}. ${"word ".repeat(80)}`];
}

beforeEach(() => {
  vi.stubEnv("VITE_AETHER_MOCK", "1");
  setMockLatency(0);
  resetMockState();
  localStorage.clear();
  useIntelStore.setState({
    settings: { ...DEFAULT_INTEL_SETTINGS },
    settingsLoaded: true,
    session: { conversationId: null, messages: [], compaction: null, transcript: null, foreign: false },
    runs: [],
    approvals: [],
    allowRules: [],
    compacting: false,
    related: {},
  });
  useAetherStore.setState({ conversations: [], chatOpen: false, busy: false, selectedNotePath: null, openNoteTabs: [] });
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("compaction", () => {
  it("summarises everything but the kept window and persists the summary", async () => {
    const store = useIntelStore.getState();
    for (let i = 0; i < 5; i++) appendTurn(...longTurn(i));
    expect(canCompact()).toBe(true);
    const before = sessionTokens();

    const result = await compactSession("gemma2:2b", "ollama");
    expect(result?.dropped_count).toBe(6);
    const { session } = useIntelStore.getState();
    expect(session.compaction?.compactedCount).toBe(6);
    expect(session.messages).toHaveLength(10);
    expect(sessionTokens()).toBeLessThan(before);

    const saved = await persistSession([]);
    expect(saved?.summary.startsWith("Topic: ")).toBe(true);
    expect(useAetherStore.getState().conversations[0].id).toBe(saved?.id);
    // A later save replaces the same record.
    appendTurn("One more?", "Sure.");
    const again = await persistSession([]);
    expect(again?.id).toBe(saved?.id);
    expect(useAetherStore.getState().conversations.filter((c) => c.id === saved?.id)).toHaveLength(1);
  });

  it("auto-compacts only past the threshold", () => {
    const store = useIntelStore.getState();
    appendTurn("short?", "short.");
    expect(shouldAutoCompact()).toBe(false);
    useIntelStore.setState({ settings: { ...DEFAULT_INTEL_SETTINGS, compact_threshold_tokens: 1_000 } });
    for (let i = 0; i < 6; i++) appendTurn(...longTurn(i));
    expect(shouldAutoCompact()).toBe(true);
    useIntelStore.setState({ settings: { ...DEFAULT_INTEL_SETTINGS, compact_threshold_tokens: 1_000, auto_compact: false } });
    expect(shouldAutoCompact()).toBe(false);
  });
});

describe("agentChatBus", () => {
  it("opens a saved conversation, compaction summary included", async () => {
    const store = useIntelStore.getState();
    for (let i = 0; i < 4; i++) appendTurn(...longTurn(i));
    await compactSession("gemma2:2b", "ollama");
    const saved = await persistSession(["/v/a.md"]);
    startNewConversation();
    expect(useIntelStore.getState().session.messages).toHaveLength(0);
    useAetherStore.setState({ conversations: [], chatOpen: false });

    const opened = await openConversation(saved!.id);
    expect(opened.id).toBe(saved!.id);
    const { session } = useIntelStore.getState();
    expect(session.conversationId).toBe(saved!.id);
    expect(session.messages).toHaveLength(8);
    expect(session.compaction?.summary).toBe(saved!.summary);
    expect(session.compaction?.compactedCount).toBe(8 - DEFAULT_INTEL_SETTINGS.keep_recent_messages);
    expect(useAetherStore.getState().chatOpen).toBe(true);
  });

  it("opens plain conversations and rejects unknown ids or a busy agent", async () => {
    const recent = useAetherStore.getState().conversations;
    expect(recent).toHaveLength(0);
    const { getRecentConversations } = await import("../ipc");
    const [first] = await getRecentConversations(5);
    await openConversation(first.id);
    expect(useIntelStore.getState().session.compaction).toBeNull();
    expect(useIntelStore.getState().session.messages.length).toBeGreaterThan(0);
    await expect(openConversation("missing-id")).rejects.toThrow(/no longer exists/);
    useAetherStore.setState({ busy: true });
    await expect(openConversation(first.id)).rejects.toThrow(/still answering/);
  });
});
