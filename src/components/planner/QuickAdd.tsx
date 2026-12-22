import { useEffect, useMemo, useRef, useState } from "react";
import { Plus } from "lucide-react";
import { useHomeStore } from "../../lib/homeStore";
import { dueText, parseQuickTask } from "../../lib/planner/plan";
import { DAILY_TARGET, resolveTarget, usePlannerStore } from "../../lib/plannerStore";
import { useAetherStore } from "../../lib/store";
import { todayIso } from "../../lib/vaulttasks/dates";
import { priorityLabel } from "../vaulttasks/TaskMeta";
import { Input, Select } from "../../ui";

/**
 * One line to add a task from: reads a date and a priority out of the text
 * and remembers where tasks go (a project or today's note).
 */
export function QuickAdd({ autoFocus, onAdded, placeholder = "Add a task… “Call Anna friday !high”" }: { autoFocus?: boolean; onAdded?: () => void; placeholder?: string }) {
  const projects = useHomeStore((s) => s.taskProjects);
  const hasVault = useAetherStore((s) => s.vaultPath !== null);
  const today = todayIso();
  const [text, setText] = useState("");
  const [saving, setSaving] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const target = usePlannerStore((s) => s.target);
  const focusToken = usePlannerStore((s) => s.addFocusToken);
  const { add, setTarget } = usePlannerStore.getState();
  const parsed = useMemo(() => parseQuickTask(text, today), [text, today]);
  const options = [
    ...projects.map((p) => ({ value: p.id, label: p.name })),
    ...(hasVault ? [{ value: DAILY_TARGET, label: "Today’s note" }] : []),
  ];

  useEffect(() => {
    if (autoFocus || focusToken > 0) input.current?.focus();
  }, [autoFocus, focusToken]);

  const submit = async () => {
    if (!text.trim() || saving) return;
    setSaving(true);
    const saved = await add(text);
    setSaving(false);
    if (saved) {
      setText("");
      onAdded?.();
    }
    // Disabled while saving, so it lost the focus.
    window.setTimeout(() => input.current?.focus(), 0);
  };

  const hints = [
    parsed.due && dueText(parsed.due, today),
    parsed.priority !== "none" && `${priorityLabel(parsed.priority)} priority`,
  ].filter(Boolean);
  return (
    <form
      className="planner-add"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <Input
        ref={input}
        iconLeft={<Plus size={14} />}
        aria-label="Add a task"
        placeholder={placeholder}
        value={text}
        disabled={saving}
        onChange={(e) => setText(e.target.value)}
      />
      {options.length > 1 && (
        <Select
          aria-label="Where the task goes"
          value={resolveTarget(target, projects)}
          options={options}
          onChange={(e) => setTarget(e.target.value)}
        />
      )}
      {hints.length > 0 && (
        <p className="planner-hint" role="status">
          {hints.join(" · ")}
        </p>
      )}
    </form>
  );
}
