import { useEffect, useState } from "react";
import { Pencil, Play, Plus, Trash2 } from "lucide-react";
import type { MemoryFact, Routine } from "../../types";
import { Button, IconButton, Input, Modal, Spinner, Switch, cx, toast } from "../../ui";
import { SettingsGroup, SettingsRow } from "../../settings/layout";
import { deleteMemoryFact, getMemoryFacts, removeRoutine, saveMemoryFact, saveRoutine } from "../../lib/ipc";
import { INSTRUCTION } from "../../lib/intel/run/person";
import { describeDays, routinesChanged, runRoutine, useRoutineStore } from "../../lib/intel/routines";
import { useAetherStore } from "../../lib/store";
import { useShellStore } from "../../shell/shellStore";

const DAYS = ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"];
const problem = (title: string) => (e: unknown) => toast.error(title, { description: e instanceof Error ? e.message : String(e) });

/** Standing instructions, in the person's own words. */
function Instructions() {
  const [facts, setFacts] = useState<MemoryFact[]>([]);
  const [text, setText] = useState("");
  const load = () => getMemoryFacts().then(setFacts);
  useEffect(() => void load().catch(problem("Could not load what the agent knows")), []);
  const own = facts.filter((f) => f.category === INSTRUCTION);
  const known = facts.length - own.length;

  const add = async () => {
    if (!text.trim()) return;
    try {
      setFacts(await saveMemoryFact(text, INSTRUCTION));
      setText("");
    } catch (e) {
      problem("Could not keep this")(e);
    }
  };
  return (
    <SettingsGroup title="About you" description="The agent follows this in every conversation. You can also just tell it: “From now on …”">
      {own.map((fact) => (
        <div key={fact.id} className="agent-setting-row">
          <span>{fact.fact}</span>
          <IconButton
            size="sm"
            label="Remove"
            icon={<Trash2 size={14} />}
            onClick={() => void deleteMemoryFact(fact.id).then(load).catch(problem("Could not remove this"))}
          />
        </div>
      ))}
      <form
        className="agent-setting-row"
        onSubmit={(e) => {
          e.preventDefault();
          void add();
        }}
      >
        <Input value={text} onChange={(e) => setText(e.target.value)} placeholder="e.g. Answer in German and keep it short" aria-label="New instruction" />
        <Button type="submit" size="sm" variant="secondary" disabled={!text.trim()}>
          Add
        </Button>
      </form>
      <SettingsRow
        label="What it knows about you"
        hint={known === 0 ? "Nothing yet. It remembers what you tell it." : `${known === 1 ? "1 thing" : `${known} things`} it keeps in mind.`}
        control={
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              useShellStore.getState().closeSettings();
              useAetherStore.getState().setView("memory");
            }}
          >
            Open memory
          </Button>
        }
      />
    </SettingsGroup>
  );
}

const EMPTY: Routine = { id: "", name: "", ask: "", time: "08:00", days: [], note: null, enabled: true, last_day: null, result: null };

function RoutineEditor({ routine, onClose }: { routine: Routine; onClose: () => void }) {
  const [draft, setDraft] = useState(routine);
  const set = (patch: Partial<Routine>) => setDraft((d) => ({ ...d, ...patch }));
  const save = async () => {
    try {
      // At another time it may run again today.
      const moved = draft.time !== routine.time || draft.ask !== routine.ask;
      await saveRoutine({ ...draft, last_day: moved ? null : draft.last_day });
      routinesChanged();
      onClose();
    } catch (e) {
      problem("Could not save the routine")(e);
    }
  };
  const on = (day: number) => draft.days.length === 0 || draft.days.includes(day);
  const toggle = (day: number) => {
    const all = [1, 2, 3, 4, 5, 6, 7];
    const next = all.filter((d) => (d === day ? !on(d) : on(d)));
    if (next.length > 0) set({ days: next.length === 7 ? [] : next });
  };
  return (
    <Modal
      open
      onClose={onClose}
      size="sm"
      title={routine.id ? "Change the routine" : "New routine"}
      footer={
        <Button variant="primary" disabled={!draft.name.trim() || !draft.ask.trim()} onClick={() => void save()}>
          Save
        </Button>
      }
    >
      <div className="agent-routine-form">
        <label>
          Name
          <Input value={draft.name} onChange={(e) => set({ name: e.target.value })} placeholder="Morning overview" autoFocus />
        </label>
        <label>
          What should it do?
          <textarea className="ui-input" rows={4} value={draft.ask} onChange={(e) => set({ ask: e.target.value })} placeholder="Tell me what is due today and what my first appointment is." />
        </label>
        <label>
          Time
          <Input type="time" value={draft.time} onChange={(e) => set({ time: e.target.value })} />
        </label>
        <div className="agent-routine-days" role="group" aria-label="Days">
          {DAYS.map((name, i) => (
            <button key={name} type="button" aria-pressed={on(i + 1)} className={cx(on(i + 1) && "is-on")} onClick={() => toggle(i + 1)}>
              {name}
            </button>
          ))}
        </div>
      </div>
    </Modal>
  );
}

/** What the agent does by itself. */
function Routines() {
  const routines = useRoutineStore((s) => s.routines);
  const running = useRoutineStore((s) => s.running);
  const [editing, setEditing] = useState<Routine | null>(null);
  useEffect(() => void useRoutineStore.getState().load().catch(problem("Could not load the routines")), []);
  const change = (work: Promise<unknown>, title: string) => void work.then(routinesChanged).catch(problem(title));
  return (
    <SettingsGroup
      title="Routines"
      description="Things it does by itself at a set time, while AETHER is open or at the next start that day. It only looks things up; the result is on Today."
    >
      {routines.map((r) => (
        <div key={r.id} className="agent-setting-row">
          <span className="agent-setting-text">
            <span>{r.name}</span>
            <small>
              {describeDays(r.days)} at {r.time}
            </small>
          </span>
          {running === r.id ? (
            <Spinner size={14} label="Running" />
          ) : (
            <IconButton size="sm" label="Run now" icon={<Play size={14} />} disabled={running !== null} onClick={() => void runRoutine(r)} />
          )}
          <IconButton size="sm" label="Change" icon={<Pencil size={14} />} onClick={() => setEditing(r)} />
          <IconButton size="sm" label="Remove" icon={<Trash2 size={14} />} onClick={() => change(removeRoutine(r.id), "Could not remove the routine")} />
          <Switch aria-label={`${r.name} is on`} checked={r.enabled} onChange={(enabled) => change(saveRoutine({ ...r, enabled }), "Could not change the routine")} />
        </div>
      ))}
      <div className="agent-setting-row">
        <Button size="sm" variant="ghost" iconLeft={<Plus size={14} />} onClick={() => setEditing(EMPTY)}>
          New routine
        </Button>
      </div>
      {editing && <RoutineEditor routine={editing} onClose={() => setEditing(null)} />}
    </SettingsGroup>
  );
}

export function AgentPersonalSettings() {
  return (
    <>
      <Instructions />
      <Routines />
    </>
  );
}
