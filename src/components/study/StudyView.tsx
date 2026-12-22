import { useEffect } from "react";
import { GraduationCap, Plus, Sparkles } from "lucide-react";
import { useAetherStore } from "../../lib/store";
import { useStudyStore } from "../../lib/studyStore";
import { Button, ViewHeader } from "../../ui";
import { Browse } from "./Browse";
import { Overview } from "./Overview";
import { Session } from "./Session";

/** The Study workspace: overview, review session and card browser. */
export function StudyView() {
  const screen = useStudyStore((s) => s.screen);
  const total = useStudyStore((s) => s.overview?.total_cards);
  const vaultPath = useAetherStore((s) => s.vaultPath);

  useEffect(() => {
    void useStudyStore.getState().refresh();
  }, [vaultPath, screen]);

  if (screen === "session") return <Session />;
  if (screen === "browse") return <Browse />;

  const { openAdd, openGenerate } = useStudyStore.getState();
  return (
    <div className="view study-view">
      <ViewHeader
        title="Study"
        icon={GraduationCap}
        subtitle={total === undefined ? "Flashcards from your notes" : `${total} card${total === 1 ? "" : "s"} in your notes`}
        actions={
          <>
            <Button iconLeft={<Sparkles size={14} />} onClick={() => openGenerate(null)}>
              Generate from a note
            </Button>
            <Button iconLeft={<Plus size={14} />} onClick={() => openAdd(null)}>
              Add card
            </Button>
          </>
        }
      />
      <div className="view-body">
        <Overview />
      </div>
    </div>
  );
}
