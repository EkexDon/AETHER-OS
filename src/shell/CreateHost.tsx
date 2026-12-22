import { useEffect } from "react";
import { useHomeStore } from "../lib/homeStore";
import { useAetherStore } from "../lib/store";
import { todayIso } from "../lib/vaulttasks/dates";
import { EventEditorModal } from "../components/EventEditorModal";
import { QuickAdd } from "../components/planner/QuickAdd";
import { Modal } from "../ui";
import { useShellStore } from "./shellStore";

/** The "new event" and "new task" dialogs, reachable from every view. */
export function CreateHost() {
  const creating = useShellStore((s) => s.creating);
  const setCreating = useShellStore((s) => s.setCreating);
  const view = useAetherStore((s) => s.view);
  const calendarDate = useAetherStore((s) => s.calendarDate);
  const close = () => setCreating(null);

  if (creating === "event") {
    return <EventEditorModal event={null} prefilledDate={view === "calendar" ? calendarDate : todayIso()} onClose={close} />;
  }
  return creating === "task" ? <NewTaskDialog onClose={close} /> : null;
}

function NewTaskDialog({ onClose }: { onClose: () => void }) {
  useEffect(() => {
    void useHomeStore.getState().refreshTasks();
  }, []);
  return (
    <Modal open onClose={onClose} size="sm" title="New task" description="Write it like you would say it: “Fix the login tomorrow !high”.">
      <QuickAdd autoFocus onAdded={onClose} />
    </Modal>
  );
}
