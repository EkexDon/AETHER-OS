import { useEffect } from "react";
import { CircleCheck, FileText, Pause, Undo2, X } from "lucide-react";
import { isEditableTarget } from "../../lib/shortcuts";
import { formatInterval } from "../../lib/study/format";
import { useStudyStore } from "../../lib/studyStore";
import type { StudyRating } from "../../types/study";
import { Button, Card, EmptyState, IconButton, Kbd, Spinner, ViewHeader } from "../../ui";
import { MarkdownRenderer } from "../MarkdownRenderer";
import { openCardNote } from "./openCard";

const RATINGS: { id: StudyRating; label: string }[] = [
  { id: "again", label: "Again" },
  { id: "hard", label: "Hard" },
  { id: "good", label: "Good" },
  { id: "easy", label: "Easy" },
];

/** Keys of a running session; inert while typing or while a dialog is open. */
function useSessionKeys() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.repeat || e.metaKey || e.ctrlKey || e.altKey) return;
      if (isEditableTarget(e.target) || document.querySelector('[aria-modal="true"]')) return;
      const store = useStudyStore.getState();
      const session = store.session;
      if (!session) return;
      const card = session.cards?.[0];
      const key = e.key.toLowerCase();
      const onControl = e.target instanceof Element && e.target.closest("button, a") !== null;
      if (key === "escape") store.end();
      else if (key === "u") void store.undo();
      else if (!card) return;
      else if ((key === " " || key === "enter") && !onControl && !session.revealed) store.reveal();
      else if (session.revealed && /^[1-4]$/.test(key)) void store.rate(RATINGS[Number(key) - 1].id);
      else if (key === "s") void store.suspend();
      else if (key === "e") openCardNote(card);
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
}

/** One card at a time: reveal, rate, next. */
export function Session() {
  const session = useStudyStore((s) => s.session);
  useSessionKeys();
  if (!session) return null;

  const { rate, reveal, undo, suspend, end } = useStudyStore.getState();
  const card = session.cards?.[0];
  const remaining = session.cards?.length ?? 0;
  const total = session.reviewed + remaining;
  const percent = total === 0 ? 100 : Math.round((session.reviewed / total) * 100);

  return (
    <div className="view study-view">
      <ViewHeader
        compact
        title={session.deck ?? "All decks"}
        subtitle={`${session.reviewed} reviewed · ${remaining} left`}
        actions={
          <>
            <IconButton label="Undo last answer (U)" icon={<Undo2 size={16} />} disabled={session.reviewed === 0} onClick={() => void undo()} />
            {card && (
              <>
                <IconButton label="Suspend card (S)" icon={<Pause size={16} />} onClick={() => void suspend()} />
                <IconButton label="Open note (E)" icon={<FileText size={16} />} onClick={() => openCardNote(card)} />
              </>
            )}
            <IconButton label="End session (Esc)" icon={<X size={16} />} onClick={end} />
          </>
        }
      />
      <div className="study-progress" role="progressbar" aria-label="Session progress" aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100}>
        <span style={{ width: `${percent}%` }} />
      </div>
      <div className="view-body">
        <div className="study-session">
          {session.error && (
            <p className="study-error" role="alert">
              {session.error}
            </p>
          )}
          {session.cards === null ? (
            <Spinner label="Loading cards" />
          ) : !card ? (
            <EmptyState
              icon={CircleCheck}
              title={session.reviewed > 0 ? "Session complete" : "Nothing due right now"}
              description={
                `${session.reviewed} answer${session.reviewed === 1 ? "" : "s"} this session.` +
                (session.later > 0 ? ` ${session.later} card${session.later === 1 ? " comes" : "s come"} back later today.` : "")
              }
              action={
                <Button variant="primary" onClick={end}>
                  Back to overview
                </Button>
              }
            />
          ) : (
            <>
              <Card className="study-card" padding="lg" key={card.id}>
                <p className="study-card-source study-muted">
                  {card.deck} · {card.note_name}
                </p>
                <div aria-label="Question">
                  <MarkdownRenderer content={card.front} notePath={card.note_path} />
                </div>
                {session.revealed && (
                  <div className="study-answer" aria-label="Answer" aria-live="polite">
                    <MarkdownRenderer content={card.back} notePath={card.note_path} />
                  </div>
                )}
              </Card>
              {session.revealed && <p className="study-muted study-hint">How well did you know it? The time shows when the card comes back.</p>}
              {session.revealed ? (
                <div className="study-ratings" role="group" aria-label="Rate your answer">
                  {RATINGS.map((r, i) => (
                    <Button key={r.id} className={`study-rating is-${r.id}`} disabled={session.busy} onClick={() => void rate(r.id)}>
                      <Kbd>{i + 1}</Kbd> {r.label}
                      <span className="study-muted tabular">{formatInterval(card.intervals[r.id])}</span>
                    </Button>
                  ))}
                </div>
              ) : (
                <div className="study-ratings">
                  <Button variant="primary" onClick={reveal}>
                    Show answer <Kbd>Space</Kbd>
                  </Button>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
