import { useState } from "react";
import { Plus } from "lucide-react";
import { addStudyCard } from "../../lib/ipc";
import { reloadOpenNote, waitForCleanNote } from "../../lib/intel/noteEdits";
import { useAetherStore } from "../../lib/store";
import { useStudyStore } from "../../lib/studyStore";
import { Button, Modal, Select, Textarea, useToast } from "../../ui";

/** Write one card into a note (or `Flashcards.md`). */
export function AddCardModal({ initialNote }: { initialNote: string }) {
  const notes = useAetherStore((s) => s.vaultNotes);
  const [note, setNote] = useState(initialNote);
  const [front, setFront] = useState(() => useStudyStore.getState().addDraft.front);
  const [back, setBack] = useState(() => useStudyStore.getState().addDraft.back);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const toast = useToast();
  const close = useStudyStore.getState().closeDialogs;
  const ready = front.trim() !== "" && back.trim() !== "" && !saving;

  const save = async () => {
    if (!ready) return;
    setSaving(true);
    setError(null);
    try {
      // Flashcards.md may be open in the editor too.
      const open = useAetherStore.getState().selectedNotePath;
      const target = note || (open?.endsWith("/Flashcards.md") ? open : null);
      if (target) await waitForCleanNote(target);
      const added = await addStudyCard(note || null, front, back);
      await reloadOpenNote(added.note_path);
      toast.success("Card added");
      setFront("");
      setBack("");
      void useStudyStore.getState().refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open
      onClose={close}
      title="Add flashcard"
      icon={Plus}
      footer={
        <>
          <Button variant="ghost" onClick={close}>
            Close
          </Button>
          <Button variant="primary" loading={saving} disabled={!ready} onClick={() => void save()}>
            Add card
          </Button>
        </>
      }
    >
      <form
        className="study-form"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) void save();
        }}
      >
        <label className="ui-field">
          <span className="ui-field-label">Question</span>
          <Textarea rows={3} value={front} onChange={(e) => setFront(e.target.value)} />
        </label>
        <label className="ui-field">
          <span className="ui-field-label">Answer</span>
          <Textarea rows={3} value={back} onChange={(e) => setBack(e.target.value)} />
        </label>
        <label className="ui-field">
          <span className="ui-field-label">Note</span>
          <Select
            value={note}
            onChange={(e) => setNote(e.target.value)}
            options={[{ value: "", label: "Flashcards.md" }, ...notes.map((n) => ({ value: n.path, label: n.name }))]}
          />
        </label>
        {error && (
          <p className="study-error" role="alert">
            {error}
          </p>
        )}
      </form>
    </Modal>
  );
}
