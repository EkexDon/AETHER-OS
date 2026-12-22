import { useEffect } from "react";
import { GraduationCap } from "lucide-react";
import { isDesktopRuntime } from "../../lib/ipc";
import { useAetherStore } from "../../lib/store";
import { useStudyStore } from "../../lib/studyStore";
import { Tooltip } from "../../ui";

const REFRESH_MS = 5 * 60_000;

/** "12 due" chip, hidden when nothing is due. */
export function StudyStatusItem() {
  const vaultPath = useAetherStore((s) => s.vaultPath);
  const view = useAetherStore((s) => s.view);
  const due = useStudyStore((s) => s.overview?.total_due ?? 0);

  // Re-counted on view changes (notes may just have been edited), on focus
  // and periodically.
  useEffect(() => {
    if (!vaultPath || !isDesktopRuntime()) return;
    const refresh = () => void useStudyStore.getState().refresh();
    refresh();
    const timer = window.setInterval(refresh, REFRESH_MS);
    window.addEventListener("focus", refresh);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", refresh);
    };
  }, [vaultPath, view]);

  if (!vaultPath || due === 0) return null;
  return (
    <Tooltip content="Flashcards due today — open Study" placement="top">
      <button
        type="button"
        className="statusbar-item"
        onClick={() => {
          useStudyStore.getState().showOverview();
          useAetherStore.getState().setView("study");
        }}
      >
        <GraduationCap size={14} />
        <span className="statusbar-muted tabular">{due} due</span>
      </button>
    </Tooltip>
  );
}
