/**
 * One request to the agent, from the question to the finished work.
 *
 * The model writes a message, the app runs the tools it asks for and hands
 * the results back, until nothing is left to do. Models with real tool calls
 * (Claude) send them apart from their text; others write them into it as
 * ```action blocks. Both end up in the same place here.
 *
 * Knows nothing about the chat panel: a routine runs through it as well.
 */
import type { AgentAction, ConversationContext, StepReply, StepRequest, ToolResult, Transcript } from "../../types";
import { parseActionBlocks, streamingText, stripActionBlocks } from "../agentActions";
import { agentStep, onAgentStream, stopAgentStep } from "../ipc";
import { useIntelStore, type ActionRun } from "../intelStore";
import type { AiProvider } from "../store";
import { recordDenied, runAgentAction } from "./executeAction";
import { approvalRisk, type Trust } from "./risk";
import { nameOf } from "./run/common";
import { checkCall, readsBack } from "./tools";

/** A piece of an answer: something said, or something done. */
export type TurnPart = { kind: "text"; text: string } | { kind: "run"; runId: string };

export interface TurnInput {
  prompt: string;
  provider: AiProvider;
  model: string;
  maxSteps: number;
  /** Notes the excerpts may come from; empty = all. */
  notePaths?: string[];
  /** What is on the screen, in words. */
  screen?: string | null;
  /** Go on with this conversation … */
  transcript?: Transcript | null;
  /** … or start from this one, also when the other has become too long. */
  conversation?: ConversationContext | null;
  /** Text from outside was read before in this conversation. */
  foreign?: boolean;
  /** Tools that may run without anybody there to ask; others are refused. */
  alone?: boolean;
  /** Called whenever there is more to show. */
  onProgress?: (parts: TurnPart[], writing: string) => void;
}

export interface Turn {
  parts: TurnPart[];
  /** Everything that was said. */
  text: string;
  /** Notes the answer rests on, most relevant first. */
  sources: string[];
  transcript: Transcript | null;
  stopped: boolean;
  /** Why it ended early, when a later step failed. */
  error: string | null;
  foreign: boolean;
}

/** Handle of a running turn. */
export interface RunningTurn {
  id: string;
  stopped: boolean;
}

const LAST_STEP = "This is your last step for this request. Tell the user what you found or did, without another tool.";
/** Tools shorten their results themselves and say so; this is only a net. */
const MAX_RESULT_CHARS = 24_000;

let counter = 0;
export const newTurn = (): RunningTurn => ({ id: `turn-${Date.now().toString(36)}-${counter++}`, stopped: false });

/** Stop a turn: ends the running step and declines what waits for an approval. */
export async function stopTurn(turn: RunningTurn): Promise<void> {
  turn.stopped = true;
  useIntelStore.getState().declineAll();
  await stopAgentStep(turn.id);
}

interface Call {
  id: string;
  name: string;
  action: AgentAction | null;
  problem?: string;
}

/** The tools a message asks for, whichever way it says so. */
function callsOf(reply: StepReply, step: number): Call[] {
  if (reply.native) {
    return reply.calls.map((call) => {
      const checked = checkCall(call.name, call.input);
      return "problem" in checked
        ? { id: call.id, name: call.name, action: null, problem: checked.problem }
        : { id: call.id, name: call.name, action: checked.action };
    });
  }
  const { actions, problems } = parseActionBlocks(reply.text);
  return [
    ...actions.map((action, i) => ({ id: `s${step}-${i}`, name: action.action, action })),
    ...problems.map((problem, i) => ({ id: `s${step}-p${i}`, name: "action", action: null, problem })),
  ];
}

const keyOf = (action: AgentAction) => JSON.stringify(Object.entries(action).sort(([a], [b]) => a.localeCompare(b)));

const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Run the tools of one message. Every call gets a result; looking things up goes side by side. */
async function runCalls(
  calls: Call[],
  turn: RunningTurn,
  trust: Trust,
  input: TurnInput,
  done: Map<string, string>,
  onRun: (run: ActionRun) => void
): Promise<{ results: ToolResult[]; runs: ActionRun[] }> {
  const store = useIntelStore.getState();
  const results = new Map<string, ToolResult>();
  const answer = (call: Call, content: string, is_error = false) =>
    results.set(call.id, { id: call.id, name: call.name, content: content.slice(0, MAX_RESULT_CHARS), is_error });

  const planned: { call: Call; run: ActionRun; decision: Promise<"approved" | "denied"> | null }[] = [];
  for (const call of calls) {
    if (!call.action) {
      answer(call, call.problem ?? "Not run.", true);
      continue;
    }
    const key = keyOf(call.action);
    if (done.has(key) || planned.some((p) => keyOf(p.run.action) === key)) {
      answer(call, `You did this already. ${done.get(key) ?? ""}`.trim());
      continue;
    }
    const risk = approvalRisk(call.action, trust);
    if (input.alone && (risk !== "safe" || !readsBack(call.name))) {
      answer(call, "Not possible in a routine: nobody is there to approve it. Only look things up.", true);
      continue;
    }
    const run = store.addRun(call.action, risk);
    onRun(run);
    const asks = risk !== "safe" && !useIntelStore.getState().isAllowed(call.action);
    planned.push({ call, run, decision: asks ? store.askApproval(run) : null });
  }

  const execute = async ({ call, run, decision }: (typeof planned)[number]) => {
    const update = useIntelStore.getState().updateRun;
    if (decision && (await decision) === "denied") {
      update(run.id, { status: "denied" });
      recordDenied(run.action);
      answer(call, "The user declined this. Do not try to reach the same in another way.", true);
      return;
    }
    if (turn.stopped) {
      update(run.id, { status: "denied" });
      return; // Rust answers it with "not run".
    }
    update(run.id, { status: "running" });
    try {
      const outcome = await runAgentAction(run.action);
      update(run.id, { status: "done", ...outcome });
      if (outcome.foreign) trust.foreign = true;
      const text = outcome.data ?? outcome.message;
      answer(call, text);
      // After a change, looking again is not a repetition.
      if (!readsBack(call.name)) done.clear();
      done.set(keyOf(run.action), readsBack(call.name) ? "See the result above." : outcome.message);
    } catch (e) {
      update(run.id, { status: "error", message: messageOf(e) });
      answer(call, `Failed: ${messageOf(e)}`, true);
    }
  };

  // Neighbouring lookups at the same time, everything else in order.
  for (let i = 0; i < planned.length; ) {
    let end = i + 1;
    const free = (p: (typeof planned)[number]) => !p.decision && readsBack(p.call.name) && p.run.risk === "safe";
    if (free(planned[i])) while (end < planned.length && free(planned[end])) end++;
    await Promise.all(planned.slice(i, end).map(execute));
    i = end;
  }
  const byId = new Map(useIntelStore.getState().runs.map((r) => [r.id, r]));
  return {
    results: calls.flatMap((call) => results.get(call.id) ?? []),
    runs: planned.map((p) => byId.get(p.run.id) ?? p.run),
  };
}

/** Ask, run tools, go on … until the work is done. */
export async function runAgentTurn(input: TurnInput, turn: RunningTurn = newTurn()): Promise<Turn> {
  const { provider, model, maxSteps } = input;
  const trust: Trust = { userText: input.prompt, foreign: input.foreign ?? false };
  const parts: TurnPart[] = [];
  /** Notes that were read, and notes that were sent along. */
  const read = new Set<string>();
  const offered = new Set<string>();
  const done = new Map<string, string>();
  let writing = "";
  let transcript = input.transcript ?? null;
  let error: string | null = null;
  const show = () => input.onProgress?.([...parts], streamingText(writing));
  const say = (text: string) => {
    if (text.trim()) parts.push({ kind: "text", text: text.trim() });
  };

  let request: StepRequest = {
    turn: turn.id,
    provider,
    model,
    transcript,
    results: [],
    note: null,
    question: {
      text: input.prompt,
      note_paths: input.notePaths ?? [],
      screen: input.screen ?? null,
      conversation: input.conversation ?? null,
    },
  };
  const unlisten = await onAgentStream((piece) => {
    if (piece.turn !== turn.id) return;
    writing += piece.text;
    show();
  });

  try {
    for (let step = 1; step <= Math.max(1, maxSteps); step++) {
      writing = "";
      let reply: StepReply;
      try {
        reply = await agentStep(request);
      } catch (e) {
        // Keep what is there; without anything the caller reports the error.
        say(stripActionBlocks(writing));
        writing = "";
        if (parts.length === 0) throw e;
        error = messageOf(e);
        break;
      }
      writing = "";
      transcript = reply.transcript;
      reply.context_notes.forEach((path) => offered.add(path));
      say(reply.native ? reply.text : stripActionBlocks(reply.text));
      show();
      if (reply.stopped || turn.stopped) {
        turn.stopped = true;
        break;
      }

      const calls = callsOf(reply, step);
      if (calls.length === 0) break;
      const { results, runs } = await runCalls(calls, turn, trust, input, done, (run) => {
        parts.push({ kind: "run", runId: run.id });
        show();
      });
      runs.forEach((run) => run.notes?.forEach((path) => read.add(path)));
      if (turn.stopped) break;

      // A model that writes its calls as text has said what it does; only
      // what it looked up or got wrong needs another round.
      const goOn = reply.native || results.some((r) => r.is_error || readsBack(r.name));
      if (!goOn || step === maxSteps) {
        // The next question should know how this ended.
        transcript = { ...transcript, entries: [...transcript.entries, { kind: "results", items: results, note: null }] };
        if (goOn) say(`I stopped after ${maxSteps} steps. Tell me to go on if something is missing.`);
        break;
      }
      request = { turn: turn.id, provider, model, transcript, results, note: step === maxSteps - 1 ? LAST_STEP : null, question: null };
    }
  } finally {
    unlisten();
  }
  show();
  const text = parts.flatMap((p) => (p.kind === "text" ? [p.text] : [])).join("\n\n");
  // Of the notes that were only sent along, count those the answer names.
  const named = text.toLowerCase();
  const sources = [...read, ...[...offered].filter((path) => !read.has(path) && named.includes(nameOf(path).toLowerCase()))];
  return { parts, text, sources, transcript, stopped: turn.stopped, error, foreign: trust.foreign };
}
