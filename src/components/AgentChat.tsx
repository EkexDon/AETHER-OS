import React, { useState, useEffect, useRef, useMemo, useCallback } from "react";
import { Archive, ArrowUp, Bookmark, Check, FileText, History, Layers, Square, SquarePen, X } from "lucide-react";
import { IconButton, cx, useToast } from "../ui";
import { AgentOrb } from "../shell/AgentOrb";
import { useAetherStore } from "../lib/store";
import {
  createAetherNote,
  deleteConversation,
  getAetherNotes,
  getRecentConversations,
  isDesktopRuntime,
  listCloudModels,
  listLocalModels,
  onStreamChunk,
} from "../lib/ipc";
import { streamingText, stripActionBlocks } from "../lib/agentActions";
import { supportsAgentActions } from "../lib/agentModelSupport";
import { filterModels, parseSlashInput } from "../lib/slash";
import { activeMessages, useIntelStore, type ChatMessage } from "../lib/intelStore";
import { runAgentTurn, stopAgentTurn } from "../lib/intel/agentLoop";
import { persistSession, shouldAutoCompact } from "../lib/intel/pipeline";
import { compactNow } from "../lib/intel/commands";
import { conversationTitle, isCompactionSummary } from "../lib/intel/summary";
import { estimateConversationTokens } from "../lib/intel/tokens";
import { MarkdownRenderer } from "./MarkdownRenderer";
import { ActionRunList } from "./intel/ActionRunList";
import { ApprovalModal } from "./intel/ApprovalModal";
import { CompactionCard } from "./intel/CompactionCard";
import { AnswerSources } from "./intel/AnswerSources";
import { RelatedContextChip } from "./intel/RelatedContextChip";
import { EngineMenu } from "./intel/EngineMenu";

/** Memoized so streaming updates never re-render the whole history. The
 *  ```action blocks are hidden — the "Tools used" panel shows them. */
const ChatMessageRow = React.memo(function ChatMessageRow({ role, content, sources }: ChatMessage) {
  return (
    <div className={`chat-msg chat-msg-${role}`}>
      <div className="chat-msg-content">
        {role === "assistant" ? <MarkdownRenderer content={stripActionBlocks(content) || content} /> : content}
        {sources && sources.length > 0 && <AnswerSources paths={sources} />}
      </div>
    </div>
  );
});

/** Openers for an empty conversation. */
const IDEAS = ["What should I do next?", "What did I write about this week?", "Plan my day around my events"];

export function AgentChat({ width = 340 }: { width?: number }) {
  const toast = useToast();
  const {
    agentOutput,
    appendAgentOutput,
    clearAgentOutput,
    setAgentContext,
    setAetherNotes,
    busy,
    setBusy,
    vaultNotes,
    contextNotes,
    allNotesInContext,
    toggleContextNote,
    resetContextToAll,
    conversations,
    setConversations,
    provider,
    setProvider,
    modelByProvider,
    setModelForProvider,
    health,
    setChatOpen,
  } = useAetherStore();

  const session = useIntelStore((s) => s.session);
  const runs = useIntelStore((s) => s.runs);
  const settings = useIntelStore((s) => s.settings);
  const settingsLoaded = useIntelStore((s) => s.settingsLoaded);
  const compacting = useIntelStore((s) => s.compacting);
  const pendingPrompt = useIntelStore((s) => s.pendingPrompt);
  const awaitingApproval = useIntelStore((s) => s.approvals.length > 0);

  const [input, setInput] = useState("");
  const [error, setError] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const [showContextPicker, setShowContextPicker] = useState(false);
  const [contextSearch, setContextSearch] = useState("");
  const [showHistory, setShowHistory] = useState(false);
  const [showEarlier, setShowEarlier] = useState(false);
  const [localModels, setLocalModels] = useState<string[]>([]);
  const [cloudModels, setCloudModels] = useState<string[]>([]);
  const [slashIndex, setSlashIndex] = useState(0);

  const currentModel = modelByProvider[provider];
  const compactedCount = session.compaction?.compactedCount ?? 0;
  const windowMessages = useMemo(() => activeMessages(session), [session]);
  const earlierMessages = useMemo(() => session.messages.slice(0, compactedCount), [session.messages, compactedCount]);
  const windowTokens = useMemo(
    () => estimateConversationTokens(session.compaction?.summary, windowMessages),
    [session.compaction?.summary, windowMessages]
  );
  const compactable = !busy && !compacting && windowMessages.length > Math.max(1, settings.keep_recent_messages);

  const providerModels = useMemo(
    () =>
      provider === "ollama"
        ? localModels.length > 0
          ? localModels
          : [currentModel]
        : cloudModels.length > 0
          ? cloudModels
          : [currentModel],
    [provider, localModels, cloudModels, currentModel]
  );

  const slash = parseSlashInput(input);
  const slashMatches = useMemo(() => (slash ? filterModels(providerModels, slash.query) : []), [slash, providerModels]);

  useEffect(() => {
    setSlashIndex(0);
  }, [slash?.query, provider]);

  useEffect(() => {
    void getRecentConversations(20).then(setConversations).catch(() => {});
  }, [setConversations]);

  useEffect(() => {
    if (!settingsLoaded && isDesktopRuntime()) void useIntelStore.getState().loadSettings().catch(() => {});
  }, [settingsLoaded]);

  useEffect(() => {
    if (provider !== "ollama" || localModels.length > 0) return;
    void listLocalModels().then(setLocalModels).catch(() => {});
  }, [provider, localModels.length]);

  useEffect(() => {
    if (provider !== "openrouter" || cloudModels.length > 0 || !health?.openrouter_configured) return;
    void listCloudModels().then(setCloudModels).catch(() => {});
  }, [provider, cloudModels.length, health?.openrouter_configured]);

  const handleModelChange = useCallback(
    (model: string) => setModelForProvider(provider, model),
    [provider, setModelForProvider]
  );

  const applySlashModel = useCallback(
    (model: string) => {
      handleModelChange(model);
      setInput("");
    },
    [handleModelChange]
  );

  const activeContextPaths = useMemo(() => {
    if (allNotesInContext) return vaultNotes.map((n) => n.path);
    return vaultNotes.filter((n) => contextNotes.has(n.path)).map((n) => n.path);
  }, [allNotesInContext, contextNotes, vaultNotes]);

  const filteredContextNotes = useMemo(() => {
    if (!contextSearch.trim()) return vaultNotes;
    const q = contextSearch.toLowerCase();
    return vaultNotes.filter((n) => n.name.toLowerCase().includes(q) || n.path.toLowerCase().includes(q));
  }, [vaultNotes, contextSearch]);

  useEffect(() => {
    let unlisten: (() => void) | undefined;
    let cancelled = false;
    void onStreamChunk(appendAgentOutput)
      .then((fn) => {
        if (cancelled) fn();
        else unlisten = fn;
      })
      .catch((reason) => {
        setError(reason instanceof Error ? reason.message : String(reason));
      });
    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, [appendAgentOutput]);

  useEffect(() => {
    if (scrollRef.current) scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
  }, [agentOutput, session.messages.length, runs.length, pendingPrompt]);

  const runCompaction = useCallback(
    async (auto: boolean) => {
      try {
        await compactNow();
      } catch (e) {
        const message = e instanceof Error ? e.message : String(e);
        if (auto) toast.error("Automatic compaction failed", { description: message });
        else toast.error("Could not compact the conversation", { description: message });
      }
    },
    [toast]
  );

  /** Save the session and compact it when auto mode says so. */
  const afterTurn = useCallback(async () => {
    const context = useAetherStore.getState().agentContext;
    try {
      await persistSession(context);
    } catch (e) {
      toast.error("The conversation could not be saved", { description: e instanceof Error ? e.message : String(e) });
    }
    if (shouldAutoCompact()) await runCompaction(true);
  }, [runCompaction, toast]);

  const loadConversation = (convId: string) => {
    const conv = conversations.find((c) => c.id === convId);
    if (!conv || busy) return;
    useIntelStore.getState().loadConversation(conv);
    clearAgentOutput();
    setShowEarlier(false);
    setShowHistory(false);
  };

  const handleDeleteConversation = async (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    try {
      await deleteConversation(id);
      setConversations(conversations.filter((c) => c.id !== id));
      if (useIntelStore.getState().session.conversationId === id) useIntelStore.getState().setConversationId(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const startNewChat = () => {
    if (busy) return;
    useIntelStore.getState().resetSession();
    clearAgentOutput();
    setShowEarlier(false);
    setShowHistory(false);
  };

  const handleSubmit = async (text = input) => {
    const prompt = text.trim();
    if (!prompt || busy) return;
    setError(null);
    const intel = useIntelStore.getState();
    clearAgentOutput();
    intel.clearRuns();
    intel.setPendingPrompt(prompt);
    setBusy(true);
    setInput("");

    let answered = false;
    try {
      const notePaths = activeContextPaths.length > 0 ? activeContextPaths : vaultNotes.map((n) => n.path);
      const turn = await runAgentTurn({ prompt, notePaths, model: currentModel, provider });
      if (turn.error) setError(turn.error);
      if (turn.text) {
        setAgentContext(turn.sources);
        intel.appendTurn(prompt, turn.text, turn.sources);
        answered = true;
      } else if (!turn.stopped) {
        setError("The model sent an empty answer. Try again or pick another model.");
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      // Nothing was answered: give the prompt back so it can be retried.
      if (!answered) setInput(prompt);
      intel.setPendingPrompt(null);
      clearAgentOutput();
      setBusy(false);
    }
    if (answered) await afterTurn();
  };

  const stop = () => {
    void stopAgentTurn().catch((e) => setError(e instanceof Error ? e.message : String(e)));
  };

  const lastAssistantMsg = useMemo(
    () => [...session.messages].reverse().find((m) => m.role === "assistant"),
    [session.messages]
  );
  const savableContent = stripActionBlocks(lastAssistantMsg?.content ?? "");

  const handleSave = async () => {
    if (!savableContent) return;
    try {
      const title = `AI Response — ${new Date().toLocaleString()}`;
      const lastUserMsg = [...session.messages].reverse().find((m) => m.role === "user")?.content || "";
      await createAetherNote(title, savableContent, lastUserMsg, useAetherStore.getState().agentContext);
      setAetherNotes(await getAetherNotes());
      toast.success("Answer kept", { description: "Notes → More → Saved answers" });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const streamed = useMemo(() => (busy ? streamingText(agentOutput) : ""), [busy, agentOutput]);
  const showPlaceholder = session.messages.length === 0 && !agentOutput && !busy;

  return (
    <div className="agent-chat" style={{ width, minWidth: width }}>
      <div className="agent-header">
        <AgentOrb size={20} active={busy || compacting} />
        <span className="agent-title">Agent</span>
        <span className="agent-status" role="status">
          {awaitingApproval ? "Needs your approval" : busy ? "Thinking…" : compacting ? "Shortening…" : ""}
        </span>
        <span className="agent-header-actions">
          <IconButton
            label="Past conversations"
            active={showHistory}
            icon={<History size={16} />}
            onClick={() => setShowHistory((v) => !v)}
            tooltipPlacement="bottom"
          />
          <IconButton label="New chat" icon={<SquarePen size={16} />} onClick={startNewChat} disabled={busy} tooltipPlacement="bottom" />
          <IconButton label="Close" shortcut="mod+j" icon={<X size={16} />} onClick={() => setChatOpen(false)} tooltipPlacement="bottom" />
        </span>
      </div>

      {showHistory && (
        <div className="agent-history">
          {conversations.length === 0 ? (
            <div className="agent-history-empty">No past conversations</div>
          ) : (
            conversations.map((c) => (
              <div
                key={c.id}
                className={cx("agent-history-item", c.id === session.conversationId && "is-active")}
                onClick={() => loadConversation(c.id)}
                title={isCompactionSummary(c.summary) ? "Compacted conversation" : undefined}
              >
                {isCompactionSummary(c.summary) && <Archive size={14} className="context-note-icon" aria-hidden="true" />}
                <span className="agent-history-summary">{conversationTitle(c.summary)}</span>
                <span className="agent-history-time">{new Date(c.timestamp * 1000).toLocaleDateString()}</span>
                <button
                  type="button"
                  className="agent-history-delete"
                  aria-label="Delete conversation"
                  onClick={(e) => void handleDeleteConversation(c.id, e)}
                >
                  <X size={14} />
                </button>
              </div>
            ))
          )}
        </div>
      )}

      {showContextPicker && (
        <div className="context-picker">
          <div className="context-picker-header">
            <span className="context-picker-title">Context notes</span>
            <IconButton
              label="Close"
              size="sm"
              icon={<X size={14} />}
              onClick={() => setShowContextPicker(false)}
              tooltip={false}
            />
          </div>
          <div className="context-picker-search">
            <input
              type="text"
              placeholder="Filter notes…"
              value={contextSearch}
              onChange={(e) => setContextSearch(e.target.value)}
              className="settings-input context-picker-filter"
              autoFocus
            />
          </div>
          <div className="context-picker-list">
            <div
              className={`context-picker-row ${allNotesInContext ? "context-picker-selected" : ""}`}
              onClick={resetContextToAll}
            >
              <Check size={14} className="context-check" />
              <span className="context-picker-all-label">All notes ({vaultNotes.length})</span>
            </div>
            {filteredContextNotes.map((note) => {
              const isSelected = allNotesInContext || contextNotes.has(note.path);
              return (
                <div
                  key={note.path}
                  className={`context-picker-row ${isSelected ? "context-picker-selected" : ""}`}
                  onClick={() => toggleContextNote(note.path)}
                >
                  <span className="context-check-wrapper">
                    {isSelected && <Check size={14} className="context-check" />}
                  </span>
                  <FileText size={14} className="context-note-icon" />
                  <span className="context-note-name">{note.name.replace(/\.md$/i, "")}</span>
                </div>
              );
            })}
          </div>
        </div>
      )}

      <div className="agent-output" ref={scrollRef}>
        {showPlaceholder && (
          <div className="agent-placeholder">
            <AgentOrb size={56} />
            <p className="agent-placeholder-title">What can I do for you?</p>
            <p className="agent-placeholder-hint">I know your notes, tasks and calendar, and I can change them when you ask.</p>
            <div className="agent-ideas">
              {IDEAS.map((idea) => (
                <button key={idea} type="button" onClick={() => void handleSubmit(idea)}>
                  {idea}
                </button>
              ))}
            </div>
          </div>
        )}
        {session.compaction && (
          <CompactionCard
            compaction={session.compaction}
            showEarlier={showEarlier}
            onToggleEarlier={() => setShowEarlier((v) => !v)}
          />
        )}
        {showEarlier && earlierMessages.length > 0 && (
          <div className="intel-earlier" aria-label="Summarised messages">
            {earlierMessages.map((msg, i) => (
              <ChatMessageRow key={`e${i}`} role={msg.role} content={msg.content} />
            ))}
          </div>
        )}
        {windowMessages.map((msg, i) => (
          <ChatMessageRow key={compactedCount + i} role={msg.role} content={msg.content} sources={msg.sources} />
        ))}
        {pendingPrompt && <ChatMessageRow role="user" content={pendingPrompt} />}
        {busy && (
          <div className="chat-msg chat-msg-assistant">
            <div className="chat-msg-content">
              {streamed ? (
                <span className="agent-stream">
                  {streamed}
                  <span className="stream-cursor" />
                </span>
              ) : (
                <span className="chat-typing" aria-label="Assistant is typing">
                  <span />
                  <span />
                  <span />
                </span>
              )}
            </div>
          </div>
        )}
      </div>

      <ActionRunList runs={runs} onClear={() => useIntelStore.getState().clearRuns()} />

      {error && <div className="agent-error ui-notice ui-notice-danger">{error}</div>}

      {slash && (
        <div className="slash-menu" role="listbox" aria-label="Model picker">
          <div className="slash-menu-header">
            Models · {provider === "ollama" ? "Ollama" : "OpenRouter"}
            {health?.openrouter_configured === false && provider === "openrouter" && " (no key)"}
          </div>
          <div className="slash-menu-list">
            {slashMatches.length === 0 && <div className="slash-menu-empty">No matching models</div>}
            {slashMatches.map((model, i) => (
              <div
                key={model}
                role="option"
                aria-selected={i === slashIndex}
                className={`slash-menu-item${i === slashIndex ? " slash-menu-active" : ""}${
                  model === currentModel ? " slash-menu-current" : ""
                }`}
                onMouseEnter={() => setSlashIndex(i)}
                onClick={() => applySlashModel(model)}
              >
                {model}
                {model === currentModel && <span className="slash-menu-check">current</span>}
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="agent-input-row">
        <textarea
          className="agent-input"
          placeholder="Ask or tell me what to do…"
          aria-label="Message the agent"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (slash && slashMatches.length > 0) {
              if (e.key === "ArrowDown") {
                e.preventDefault();
                setSlashIndex((i) => (i + 1) % slashMatches.length);
                return;
              }
              if (e.key === "ArrowUp") {
                e.preventDefault();
                setSlashIndex((i) => (i - 1 + slashMatches.length) % slashMatches.length);
                return;
              }
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                applySlashModel(slashMatches[slashIndex] ?? currentModel);
                return;
              }
              if (e.key === "Escape") {
                e.preventDefault();
                setInput("");
                return;
              }
            }
            if (e.key === "Escape" && busy) {
              e.preventDefault();
              stop();
              return;
            }
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              void handleSubmit();
            }
          }}
          rows={2}
        />
        <div className="agent-actions">
          <EngineMenu
            provider={provider}
            onProvider={setProvider}
            model={currentModel}
            models={providerModels}
            onModel={handleModelChange}
            ready={provider === "ollama" ? !!health?.ollama_online : !!health?.openrouter_configured}
            actsReliably={supportsAgentActions(currentModel, provider)}
            tokens={windowTokens}
            threshold={settings.compact_threshold_tokens}
            autoCompact={settings.auto_compact}
            compacting={compacting}
            onCompact={compactable ? () => void runCompaction(false) : undefined}
          />
          <button
            type="button"
            className={cx("agent-chip", showContextPicker && "is-active")}
            onClick={() => setShowContextPicker((v) => !v)}
            title="Which notes the agent starts from"
            aria-expanded={showContextPicker}
          >
            <Layers size={12} aria-hidden="true" />
            <span className="agent-chip-text">{allNotesInContext ? "All notes" : `${activeContextPaths.length} notes`}</span>
          </button>
          <RelatedContextChip />
          <span className="agent-actions-gap" />
          {savableContent && !busy && (
            <IconButton label="Keep the last answer" size="sm" icon={<Bookmark size={14} />} onClick={() => void handleSave()} />
          )}
          {busy ? (
            <button type="button" className="agent-send" onClick={stop} aria-label="Stop" title="Stop (Esc)">
              <Square size={12} fill="currentColor" />
            </button>
          ) : (
            <button
              type="button"
              className="agent-send"
              onClick={() => void handleSubmit()}
              disabled={!input.trim()}
              aria-label="Send"
              title="Send (Enter)"
            >
              <ArrowUp size={16} strokeWidth={2.4} />
            </button>
          )}
        </div>
      </div>

      <ApprovalModal />
    </div>
  );
}
