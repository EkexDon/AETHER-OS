import { Timer } from "lucide-react";
import { useFocusStore } from "../../lib/focusStore";
import { useAetherStore } from "../../lib/store";
import { IconButton } from "../../ui";

/** Start the focus timer for one to-do and show it. */
export function FocusButton({ title }: { title: string }) {
  return (
    <IconButton
      size="sm"
      label={`Focus on ${title}`}
      icon={<Timer size={14} />}
      onClick={() => {
        useFocusStore.getState().startFor(title);
        useAetherStore.getState().setView("focus");
      }}
    />
  );
}
