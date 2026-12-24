import { Check, MessageCircle } from "lucide-react";
import type { Routine } from "../../types";
import { saveRoutine } from "../../lib/ipc";
import { openAgent } from "../../lib/intel/chat";
import { routinesChanged, runRoutine, useRoutineStore } from "../../lib/intel/routines";
import { AgentOrb } from "../../shell/AgentOrb";
import { Button, toast } from "../../ui";
import { MarkdownRenderer } from "../MarkdownRenderer";

async function putAway(routine: Routine) {
  if (!routine.result) return;
  try {
    await saveRoutine({ ...routine, result: { ...routine.result, seen: true } });
    routinesChanged();
  } catch (e) {
    toast.error("Could not put this away", { description: e instanceof Error ? e.message : String(e) });
  }
}

const clock = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

/** What the agent has worked out by itself, until it is put away. */
export function RoutineResults({ today }: { today: string }) {
  const routines = useRoutineStore((s) => s.routines);
  const running = useRoutineStore((s) => s.running);
  const fresh = routines.filter((r) => r.id === running || (r.result && !r.result.seen && r.last_day === today));
  if (fresh.length === 0) return null;
  return (
    <>
      {fresh.map((routine) => {
        const working = routine.id === running;
        const result = routine.result;
        return (
          <section key={routine.id} className="today-routine" aria-label={routine.name}>
            <header>
              <AgentOrb size={18} active={working} />
              <h2>{routine.name}</h2>
              <span>{working ? "Working on it" : result && clock(result.at)}</span>
            </header>
            {!working && result && (
              <>
                {result.failed ? <p className="today-routine-problem">This did not work: {result.text}</p> : <MarkdownRenderer content={result.text} />}
                <footer>
                  <Button size="sm" variant="secondary" iconLeft={<Check size={14} />} onClick={() => void putAway(routine)}>
                    Done
                  </Button>
                  {result.failed ? (
                    <Button size="sm" variant="ghost" onClick={() => void runRoutine(routine)}>
                      Try again
                    </Button>
                  ) : (
                    <Button
                      size="sm"
                      variant="ghost"
                      iconLeft={<MessageCircle size={14} />}
                      onClick={() => openAgent(`About your “${routine.name}” from today:\n\n> ${result.text.replace(/\n/g, "\n> ")}\n\n`)}
                    >
                      Ask about it
                    </Button>
                  )}
                </footer>
              </>
            )}
          </section>
        );
      })}
    </>
  );
}
