import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { ArrowDown, Bookmark, Copy, History, Maximize2, Minimize2, RotateCcw, SquarePen, X } from "lucide-react";
import { Button, IconButton, cx, toast } from "../../ui";
import { AgentOrb } from "../../shell/AgentOrb";
import { useShellStore } from "../../shell/shellStore";
import { providerProblem, providerReady } from "../../lib/aiProviders";
import { ask, spokenText } from "../../lib/intel/chat";
import { screenItems, type ScreenItem } from "../../lib/intel/screen";
import { useIdeStore } from "../../lib/ideStore";
import { createAetherNote, getAetherNotes, getRecentConversations, isDesktopRuntime } from "../../lib/ipc";
import { activeMessages, useIntelStore, type ChatMessage } from "../../lib/intelStore";
import { useAetherStore } from "../../lib/store";
import { CompactionCard } from "../intel/CompactionCard";
import { MarkdownRenderer } from "../MarkdownRenderer";
import { Answer } from "./Answer";
import { Composer } from "./Composer";
import { ConversationList } from "./ConversationList";
import { EmptyState } from "./EmptyState";
import { NotePicker } from "./NotePicker";

/** What is on the screen, kept up to date while the panel is open. */
function useScreen(): ScreenItem[] {
  const hidden = useIntelStore((s) => s.hiddenScreen);
  const [items, setItems] = useState<ScreenItem[]>(screenItems);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const update = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        const next = screenItems();
        setItems((old) => (old.length === next.length && old.every((o, i) => o.kind === next[i].kind && o.label === next[i].label) ? old : next));
      }, 150);
    };
    update();
    const stops = [useAetherStore.subscribe(update), useIdeStore.subscribe(update)];
    document.addEventListener("selectionchange", update);
    return () => {
      clearTimeout(timer);
      stops.forEach((stop) => stop());
      document.removeEventListener("selectionchange", update);
    };
  }, []);
  return items.filter((i) => !hidden.includes(i.kind));
}

function Question({ text }: { text: string }) {
  return (
    <div className="agent-question">
      <MarkdownRenderer content={text} />
    </div>
  );
}

function copy(message: ChatMessage) {
  void navigator.clipboard.writeText(spokenText(message.content)).then(
    () => toast.success("Answer copied"),
    () => toast.error("Could not copy")
  );
}

async function keep(message: ChatMessage, question: string) {
  try {
    await createAetherNote(`Agent answer — ${new Date().toLocaleString()}`, spokenText(message.content), question, message.sources ?? []);
    useAetherStore.getState().setAetherNotes(await getAetherNotes());
    toast.success("Answer kept", { description: "Notes → More → Saved answers" });
  } catch (e) {
    toast.error("Could not keep the answer", { description: e instanceof Error ? e.message : String(e) });
  }
}

/** The agent beside your work. */
export function AgentPanel({ width }: { width?: number }) {
  const busy = useAetherStore((s) => s.busy);
  const provider = useAetherStore((s) => s.provider);
  const health = useAetherStore((s) => s.health);
  const setChatOpen = useAetherStore((s) => s.setChatOpen);
  const setConversations = useAetherStore((s) => s.setConversations);
  const { session, live, failed, compacting, approvals, settingsLoaded } = useIntelStore();
  const screen = useScreen();
  const [list, setList] = useState<"history" | "notes" | null>(null);
  const [wide, setWide] = useState(false);
  const [showEarlier, setShowEarlier] = useState(false);
  const transcript = useRef<HTMLDivElement>(null);
  /** Follow the answer only while the reader is at its end. */
  const following = useRef(true);
  const [behind, setBehind] = useState(false);

  const compacted = session.compaction?.compactedCount ?? 0;
  const shown = activeMessages(session);
  const problem = health && !providerReady(provider, health) ? providerProblem(provider) : null;

  useEffect(() => {
    void getRecentConversations(20).then(setConversations).catch(() => {});
  }, [setConversations]);
  useEffect(() => {
    if (!settingsLoaded && isDesktopRuntime()) void useIntelStore.getState().loadSettings().catch(() => {});
  }, [settingsLoaded]);

  const toEnd = useCallback(() => {
    const el = transcript.current;
    if (el) el.scrollTop = el.scrollHeight;
    following.current = true;
    setBehind(false);
  }, []);
  useLayoutEffect(() => {
    if (following.current) toEnd();
    else setBehind(true);
  }, [live?.writing, live?.parts.length, session.messages.length, approvals.length, failed, toEnd]);
  // A new question is always shown.
  useLayoutEffect(toEnd, [live?.prompt, toEnd]);

  const onScroll = () => {
    const el = transcript.current;
    if (!el) return;
    following.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
    if (following.current) setBehind(false);
  };

  const answerActions = (message: ChatMessage, index: number): ReactNode => {
    if (busy) return undefined;
    const question = shown.slice(0, index).reverse().find((m) => m.role === "user")?.content ?? "";
    return (
      <div className="chat-msg-actions">
        <IconButton label="Copy answer" size="sm" icon={<Copy size={13} />} onClick={() => copy(message)} />
        <IconButton label="Keep answer" size="sm" icon={<Bookmark size={13} />} onClick={() => void keep(message, question)} />
        {index === shown.length - 1 && question && <IconButton label="Ask again" size="sm" icon={<RotateCcw size={13} />} onClick={() => void ask(question)} />}
      </div>
    );
  };

  const status = approvals.length > 0 ? "Needs your OK" : live ? "Working" : compacting ? "Shortening…" : "";
  const empty = session.messages.length === 0 && !live && !failed;
  const underWay: ChatMessage[] = live ? [{ role: "user", content: live.prompt }, { role: "assistant", content: "", parts: live.parts }] : [];
  return (
    <div
      className={cx("agent-chat", wide && "is-wide")}
      style={wide ? undefined : { width, minWidth: width }}
      onKeyDown={(e) => {
        if (e.key !== "Escape" || e.defaultPrevented || !list) return;
        e.preventDefault();
        setList(null);
      }}
    >
      <div className="agent-header">
        <AgentOrb size={20} active={!!live || compacting} />
        <span className="agent-title">Agent</span>
        <span className="agent-status" role="status">
          {status}
        </span>
        <span className="agent-header-actions">
          <IconButton label="Past conversations" active={list === "history"} icon={<History size={16} />} onClick={() => setList(list === "history" ? null : "history")} tooltipPlacement="bottom" />
          <IconButton
            label="New chat"
            icon={<SquarePen size={16} />}
            disabled={busy}
            tooltipPlacement="bottom"
            onClick={() => {
              useIntelStore.getState().resetSession();
              setShowEarlier(false);
              setList(null);
            }}
          />
          <IconButton label={wide ? "Smaller" : "Larger"} icon={wide ? <Minimize2 size={15} /> : <Maximize2 size={15} />} onClick={() => setWide(!wide)} tooltipPlacement="bottom" />
          <IconButton label="Close" shortcut="mod+j" icon={<X size={16} />} onClick={() => setChatOpen(false)} tooltipPlacement="bottom" />
        </span>
      </div>

      {list === "history" && (
        <ConversationList
          onOpen={() => {
            setShowEarlier(false);
            setList(null);
          }}
        />
      )}
      {list === "notes" && <NotePicker onClose={() => setList(null)} />}

      <div className="agent-output" ref={transcript} onScroll={onScroll}>
        {empty && <EmptyState screen={screen} problem={problem} />}
        {session.compaction && <CompactionCard compaction={session.compaction} showEarlier={showEarlier} onToggleEarlier={() => setShowEarlier((v) => !v)} />}
        {showEarlier &&
          session.messages.slice(0, compacted).map((m, i) => (m.role === "user" ? <Question key={`e${i}`} text={m.content} /> : <Answer key={`e${i}`} message={m} />))}
        {/* The answer under way keeps its place in the list, so nothing jumps when it is finished. */}
        {[...shown, ...underWay].map((m, i) =>
          m.role === "user" ? (
            <Question key={compacted + i} text={m.content} />
          ) : (
            <Answer key={compacted + i} message={m} writing={i < shown.length ? undefined : live?.writing} actions={i < shown.length ? answerActions(m, i) : undefined} />
          )
        )}
        {failed && !live && (
          <>
            <Question text={failed.prompt} />
            <div className="agent-failed" role="alert">
              <p>{failed.error}</p>
              <Button size="sm" variant="primary" onClick={() => void ask(failed.prompt)}>
                Try again
              </Button>
              <Button size="sm" variant="ghost" onClick={() => useShellStore.getState().openSettings("ai")}>
                Models
              </Button>
            </div>
          </>
        )}
      </div>
      {behind && (
        <button type="button" className="agent-to-end" onClick={toEnd}>
          <ArrowDown size={12} aria-hidden="true" /> Latest
        </button>
      )}

      <Composer screen={screen} notesOpen={list === "notes"} onNotes={() => setList(list === "notes" ? null : "notes")} />
    </div>
  );
}
