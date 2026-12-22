/**
 * One question to the agent, from prompt to final answer.
 *
 * The model can look things up or act by writing action blocks. After a
 * lookup, a command or a failed action the results go back to the model and
 * it continues, up to `agent_max_steps` model calls. Plain actions that
 * worked end the turn without another call.
 *
 * Streamed chunks are shown by `AgentChat`; the text kept here comes from
 * the command's reply, so an answer survives closing the panel.
 */
import type { AgentAction, AgentStep } from "../../types";
import { parseActionBlocks, stripActionBlocks } from "../agentActions";
import { agentQueryWithConversation, cancelAgentAnswer } from "../ipc";
import { activeMessages, useIntelStore, type ActionRun } from "../intelStore";
import { useAetherStore, type AiProvider } from "../store";
import { processAgentActions } from "./pipeline";

/** Actions whose result the model needs to finish its answer. */
const FOLLOW_UP: ReadonlySet<AgentAction["action"]> = new Set([
  "search_notes",
  "read_note",
  "list_tasks",
  "list_calendar_events",
  "run_command",
]);

const LAST_STEP = "This is your last step for this question. Answer the user now, without another lookup.";

/** The question and the model that answers it. */
export interface AgentTurnInput {
  prompt: string;
  /** Notes the answer may draw on. */
  notePaths: string[];
  model: string;
  provider: AiProvider;
}

/** The finished (or stopped) answer. */
export interface AgentTurn {
  /** All steps joined, action blocks included; empty when nothing arrived. */
  text: string;
  /** Notes the answer rests on, most relevant first. */
  sources: string[];
  /** The user pressed Stop. */
  stopped: boolean;
  /** Why the answer ended early, when a later step failed. */
  error: string | null;
}

let active: { stopped: boolean } | null = null;

/** Stop the running turn: ends the stream and denies waiting approvals. */
export async function stopAgentTurn(): Promise<void> {
  if (!active) return;
  active.stopped = true;
  useIntelStore.getState().denyAll();
  await cancelAgentAnswer();
}

/** Identity of an action, independent of key order. */
function actionKey(action: AgentAction): string {
  return JSON.stringify(Object.entries(action).sort(([a], [b]) => a.localeCompare(b)));
}

/** The results block the model reads before its next step. */
export function formatResults(runs: ActionRun[], problems: string[], repeated: number): string {
  const blocks = runs.map((run) => {
    const { action, ...fields } = run.action;
    const args = JSON.stringify(fields);
    const head = `${action} ${args.length > 200 ? `${args.slice(0, 199)}…` : args}`;
    if (run.status === "denied") return `${head}\n→ The user declined this. Do not try it again.`;
    if (run.status === "error") return `${head}\n→ Failed: ${run.message ?? "unknown error"}`;
    return `${head}\n→ ${run.data ?? run.message ?? "Done"}`;
  });
  blocks.push(...problems.map((p) => `→ Not run: ${p}`));
  if (repeated > 0) blocks.push("→ Actions you already ran for this question were not run again.");
  return blocks.join("\n\n");
}

/** Shown when the model only wrote action blocks. */
function outcomeText(runs: ActionRun[]): string {
  const lines = runs.filter((r) => r.status === "done" && r.message).map((r) => r.message as string);
  if (lines.length > 0) return lines.map((l) => `- ${l}`).join("\n");
  return runs.some((r) => r.status === "denied") ? "Nothing was changed." : "";
}

const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Ask, run tools, ask again … until the answer is complete. */
export async function runAgentTurn(input: AgentTurnInput): Promise<AgentTurn> {
  const turn = { stopped: false };
  active = turn;
  const { session, settings } = useIntelStore.getState();
  const conversation = {
    id: session.conversationId,
    summary: session.compaction?.summary ?? null,
    history: activeMessages(session).map(({ role, content }) => ({ role, content })),
  };
  const maxSteps = Math.max(1, settings.agent_max_steps);
  const texts: string[] = [];
  const steps: AgentStep[] = [];
  const allRuns: ActionRun[] = [];
  const sources = new Set<string>();
  const done = new Map<string, AgentAction["action"]>();
  let error: string | null = null;

  const show = (text: string) => useAetherStore.setState({ agentOutput: text });

  try {
    for (let step = 1; step <= maxSteps; step++) {
      const before = texts.length > 0 ? `${texts.join("\n\n")}\n\n` : "";
      show(before);
      let text: string;
      try {
        const reply = await agentQueryWithConversation(
          input.prompt,
          input.notePaths,
          input.model,
          input.provider,
          conversation,
          steps
        );
        text = reply.text.trim();
        reply.context_notes.forEach((path) => sources.add(path));
        if (reply.cancelled) turn.stopped = true;
      } catch (e) {
        // Keep what already arrived; without any text the caller reports the error.
        const partial = useAetherStore.getState().agentOutput.slice(before.length).trim();
        if (partial) texts.push(partial);
        if (texts.length === 0) throw e;
        error = messageOf(e);
        break;
      }
      if (text) texts.push(text);
      show(texts.join("\n\n"));
      if (turn.stopped) break;

      const { actions, problems } = parseActionBlocks(text);
      const fresh = actions.filter((action, i) => {
        const key = actionKey(action);
        return !done.has(key) && actions.findIndex((other) => actionKey(other) === key) === i;
      });
      if (fresh.length === 0 && problems.length === 0) break;

      const runs = await processAgentActions(fresh, input.prompt);
      allRuns.push(...runs);
      runs.forEach((run) => run.notes?.forEach((path) => sources.add(path)));
      if (turn.stopped) break;

      // After a change, looking again is not a repetition.
      if (runs.some((run) => run.status === "done" && !FOLLOW_UP.has(run.action.action))) {
        for (const [key, kind] of done) if (FOLLOW_UP.has(kind)) done.delete(key);
      }
      runs.filter((run) => run.status !== "error").forEach((run) => done.set(actionKey(run.action), run.action.action));

      const needsModel =
        problems.length > 0 ||
        runs.some((run) => run.status === "error" || (run.status === "done" && FOLLOW_UP.has(run.action.action)));
      if (!needsModel) break;
      if (step === maxSteps) {
        texts.push(`_Stopped after ${maxSteps} steps. Ask me to continue if something is missing._`);
        break;
      }
      const results = formatResults(runs, problems, actions.length - fresh.length);
      steps.push({ assistant: text, results: step === maxSteps - 1 ? `${results}\n\n${LAST_STEP}` : results });
    }
  } finally {
    if (active === turn) active = null;
  }

  if (!stripActionBlocks(texts.join("\n\n"))) {
    const outcome = outcomeText(allRuns);
    if (outcome) texts.push(outcome);
  }
  if (turn.stopped && texts.length > 0) texts.push("_Stopped._");
  return { text: texts.join("\n\n"), sources: [...sources], stopped: turn.stopped, error };
}
