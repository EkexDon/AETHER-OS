import { useState } from "react";
import { Ban, Check, ChevronRight, RotateCcw, SquareTerminal, X } from "lucide-react";
import { Spinner, cx, toast } from "../../ui";
import { describeAction, doingAction } from "../../lib/agentActions";
import { splitTruncation } from "../../lib/intel/commandOutput";
import { readsBack } from "../../lib/intel/tools";
import { useIntelStore, type ActionRun } from "../../lib/intelStore";
import type { CommandOutput } from "../../types";
import { ApprovalCard } from "./ApprovalCard";

const MAX_DETAIL = 1_500;

/** Expandable output of a command. */
export function CommandOutputBlock({ output, defaultOpen = false }: { output: CommandOutput; defaultOpen?: boolean }) {
  const [open, setOpen] = useState(defaultOpen);
  const status = output.timed_out ? "timed out" : output.exit_code === null ? "killed" : `exit ${output.exit_code}`;
  const stdout = splitTruncation(output.stdout);
  const stderr = splitTruncation(output.stderr);
  const marker = stdout.marker ?? stderr.marker ?? (output.truncated ? "output truncated at 64 KiB" : null);
  return (
    <>
      <button type="button" className="intel-output-toggle" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        <ChevronRight size={14} style={{ transform: open ? "rotate(90deg)" : undefined }} aria-hidden="true" />
        <SquareTerminal size={14} aria-hidden="true" />
        Output · {status} · {output.duration_ms} ms{marker ? " · truncated" : ""}
      </button>
      {open && (
        <pre className="intel-terminal" aria-label="Command output">
          <span className="intel-terminal-prompt">
            {output.cwd} $ {output.command}
            {"\n"}
          </span>
          {stdout.text}
          {stderr.text && <span className="intel-terminal-stderr">{stderr.text}</span>}
          {!stdout.text && !stderr.text && <span className="intel-terminal-meta">(no output){"\n"}</span>}
          {marker && (
            <span className="intel-terminal-truncated" role="note">
              {"\n"}— {marker.charAt(0).toUpperCase() + marker.slice(1)}. The full output was not kept. —
            </span>
          )}
        </pre>
      )}
    </>
  );
}

const undo = (run: ActionRun) =>
  void useIntelStore
    .getState()
    .undoRun(run.id)
    .catch((e: unknown) => toast.error("This cannot be taken back", { description: e instanceof Error ? e.message : String(e) }));

/** Something the agent did: a quiet line for a look, a small card for a result. */
export function RunLine({ run }: { run: ActionRun }) {
  const [open, setOpen] = useState(false);
  if (run.status === "awaiting") return <ApprovalCard run={run} />;
  if (run.status === "queued" || run.status === "running") {
    return (
      <div className="agent-step is-running">
        <Spinner size={12} label="Working" />
        <span>{doingAction(run.action)}</span>
      </div>
    );
  }
  if (run.status === "denied") {
    return (
      <div className="agent-step">
        <Ban size={12} aria-hidden="true" />
        <span>Not done: {describeAction(run.action)}</span>
      </div>
    );
  }
  const failed = run.status === "error";
  const looked = readsBack(run.action.action) && !run.output;
  if (failed || looked) {
    const detail = failed ? run.message : run.data;
    return (
      <div className={cx("agent-step", failed && "is-failed")}>
        <button type="button" aria-expanded={open} disabled={!detail} onClick={() => setOpen((v) => !v)}>
          {failed ? <X size={12} aria-hidden="true" /> : <Check size={12} aria-hidden="true" />}
          <span>{failed ? `Did not work: ${describeAction(run.action)}` : run.message}</span>
        </button>
        {open && detail && <pre className="agent-step-detail">{detail.length > MAX_DETAIL ? `${detail.slice(0, MAX_DETAIL)}…` : detail}</pre>}
      </div>
    );
  }
  const undone = run.status === "undone";
  return (
    <div className={cx("agent-result", undone && "is-undone")}>
      <div className="agent-result-line">
        {undone ? <RotateCcw size={14} aria-hidden="true" /> : <Check size={14} aria-hidden="true" />}
        <span className="agent-result-text">{undone ? `Taken back: ${run.message}` : run.message}</span>
        {!undone && run.open && (
          <button type="button" className="agent-result-action" onClick={run.open}>
            Open
          </button>
        )}
        {!undone && run.undo && (
          <button type="button" className="agent-result-action" onClick={() => undo(run)}>
            Undo
          </button>
        )}
      </div>
      {run.output && <CommandOutputBlock output={run.output} />}
    </div>
  );
}
