import { useEffect, useMemo, useState } from "react";
import { AlertTriangle } from "lucide-react";
import { Button, Spinner, cx } from "../../ui";
import { describeAction } from "../../lib/agentActions";
import { collapseUnchanged, diffLines } from "../../lib/history/diff";
import { hasHiddenCharacters, revealHidden } from "../../lib/intel/hidden";
import { previewOf, type Preview } from "../../lib/intel/preview";
import { allowDuration, canAlwaysAllow } from "../../lib/intel/risk";
import { describeDays } from "../../lib/intel/routines";
import { useIntelStore, type ActionRun } from "../../lib/intelStore";
import type { AgentAction } from "../../types";

/**
 * Commands, paths and messages are never shortened, and characters that are
 * invisible or change the direction of text are shown as `U+XXXX`, so nothing
 * can hide on the screen.
 */
function Exact({ text }: { text: string }) {
  return (
    <>
      {revealHidden(text).map((part, i) =>
        part.kind === "text" ? (
          part.text
        ) : (
          <span key={i} className="intel-hidden-char" title={part.name}>
            {part.code}
          </span>
        )
      )}
    </>
  );
}

const strings = (value: unknown): string[] =>
  typeof value === "string" ? [value] : value && typeof value === "object" ? Object.values(value).flatMap(strings) : [];

/** Is there anything {@link Exact} would reveal? */
export const actionHasHiddenText = (action: AgentAction): boolean => strings(action).some(hasHiddenCharacters);

/** The word on the button. */
function verb(action: AgentAction): string {
  switch (action.action) {
    case "run_command":
      return "Run";
    case "delete_note":
    case "delete_calendar_event":
      return "Delete";
    case "move_note":
    case "move_files":
      return "Move";
    case "git_push":
      return "Upload";
    case "git_commit":
      return "Commit";
    case "edit_file":
    case "rewrite_note":
      return "Change";
    case "open_url":
      return "Open";
    default:
      return "Allow";
  }
}

/** What is asked. The exact words follow below. */
function title(action: AgentAction): string {
  switch (action.action) {
    case "run_command":
      return "Run this command?";
    case "add_memory_fact":
    case "update_memory":
      return "Remember this?";
    case "add_instruction":
      return "Keep this in mind in every conversation?";
    case "open_url":
      return "Open this address?";
    case "clip_url":
      return "Save this page as a note?";
    case "read_page":
      return "Read this page?";
    default:
      return `${describeAction(action)}?`;
  }
}

/** The exact text the decision is about. */
function essence(action: AgentAction): string | null {
  switch (action.action) {
    case "run_command":
      return action.command;
    case "git_commit":
      return action.message;
    case "add_instruction":
      return action.text;
    case "add_memory_fact":
      return action.fact;
    case "update_memory":
      return action.text ?? null;
    default:
      return null;
  }
}

/** Where it happens, as a plain line. */
function place(action: AgentAction, target: string | null): string | null {
  if (action.action === "run_command") return `in ${target ?? action.cwd ?? "the notes folder"}`;
  if (action.action === "move_note") return `${target ?? action.from} → ${action.to}`;
  if (action.action === "set_routine") return `${describeDays(action.days ?? [])} at ${action.time}`;
  return target;
}

function Change({ before, after }: { before: string | null; after: string }) {
  const segments = useMemo(() => collapseUnchanged(diffLines(before ?? "", after), 2), [before, after]);
  return (
    <div className="agent-diff" tabIndex={0} role="group" aria-label="What changes">
      {segments.map((segment, i) =>
        segment.type === "lines" ? (
          segment.lines.map((line, n) => (
            <div key={`${i}-${n}`} className={cx("agent-diff-line", line.kind !== "equal" && `is-${line.kind}`)}>
              <span aria-hidden="true">{line.kind === "add" ? "+" : line.kind === "remove" ? "−" : " "}</span>
              <span>
                <Exact text={line.text || " "} />
              </span>
            </div>
          ))
        ) : (
          <div key={i} className="agent-diff-gap">
            {segment.lines.length} lines as before
          </div>
        )
      )}
    </div>
  );
}

/** A question of the agent inside the conversation: may I do this? */
export function ApprovalCard({ run }: { run: ActionRun }) {
  const { action } = run;
  const answer = useIntelStore((s) => s.answerApproval);
  const [preview, setPreview] = useState<Preview | null>(null);
  useEffect(() => {
    let gone = false;
    void previewOf(action).then((p) => !gone && setPreview(p));
    return () => {
      gone = true;
    };
  }, [action]);

  const dangerous = run.risk === "dangerous";
  const text = essence(action);
  const where = place(action, preview?.target ?? null);
  return (
    <div className={cx("agent-approval", dangerous && "is-dangerous")} role="group" aria-label={`The agent asks: ${describeAction(action)}`}>
      <p className="agent-approval-title">{title(action)}</p>
      {text && (
        <code className="agent-approval-text">
          <Exact text={text} />
        </code>
      )}
      {where && (
        <p className="agent-approval-place">
          <Exact text={where} />
        </p>
      )}
      {!preview && <Spinner size={14} label="Looking at what this touches" />}
      {preview && preview.details.length > 0 && (
        <ul className="agent-approval-details">
          {preview.details.map((detail, i) => (
            <li key={i}>
              <Exact text={detail} />
            </li>
          ))}
        </ul>
      )}
      {preview?.change && <Change {...preview.change} />}
      {actionHasHiddenText(action) && (
        <p className="agent-approval-warning" role="alert">
          <AlertTriangle size={14} aria-hidden="true" /> It contains invisible characters, shown as U+…. Say no unless you expected them.
        </p>
      )}
      {preview?.warnings.map((warning) => (
        <p key={warning} className="agent-approval-warning" role="alert">
          <AlertTriangle size={14} aria-hidden="true" /> {warning}
        </p>
      ))}
      {preview?.error && <p className="agent-approval-warning">This will probably fail: {preview.error}</p>}
      <div className="agent-approval-actions">
        <Button size="sm" variant="secondary" onClick={() => answer(run.id, "denied")}>
          Don’t
        </Button>
        <Button size="sm" variant={dangerous ? "danger" : "primary"} onClick={() => answer(run.id, "approved")}>
          {verb(action)}
        </Button>
        {canAlwaysAllow(action) && (
          <button type="button" className="agent-approval-always" onClick={() => answer(run.id, "approved", true)}>
            Always {allowDuration(action)}
          </button>
        )}
      </div>
    </div>
  );
}
