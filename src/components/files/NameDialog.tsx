import { useRef, useState, type FormEvent } from "react";
import { FolderPlus, PencilLine } from "lucide-react";
import { Button, Input, Modal } from "../../ui";
import { createFolder, renameItem } from "../../lib/files/actions";
import { displayName, nameProblem } from "../../lib/files/paths";
import type { FilesDialog } from "../../lib/files/store";

type NameDialogKind = Extract<FilesDialog, { kind: "rename" | "newFolder" }>;

/** Asks for a name: rename a note or folder, or create a folder. */
export function NameDialog({ dialog, onClose }: { dialog: NameDialogKind; onClose: () => void }) {
  const renaming = dialog.kind === "rename";
  const kind = dialog.kind === "rename" && !dialog.isDir ? "note" : "folder";
  const initial = dialog.kind === "rename" ? (dialog.isDir ? dialog.path.split("/").pop()! : displayName(dialog.path)) : "";
  const [name, setName] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  const submit = async (e?: FormEvent) => {
    e?.preventDefault();
    const problem = nameProblem(name, kind);
    if (problem) return setError(problem);
    setBusy(true);
    try {
      if (dialog.kind === "rename") await renameItem(dialog.path, name);
      else await createFolder(dialog.parent, name);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setBusy(false);
    }
  };

  return (
    <Modal
      open
      onClose={onClose}
      size="sm"
      icon={renaming ? PencilLine : FolderPlus}
      title={renaming ? `Rename ${kind}` : "New folder"}
      description={dialog.kind === "newFolder" ? `In ${dialog.parent || "the notes folder"}` : "Links to it are updated."}
      initialFocusRef={input}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" loading={busy} onClick={() => void submit()}>
            {renaming ? "Rename" : "Create"}
          </Button>
        </>
      }
    >
      <form className="ui-field" onSubmit={submit}>
        <label className="ui-field-label" htmlFor="files-name">
          Name
        </label>
        <Input
          id="files-name"
          ref={input}
          value={name}
          invalid={error !== null}
          aria-describedby={error ? "files-name-error" : undefined}
          onFocus={(e) => e.target.select()}
          onChange={(e) => {
            setName(e.target.value);
            setError(null);
          }}
        />
        {error && (
          <span className="files-error" id="files-name-error" role="alert">
            {error}
          </span>
        )}
      </form>
    </Modal>
  );
}
