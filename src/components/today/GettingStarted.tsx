import { useState } from "react";
import { ArrowRight, Check, X } from "lucide-react";
import { runCommand } from "../../lib/commands/registry";
import { IconButton, cx } from "../../ui";

const DISMISSED_KEY = "aether-getting-started-dismissed";

/** The notes a new folder starts with; they are not the person's own yet. */
const STARTER_NOTES = new Set(["Welcome", "How notes work", "Getting started", "Markdown cheat sheet"]);

/** Whether a note only came with the folder (day notes make themselves). */
export const isStarterNote = (name: string): boolean => {
  const title = name.replace(/\.md$/i, "");
  return STARTER_NOTES.has(title) || /^\d{4}-\d{2}-\d{2}$/.test(title);
};

/** What has been done already, read from the app's own data. */
export interface StartProgress {
  notes: boolean;
  code: boolean;
  task: boolean;
  agent: boolean;
}

const STEPS: { id: keyof StartProgress; title: string; text: string; command: string }[] = [
  { id: "notes", title: "Write a note", text: "Plain Markdown files in a folder of yours.", command: "note.new" },
  { id: "code", title: "Bring in your code", text: "Choose the folder with your projects.", command: "view.projects" },
  { id: "task", title: "Plan something", text: "“Hand in exercise 3 friday” is all it takes.", command: "task.new" },
  { id: "agent", title: "Ask the agent", text: "It searches your notes, tasks and calendar.", command: "agent.toggle" },
];

function wasDismissed(): boolean {
  try {
    return window.localStorage.getItem(DISMISSED_KEY) === "1";
  } catch {
    return false;
  }
}

/** The first steps for someone new. They tick themselves off and then disappear. */
export function GettingStarted({ progress }: { progress: StartProgress }) {
  const [dismissed, setDismissed] = useState(wasDismissed);
  const left = STEPS.filter((s) => !progress[s.id]).length;
  if (dismissed || left === 0) return null;

  const dismiss = () => {
    setDismissed(true);
    try {
      window.localStorage.setItem(DISMISSED_KEY, "1");
    } catch {
      // storage unavailable — hidden for this session
    }
  };
  return (
    <section className="today-section start-card" aria-label="First steps">
      <header>
        <h2>Make it yours</h2>
        <span className="start-count">
          {STEPS.length - left} of {STEPS.length}
        </span>
        <IconButton size="sm" label="Hide the first steps" icon={<X size={14} />} onClick={dismiss} />
      </header>
      <ol>
        {STEPS.map((step, i) => {
          const done = progress[step.id];
          return (
            <li key={step.id}>
              <button
                type="button"
                className={cx("start-step", done && "is-done")}
                disabled={done}
                onClick={() => void runCommand(step.command).catch(() => undefined)}
              >
                <span className="start-mark" aria-hidden="true">
                  {done ? <Check size={14} strokeWidth={3} /> : i + 1}
                </span>
                <span className="start-text">
                  <strong>{step.title}</strong>
                  <span>{done ? "Done" : step.text}</span>
                </span>
                {!done && <ArrowRight size={14} aria-hidden="true" />}
              </button>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
