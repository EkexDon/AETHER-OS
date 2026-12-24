/**
 * Routines: the agent at work by itself, at a time the person chose.
 *
 * They run while the app is open. One that was missed (the computer slept,
 * the app was closed) runs once when there is a chance on the same day, and
 * never twice a day. Nobody is there to approve anything, so a routine only
 * looks things up; its answer appears on Today.
 */
import { create } from "zustand";
import type { Routine } from "../../types";
import { appendNote, listRoutines, saveRoutine } from "../ipc";
import { useIntelStore } from "../intelStore";
import { providerReady } from "../aiProviders";
import { useAetherStore } from "../store";
import { toast } from "../../ui/Toast";
import { dayOf } from "./eventTimes";

const TICK_MS = 30_000;
const DAY_NAMES = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

interface RoutineState {
  routines: Routine[];
  /** Id of the one at work. */
  running: string | null;
  load: () => Promise<void>;
}

export const useRoutineStore = create<RoutineState>((set) => ({
  routines: [],
  running: null,
  load: async () => set({ routines: await listRoutines() }),
}));

/** Call after a routine was added, changed or removed. */
export const routinesChanged = (): void => void useRoutineStore.getState().load().catch(() => undefined);

/** "every day", "Mon–Fri", "Sun". */
export function describeDays(days: number[]): string {
  if (days.length === 0 || days.length === 7) return "every day";
  const sorted = [...days].sort((a, b) => a - b);
  if (sorted.join() === "1,2,3,4,5") return "Mon–Fri";
  if (sorted.join() === "6,7") return "Sat and Sun";
  return sorted.map((d) => DAY_NAMES[d - 1]).join(", ");
}

/** The routines whose time has come and that did not run today. */
export function dueRoutines(routines: Routine[], now: Date): Routine[] {
  const today = dayOf(now);
  const weekday = now.getDay() || 7;
  const clock = `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
  return routines.filter(
    (r) => r.enabled && r.last_day !== today && r.time <= clock && (r.days.length === 0 || r.days.includes(weekday))
  );
}

const INTRO =
  "This is one of your routines, which you do by yourself. Nobody is there to answer or approve, so only look things up, then write the result: short, concrete, ready to read, without a greeting and without saying that you are a routine.";

/** Do one routine now. */
export async function runRoutine(routine: Routine): Promise<void> {
  if (useRoutineStore.getState().running) return;
  useRoutineStore.setState({ running: routine.id });
  const today = dayOf(new Date());
  const save = async (patch: Partial<Routine>) => {
    // The person may have changed or removed it in the meantime.
    const now = (await listRoutines()).find((r) => r.id === routine.id);
    if (now) await saveRoutine({ ...now, ...patch });
  };
  try {
    // Written down first: a crash must not make it run again and again.
    await save({ last_day: today });
    const { runAgentTurn } = await import("./agentLoop");
    const { provider, modelByProvider } = useAetherStore.getState();
    const at = () => new Date().toISOString();
    try {
      const turn = await runAgentTurn({
        prompt: `${INTRO}\n\nThe routine “${routine.name}”:\n${routine.ask}`,
        provider,
        model: modelByProvider[provider],
        maxSteps: Math.max(6, useIntelStore.getState().settings.agent_max_steps),
        alone: true,
      });
      const last = turn.parts.filter((p) => p.kind === "text").pop();
      const text = last?.kind === "text" ? last.text : "";
      if (!text) throw new Error(turn.error ?? "The model sent an empty answer.");
      await save({ result: { at: at(), text, failed: false, seen: false } });
      if (routine.note) await appendNote(routine.note, `\n## ${routine.name}, ${today}\n\n${text}`);
      if (useAetherStore.getState().view !== "dashboard") {
        toast.info(routine.name, {
          description: "The result is on Today.",
          action: { label: "Show", onClick: () => useAetherStore.getState().setView("dashboard") },
        });
      }
    } catch (e) {
      const text = e instanceof Error ? e.message : String(e);
      await save({ result: { at: at(), text, failed: true, seen: false } });
    }
  } finally {
    useRoutineStore.setState({ running: null });
    routinesChanged();
  }
}

/** Look for routines whose time has come, now and then. Returns the end of it. */
export function watchRoutines(): () => void {
  const tick = async () => {
    const { busy, provider, health, vaultPath } = useAetherStore.getState();
    // One thing at a time, and not before there is a model to ask.
    if (busy || !vaultPath || !providerReady(provider, health) || useRoutineStore.getState().running) return;
    const [next] = dueRoutines(useRoutineStore.getState().routines, new Date());
    if (next) await runRoutine(next);
  };
  routinesChanged();
  const run = () => void tick().catch(() => undefined);
  const timer = setInterval(run, TICK_MS);
  window.addEventListener("focus", run);
  return () => {
    clearInterval(timer);
    window.removeEventListener("focus", run);
  };
}
