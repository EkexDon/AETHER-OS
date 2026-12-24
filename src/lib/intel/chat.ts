/**
 * The conversation with the agent: takes a question, runs it and keeps what
 * came of it. Independent of the panel, so closing it changes nothing.
 */
import type { TurnPart } from "./agentLoop";
import { activeMessages, useIntelStore, type ActionRun, type ChatMessage } from "../intelStore";
import { useAetherStore } from "../store";
import { useShellStore } from "../../shell/shellStore";
import { toast } from "../../ui/Toast";
import { newTurn, runAgentTurn, stopTurn, type RunningTurn } from "./agentLoop";
import { compactNow } from "./commands";
import { persistSession, shouldAutoCompact } from "./pipeline";
import { describeScreen, screenItems } from "./screen";

let running: RunningTurn | null = null;

const STEPS = /```steps\n([\s\S]*?)```/g;

/** An answer as it is saved: what was said, with one line per thing done. */
export function contentOf(parts: TurnPart[], runs: ActionRun[]): string {
  const byId = new Map(runs.map((r) => [r.id, r]));
  const out: string[] = [];
  let steps: string[] = [];
  const flush = () => {
    if (steps.length > 0) out.push(`\`\`\`steps\n${steps.join("\n")}\n\`\`\``);
    steps = [];
  };
  for (const part of parts) {
    if (part.kind === "text") {
      flush();
      out.push(part.text);
      continue;
    }
    const run = byId.get(part.runId);
    if (run?.status === "done" && run.message) steps.push(`- ${run.message.replace(/\s*\n\s*/g, " ")}`);
  }
  flush();
  return out.join("\n\n");
}

/** Read a saved answer back: text, and the lines of what was done. */
export function savedParts(content: string): ({ text: string } | { steps: string[] })[] {
  const parts: ({ text: string } | { steps: string[] })[] = [];
  let last = 0;
  for (const match of content.matchAll(STEPS)) {
    const before = content.slice(last, match.index).trim();
    if (before) parts.push({ text: before });
    parts.push({ steps: match[1].split("\n").map((l) => l.replace(/^- /, "").trim()).filter(Boolean) });
    last = match.index + match[0].length;
  }
  const rest = content.slice(last).trim();
  if (rest) parts.push({ text: rest });
  return parts;
}

/** The words of an answer alone, for copying and keeping. */
export const spokenText = (content: string): string => content.replace(STEPS, "").replace(/\n{3,}/g, "\n\n").trim();

async function afterTurn(sources: string[]): Promise<void> {
  try {
    await persistSession(sources);
  } catch (e) {
    toast.error("The conversation could not be saved", { description: e instanceof Error ? e.message : String(e) });
  }
  if (!shouldAutoCompact()) return;
  await compactNow().catch((e: unknown) =>
    toast.error("Could not shorten the conversation", { description: e instanceof Error ? e.message : String(e) })
  );
}

/**
 * Ask the agent. While it is busy the question waits (one at a time) and is
 * asked as soon as it is done.
 */
export async function ask(text: string): Promise<void> {
  const prompt = text.trim();
  if (!prompt) return;
  const intel = useIntelStore.getState();
  if (running) {
    intel.setQueued(prompt);
    return;
  }
  const turn = newTurn();
  running = turn;
  const { provider, modelByProvider, allNotesInContext, contextNotes, setBusy, setAgentContext } = useAetherStore.getState();
  const { session, settings, hiddenScreen } = intel;
  const fresh = session.transcript?.provider === provider ? session.transcript.value : null;
  intel.startTurn(prompt);
  setBusy(true);
  try {
    const result = await runAgentTurn(
      {
        prompt,
        provider,
        model: modelByProvider[provider],
        maxSteps: provider === "ollama" ? settings.agent_max_steps : settings.agent_max_steps * 3,
        notePaths: allNotesInContext ? [] : [...contextNotes],
        screen: describeScreen(screenItems().filter((i) => !hiddenScreen.includes(i.kind))),
        transcript: fresh,
        conversation: fresh
          ? null
          : {
              id: session.conversationId,
              summary: session.compaction?.summary ?? null,
              history: activeMessages(session).map(({ role, content }) => ({ role, content })),
            },
        foreign: session.foreign,
        onProgress: (parts, writing) => useIntelStore.getState().setLive({ parts, writing }),
      },
      turn
    );
    const store = useIntelStore.getState();
    const answer: ChatMessage = {
      role: "assistant",
      content: contentOf(result.parts, store.runs),
      parts: result.parts,
      sources: result.sources,
      ...(result.stopped ? { ended: "stopped" as const } : result.error ? { ended: "error" as const, error: result.error } : {}),
    };
    if (result.parts.length === 0 && !result.stopped) {
      store.failTurn("The model sent an empty answer. Try again or choose another model.");
      return;
    }
    setAgentContext(result.sources);
    store.finishTurn(prompt, answer, {
      transcript: result.transcript ? { provider, value: result.transcript } : null,
      foreign: result.foreign,
    });
    await afterTurn(result.sources);
  } catch (e) {
    useIntelStore.getState().failTurn(e instanceof Error ? e.message : String(e));
  } finally {
    running = null;
    setBusy(false);
    const next = useIntelStore.getState().queued;
    if (next) {
      useIntelStore.getState().setQueued(null);
      if (!turn.stopped) void ask(next);
      else useIntelStore.getState().setDraft(next);
    }
  }
}

/** Stop what the agent is doing. */
export async function stop(): Promise<void> {
  if (running) await stopTurn(running);
}

/** Open the panel, with a question that is asked at once or left to be finished. */
export function openAgent(question?: string, send = false): void {
  useAetherStore.getState().setChatOpen(true);
  useShellStore.getState().setLauncherOpen(false);
  if (!question) return;
  if (send) void ask(question);
  else useIntelStore.getState().setDraft(question);
}
