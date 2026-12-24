import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowUp, FileText, Globe, Layers, SquareCode, Square, TextSelect, X } from "lucide-react";
import { cx, toast } from "../../ui";
import { PROVIDER_NAMES, listProviderModels, modelLabel, providerReady } from "../../lib/aiProviders";
import { supportsAgentActions } from "../../lib/agentModelSupport";
import { ask, stop } from "../../lib/intel/chat";
import { compactNow } from "../../lib/intel/commands";
import { compactionThreshold } from "../../lib/intel/pipeline";
import type { ScreenItem, ScreenKind } from "../../lib/intel/screen";
import { estimateConversationTokens } from "../../lib/intel/tokens";
import { activeMessages, useIntelStore } from "../../lib/intelStore";
import { filterModels, parseSlashInput } from "../../lib/slash";
import { useAetherStore } from "../../lib/store";
import type { AiProvider } from "../../types";
import { EngineMenu } from "../intel/EngineMenu";

const SCREEN_ICONS: Record<ScreenKind, typeof FileText> = { selection: TextSelect, note: FileText, file: SquareCode, page: Globe };

/** Where one writes to the agent, with what it sees and the model that answers. */
export function Composer({ screen, notesOpen, onNotes }: { screen: ScreenItem[]; notesOpen: boolean; onNotes: () => void }) {
  const { busy, provider, setProvider, modelByProvider, setModelForProvider, health, allNotesInContext, contextNotes } = useAetherStore();
  const { session, settings, compacting, draft, queued, hideFromAgent } = useIntelStore();
  const [input, setInput] = useState("");
  const [modelLists, setModelLists] = useState<Partial<Record<AiProvider, string[]>>>({});
  const [slashIndex, setSlashIndex] = useState(0);
  const field = useRef<HTMLTextAreaElement>(null);

  const model = modelByProvider[provider];
  const ready = providerReady(provider, health);
  const known = modelLists[provider];
  const models = useMemo(() => (known?.length ? known : [model]), [known, model]);
  useEffect(() => {
    // Ollama is asked in any case: it may have started since the last check.
    if (known?.length || (provider !== "ollama" && !ready)) return;
    void listProviderModels(provider)
      .then((list) => setModelLists((lists) => ({ ...lists, [provider]: list })))
      .catch(() => {});
  }, [provider, ready, known]);

  // A question handed over from the launcher, a note or a task.
  useEffect(() => {
    if (draft === null) return;
    setInput(draft);
    useIntelStore.getState().setDraft(null);
    field.current?.focus();
  }, [draft]);
  useEffect(() => field.current?.focus(), []);

  // Grows with the text, up to the height the style allows.
  useEffect(() => {
    const el = field.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, [input]);

  const slash = parseSlashInput(input);
  const matches = useMemo(() => (slash ? filterModels(models, slash.query) : []), [slash, models]);
  useEffect(() => setSlashIndex(0), [slash?.query, provider]);

  const window_ = useMemo(() => activeMessages(session), [session]);
  const tokens = useMemo(() => estimateConversationTokens(session.compaction?.summary, window_), [session.compaction?.summary, window_]);
  const compactable = !busy && !compacting && window_.length > Math.max(1, settings.keep_recent_messages);

  const choose = (name: string) => {
    setModelForProvider(provider, name);
    setInput("");
  };
  const send = () => {
    if (!input.trim() || (busy && queued)) return;
    void ask(input);
    setInput("");
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (slash && matches.length > 0 && ["ArrowDown", "ArrowUp", "Enter", "Escape"].includes(e.key) && !e.shiftKey) {
      e.preventDefault();
      if (e.key === "Enter") choose(matches[slashIndex] ?? model);
      else if (e.key === "Escape") setInput("");
      else setSlashIndex((i) => (i + (e.key === "ArrowDown" ? 1 : -1) + matches.length) % matches.length);
      return;
    }
    if (e.key === "Escape" && busy) {
      e.preventDefault();
      void stop();
    } else if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      send();
    }
  };

  return (
    <>
      {slash && (
        <div className="slash-menu" role="listbox" aria-label="Models">
          <div className="slash-menu-header">
            Models · {PROVIDER_NAMES[provider]}
            {provider !== "ollama" && !!health && !ready && " (no key)"}
          </div>
          <div className="slash-menu-list">
            {matches.length === 0 && <div className="slash-menu-empty">No matching models</div>}
            {matches.map((name, i) => (
              <div
                key={name}
                role="option"
                aria-selected={i === slashIndex}
                className={cx("slash-menu-item", i === slashIndex && "slash-menu-active", name === model && "slash-menu-current")}
                onMouseEnter={() => setSlashIndex(i)}
                onClick={() => choose(name)}
              >
                {modelLabel(name)}
                {name === model && <span className="slash-menu-check">current</span>}
              </div>
            ))}
          </div>
        </div>
      )}
      {queued && (
        <div className="agent-queued">
          <span>Next: {queued}</span>
          <button type="button" aria-label="Do not ask this" onClick={() => useIntelStore.getState().setQueued(null)}>
            <X size={12} />
          </button>
        </div>
      )}
      <div className="agent-input-row">
        {screen.length > 0 && (
          <div className="agent-screen" aria-label="What the agent sees">
            {screen.map((item) => {
              const Icon = SCREEN_ICONS[item.kind];
              return (
                <span key={item.kind} className="agent-screen-chip" title={`The agent sees this: ${item.label}`}>
                  <Icon size={12} aria-hidden="true" />
                  <span>{item.label}</span>
                  <button type="button" aria-label={`Do not show ${item.label} to the agent`} onClick={() => hideFromAgent(item.kind)}>
                    <X size={11} />
                  </button>
                </span>
              );
            })}
          </div>
        )}
        <textarea
          ref={field}
          className="agent-input"
          placeholder={busy ? "Add something for afterwards" : "Ask, or tell me what to do"}
          aria-label="Message the agent"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={onKeyDown}
          rows={1}
        />
        <div className="agent-actions">
          <EngineMenu
            provider={provider}
            onProvider={setProvider}
            model={model}
            models={models}
            onModel={(name) => setModelForProvider(provider, name)}
            ready={ready}
            actsReliably={supportsAgentActions(model, provider)}
            tokens={tokens}
            threshold={compactionThreshold()}
            autoCompact={settings.auto_compact}
            compacting={compacting}
            onCompact={
              compactable
                ? () =>
                    void compactNow().catch((e: unknown) =>
                      toast.error("Could not shorten the conversation", { description: e instanceof Error ? e.message : String(e) })
                    )
                : undefined
            }
          />
          <button type="button" className={cx("agent-chip", notesOpen && "is-active")} onClick={onNotes} title="Which notes the agent starts from" aria-expanded={notesOpen}>
            <Layers size={12} aria-hidden="true" />
            <span className="agent-chip-text">{allNotesInContext ? "All notes" : `${contextNotes.size} notes`}</span>
          </button>
          <span className="agent-actions-gap" />
          {busy && (
            <button type="button" className="agent-send is-stop" onClick={() => void stop()} aria-label="Stop" title="Stop (Esc)">
              <Square size={12} fill="currentColor" />
            </button>
          )}
          {(!busy || input.trim()) && (
            <button
              type="button"
              className="agent-send"
              onClick={send}
              disabled={!input.trim() || (busy && !!queued)}
              aria-label={busy ? "Ask afterwards" : "Send"}
              title={busy ? "Ask when it is done (Enter)" : "Send (Enter)"}
            >
              <ArrowUp size={16} strokeWidth={2.4} />
            </button>
          )}
        </div>
      </div>
    </>
  );
}
