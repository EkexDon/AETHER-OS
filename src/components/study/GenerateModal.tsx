import { useRef, useState } from "react";
import { Sparkles } from "lucide-react";
import { addStudyCards, getNoteContent, intelComplete } from "../../lib/ipc";
import { noteNameFromPath, reloadOpenNote, waitForCleanNote } from "../../lib/intel/noteEdits";
import { useAetherStore } from "../../lib/store";
import { GENERATE_SYSTEM_PROMPT, generatePrompt, parseGenerated } from "../../lib/study/generate";
import { useStudyStore } from "../../lib/studyStore";
import { Button, Checkbox, Modal, Select, Textarea, useToast } from "../../ui";

interface Draft {
  front: string;
  back: string;
  keep: boolean;
}

/** Ask the selected model for cards about a note, review them, then append. */
export function GenerateModal({ initialNote }: { initialNote: string }) {
  const notes = useAetherStore((s) => s.vaultNotes);
  const [note, setNote] = useState(() => initialNote || useAetherStore.getState().selectedNotePath || "");
  const [drafts, setDrafts] = useState<Draft[] | null>(null);
  const [truncated, setTruncated] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const toast = useToast();
  const close = useStudyStore.getState().closeDialogs;
  // An answer for a note that is no longer selected is dropped.
  const request = useRef(0);
  const chosen = drafts?.filter((d) => d.keep && d.front.trim() && d.back.trim()) ?? [];

  const run = async (job: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await job();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const generate = () =>
    run(async () => {
      const id = ++request.current;
      const { provider, modelByProvider } = useAetherStore.getState();
      await waitForCleanNote(note);
      const prompt = generatePrompt(noteNameFromPath(note), await getNoteContent(note));
      const answer = await intelComplete({
        system: GENERATE_SYSTEM_PROMPT,
        user: prompt.user,
        model: modelByProvider[provider],
        provider,
      });
      if (id !== request.current) return;
      const cards = parseGenerated(answer);
      if (!cards.length) throw new Error("The model did not return any cards. Try again or pick another model.");
      setTruncated(prompt.truncated);
      setDrafts(cards.map((c) => ({ ...c, keep: true })));
    });

  const add = () =>
    run(async () => {
      await waitForCleanNote(note);
      const added = await addStudyCards(
        note,
        chosen.map(({ front, back }) => ({ front, back })),
      );
      await reloadOpenNote(note);
      toast.success(`Added ${added.added} card${added.added === 1 ? "" : "s"}`, { description: noteNameFromPath(note) });
      void useStudyStore.getState().refresh();
      close();
    });

  const edit = (index: number, change: Partial<Draft>) =>
    setDrafts((all) => all?.map((d, i) => (i === index ? { ...d, ...change } : d)) ?? null);

  return (
    <Modal
      open
      size="lg"
      onClose={close}
      title="Generate flashcards"
      icon={Sparkles}
      description="Review the suggestions before they are written into the note."
      footer={
        <>
          <Button variant="ghost" onClick={close}>
            Cancel
          </Button>
          <Button variant={drafts ? "secondary" : "primary"} loading={busy && !drafts} disabled={!note || busy} onClick={() => void generate()}>
            {drafts ? "Generate again" : "Generate"}
          </Button>
          {drafts && (
            <Button variant="primary" loading={busy} disabled={!chosen.length || busy} onClick={() => void add()}>
              Add {chosen.length} card{chosen.length === 1 ? "" : "s"}
            </Button>
          )}
        </>
      }
    >
      <div className="study-form">
        <label className="ui-field">
          <span className="ui-field-label">Note</span>
          <Select
            value={note}
            disabled={busy}
            onChange={(e) => {
              request.current++;
              setNote(e.target.value);
              setDrafts(null);
              setError(null);
            }}
            options={[{ value: "", label: "Choose a note…" }, ...notes.map((n) => ({ value: n.path, label: n.name }))]}
          />
        </label>
        {error && (
          <p className="study-error" role="alert">
            {error}
          </p>
        )}
        {truncated && drafts && <p className="study-muted">The note is long; only its beginning was used.</p>}
        {drafts?.map((draft, i) => (
          <div className="study-draft" key={i}>
            <Checkbox checked={draft.keep} onChange={(keep) => edit(i, { keep })} aria-label={`Keep card ${i + 1}`} />
            <Textarea rows={2} aria-label={`Question ${i + 1}`} value={draft.front} onChange={(e) => edit(i, { front: e.target.value })} />
            <Textarea rows={2} aria-label={`Answer ${i + 1}`} value={draft.back} onChange={(e) => edit(i, { back: e.target.value })} />
          </div>
        ))}
      </div>
    </Modal>
  );
}
