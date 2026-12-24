import { useEffect, useState } from "react";
import type { CalendarEvent, TaskItem } from "../../types";
import { listCalendarEvents, listTasks } from "../../lib/ipc";
import { ask } from "../../lib/intel/chat";
import type { ScreenItem } from "../../lib/intel/screen";
import { suggestions } from "../../lib/intel/suggest";
import { AgentOrb } from "../../shell/AgentOrb";
import { useShellStore } from "../../shell/shellStore";
import { Button } from "../../ui";

/** Before the first question. */
export function EmptyState({ screen, problem }: { screen: ScreenItem[]; problem: string | null }) {
  const [day, setDay] = useState<{ events: CalendarEvent[]; tasks: TaskItem[] }>({ events: [], tasks: [] });
  useEffect(() => {
    let gone = false;
    void Promise.all([listCalendarEvents().catch(() => []), listTasks().catch(() => [])]).then(
      ([events, tasks]) => !gone && setDay({ events, tasks })
    );
    return () => {
      gone = true;
    };
  }, []);
  return (
    <div className="agent-placeholder">
      <AgentOrb size={56} />
      <p className="agent-placeholder-title">What can I do for you?</p>
      {problem ? (
        <div className="agent-setup" role="status">
          <span>{problem}</span>
          <Button size="sm" variant="secondary" onClick={() => useShellStore.getState().openSettings("ai")}>
            Set up a model
          </Button>
        </div>
      ) : (
        <div className="agent-ideas">
          {suggestions(screen, day.events, day.tasks, new Date()).map((idea) => (
            <button key={idea.label} type="button" onClick={() => void ask(idea.ask)}>
              {idea.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
