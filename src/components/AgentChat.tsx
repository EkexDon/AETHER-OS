import React, { useState, useEffect, useRef, useMemo, useCallback } from "react";
import { Archive, ArrowUp, Bookmark, Check, Copy, FileText, History, Layers, RotateCcw, Square, SquarePen, X } from "lucide-react";
import { Button, IconButton, confirmAction, cx, useToast } from "../ui";
import { useShellStore } from "../shell/shellStore";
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
const ChatMessageRow = React.memo(function ChatMessageRow({ role, content, sources, actions }: ChatMessage & { actions?: React.ReactNode }) {
  return (
    <div className={`chat-msg chat-msg-${role}`}>
      <div className="chat-msg-content">
        {role === "assistant" ? <MarkdownRenderer content={stripActionBlocks(content) || content} /> : content}
        {sources && sources.length > 0 && <AnswerSources paths={sources} />}
        {actions}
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
  const [historySearch, setHistorySearch] = useState("");
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const draft = useIntelStore((s) => s.draft);
  const selectedNotePath = useAetherStore((s) => s.selectedNotePath);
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

  // A question handed over from the launcher or Search.
  useEffect(() => {
    if (draft === null) return;
    setInput(draft);
    useIntelStore.getState().setDraft(null);
    inputRef.current?.focus();
  }, [draft]);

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
        if (auto) toast.error("Could not shorten the conversation automatically", { description: message });
        else toast.error("Could not shorten the conversation", { description: message });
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

  const handleDeleteConversation = async (id: string, title: string) => {
    if (!(await confirmAction({ title: `Delete “${title}”?`, description: "This conversation cannot be brought back.", action: "Delete", danger: true }))) return;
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

  /** The question a given answer replied to. */
  const questionOf = (index: number) =>
    session.messages
      .slice(0, index)
      .reverse()
      .find((m) => m.role === "user")?.content ?? "";

  const copyAnswer = (content: string) => {
    void navigator.clipboard.writeText(stripActionBlocks(content) || content).then(
      () => toast.success("Answer copied"),
      () => toast.error("Could not copy")
    );
  };

  const saveAnswer = async (content: string, question: string) => {
    try {
      const title = `Agent answer — ${new Date().toLocaleString()}`;
      await createAetherNote(title, stripActionBlocks(content) || content, question, useAetherStore.getState().agentContext);
      setAetherNotes(await getAetherNotes());
      toast.success("Answer kept", { description: "Notes → More → Saved answers" });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const answerActions = (index: number) => {
    const message = session.messages[index];
    if (message?.role !== "assistant") return undefined;
    const question = questionOf(index);
    return (
      <div className="chat-msg-actions">
        <IconButton label="Copy answer" size="sm" icon={<Copy size={13} />} onClick={() => copyAnswer(message.content)} />
        <IconButton label="Keep answer" size="sm" icon={<Bookmark size={13} />} onClick={() => void saveAnswer(message.content, question)} />
        {index === session.messages.length - 1 && question && (
          <IconButton label="Ask again" size="sm" icon={<RotateCcw size={13} />} disabled={busy} onClick={() => void handleSubmit(question)} />
        )}
      </div>
    );
  };

  const streamed = useMemo(() => (busy ? streamingText(agentOutput) : ""), [busy, agentOutput]);
  const showPlaceholder = session.messages.length === 0 && !agentOutput && !busy;
  const noModel = !!health && (provider === "ollama" ? !health.ollama_online : !health.openrouter_configured);
  const visibleConversations = conversations.filter((c) => conversationTitle(c.summary).toLowerCase().includes(historySearch.trim().toLowerCase()));

  /** Escape closes the topmost list of the panel and returns to the input. */
  const onPanelKeyDown = (e: React.KeyboardEvent) => {
    if (e.key !== "Escape" || e.defaultPrevented || !(showHistory || showContextPicker)) return;
    e.preventDefault();
    setShowHistory(false);
    setShowContextPicker(false);
    inputRef.current?.focus();
  };

  return (
    <div className="agent-chat" style={{ width, minWidth: width }} onKeyDown={onPanelKeyDown}>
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
          {conversations.length > 6 && (
            <input
              type="text"
              className="settings-input agent-history-filter"
              placeholder="Find a conversation…"
              aria-label="Find a conversation"
              value={historySearch}
              onChange={(e) => setHistorySearch(e.target.value)}
              autoFocus
            />
          )}
          {visibleConversations.length === 0 ? (
            <div className="agent-history-empty">{conversations.length === 0 ? "No past conversations" : "No conversation matches"}</div>
          ) : (
            visibleConversations.map((c) => (
              <div
                key={c.id}
                className={cx("agent-history-item", c.id === session.conversationId && "is-active")}
                title={isCompactionSummary(c.summary) ? "Shortened conversation" : undefined}
              >
                {isCompactionSummary(c.summary) && <Archive size={14} className="context-note-icon" aria-hidden="true" />}
                <button type="button" className="agent-history-open" onClick={() => loadConversation(c.id)}>
                  <span className="agent-history-summary">{conversationTitle(c.summary)}</span>
                  <span className="agent-history-time">{new Date(c.timestamp * 1000).toLocaleDateString()}</span>
                </button>
                <button
                  type="button"
                  className="agent-history-delete"
                  aria-label="Delete conversation"
                  onClick={() => void handleDeleteConversation(c.id, conversationTitle(c.summary))}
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
            {selectedNotePath && (
              <button
                type="button"
                className="context-picker-row context-picker-open-note"
                onClick={() => {
                  useAetherStore.setState({ contextNotes: new Set([selectedNotePath]), allNotesInContext: false });
                  setShowContextPicker(false);
                  inputRef.current?.focus();
                }}
              >
                <FileText size={14} className="context-note-icon" />
                <span className="context-note-name">Only the open note</span>
              </button>
            )}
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
            {noModel && (
              <div className="agent-setup" role="status">
                <span>{provider === "ollama" ? "No local model is running yet." : "No cloud key is saved yet."}</span>
                <Button size="sm" variant="secondary" onClick={() => useShellStore.getState().openSettings("ai")}>
                  Set up a model
                </Button>
              </div>
            )}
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
          <ChatMessageRow
            key={compactedCount + i}
            role={msg.role}
            content={msg.content}
            sources={msg.sources}
            actions={busy ? undefined : answerActions(compactedCount + i)}
          />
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
          ref={inputRef}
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
