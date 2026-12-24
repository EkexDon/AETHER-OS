import { memo, useMemo, useState, type ReactNode } from "react";
import { Check, ChevronRight } from "lucide-react";
import { savedParts } from "../../lib/intel/chat";
import { readsBack } from "../../lib/intel/tools";
import type { TurnPart } from "../../lib/intel/agentLoop";
import { useIntelStore, type ActionRun, type ChatMessage } from "../../lib/intelStore";
import { stripActionBlocks } from "../../lib/agentActions";
import { MarkdownRenderer } from "../MarkdownRenderer";
import { AnswerSources } from "../intel/AnswerSources";
import { RunLine } from "./RunLine";

/** More looks in a row than this become one line. */
const LOOKS_SHOWN = 2;

const Said = memo(function Said({ text }: { text: string }) {
  return <MarkdownRenderer content={text} />;
});

/** Several looks in a row, folded into one line once they are over. */
function Looks({ children, count }: { children: ReactNode; count: number }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="agent-looks">
      <div className="agent-step">
        <button type="button" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
          <ChevronRight size={12} aria-hidden="true" className={open ? "is-open" : undefined} />
          <span>Looked at {count} things</span>
        </button>
      </div>
      {open && children}
    </div>
  );
}

const isLook = (run: ActionRun | undefined) => run?.status === "done" && readsBack(run.action.action) && !run.output;

/** What was said and done, in order. */
function Parts({ parts, live }: { parts: TurnPart[]; live: boolean }) {
  const runs = useIntelStore((s) => s.runs);
  const byId = useMemo(() => new Map(runs.map((r) => [r.id, r])), [runs]);
  const out: ReactNode[] = [];
  for (let i = 0; i < parts.length; ) {
    const part = parts[i];
    if (part.kind === "text") {
      out.push(<Said key={i} text={part.text} />);
      i++;
      continue;
    }
    let end = i;
    const at = (n: number) => {
      const p = parts[n];
      return p?.kind === "run" ? byId.get(p.runId) : undefined;
    };
    while (isLook(at(end))) end++;
    // While it works the lines stay, so one can follow along.
    if (!live && end - i > LOOKS_SHOWN) {
      const looks = parts.slice(i, end).flatMap((_, n) => at(i + n) ?? []);
      out.push(
        <Looks key={i} count={looks.length}>
          {looks.map((run) => (
            <RunLine key={run.id} run={run} />
          ))}
        </Looks>
      );
      i = end;
      continue;
    }
    const run = byId.get(part.runId);
    if (run) out.push(<RunLine key={run.id} run={run} />);
    i++;
  }
  return <>{out}</>;
}

/** An answer read back from an earlier session. */
function Saved({ content }: { content: string }) {
  const parts = useMemo(() => savedParts(stripActionBlocks(content) || content), [content]);
  return (
    <>
      {parts.map((part, i) =>
        "text" in part ? (
          <Said key={i} text={part.text} />
        ) : (
          part.steps.map((step, n) => (
            <div key={`${i}-${n}`} className="agent-step">
              <Check size={12} aria-hidden="true" />
              <span>{step}</span>
            </div>
          ))
        )
      )}
    </>
  );
}

/** An answer; `writing` is the text of one that is still under way. */
export function Answer({ message, actions, writing }: { message: ChatMessage; actions?: ReactNode; writing?: string }) {
  const live = writing !== undefined;
  const waiting = useIntelStore((s) => s.approvals.length > 0);
  return (
    <div className="agent-answer" aria-busy={live || undefined}>
      {message.parts ? <Parts parts={message.parts} live={live} /> : <Saved content={message.content} />}
      {writing && (
        <span className="agent-stream">
          {writing}
          <span className="stream-cursor" />
        </span>
      )}
      {live && !writing && !waiting && (
        <span className="chat-typing" aria-hidden="true">
          <span />
          <span />
          <span />
        </span>
      )}
      {message.ended === "stopped" && <p className="agent-ended">You stopped this.</p>}
      {message.ended === "error" && <p className="agent-ended">It ended early: {message.error}</p>}
      {message.sources && message.sources.length > 0 && <AnswerSources paths={message.sources} />}
      {actions}
    </div>
  );
}
