import { useCallback, useEffect, useState } from "react";
import { FileText, Folder, RotateCcw, Trash2 } from "lucide-react";
import type { TrashEntry } from "../../types";
import { Button, EmptyState, ListRow, Modal, Spinner } from "../../ui";
import { emptyTrash, restoreItem } from "../../lib/files/actions";
import { filesListTrash } from "../../lib/ipc/files";

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

function when(iso: string | null): string {
  return iso ? new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : "unknown date";
}

/** The vault trash: restore entries or delete them all for good. */
export function TrashDialog({ onClose }: { onClose: () => void }) {
  const [entries, setEntries] = useState<TrashEntry[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      setEntries(await filesListTrash());
    } catch (e) {
      setEntries([]);
      setError(message(e));
    }
  }, []);
  useEffect(() => void load(), [load]);

  const run = async (task: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await task();
    } catch (e) {
      setError(message(e));
    }
    await load();
    setBusy(false);
    setConfirming(false);
  };

  const count = entries?.length ?? 0;

  return (
    <Modal
      open
      onClose={onClose}
      size="md"
      icon={Trash2}
      title="Trash"
      description="Deleted notes and folders stay in the .trash folder of your notes."
      footerStart={
        confirming ? (
          <span className="files-confirm" role="alert">
            Delete {count} item{count === 1 ? "" : "s"} permanently? This cannot be undone.
          </span>
        ) : undefined
      }
      footer={
        confirming ? (
          <>
            <Button variant="ghost" onClick={() => setConfirming(false)}>
              Cancel
            </Button>
            <Button variant="danger" loading={busy} onClick={() => void run(emptyTrash)}>
              Delete permanently
            </Button>
          </>
        ) : (
          <>
            <Button variant="danger" disabled={count === 0} onClick={() => setConfirming(true)}>
              Empty trash
            </Button>
            <Button variant="secondary" onClick={onClose}>
              Close
            </Button>
          </>
        )
      }
    >
      {error && (
        <p className="files-error" role="alert">
          {error}
        </p>
      )}
      {entries === null ? (
        <Spinner label="Loading trash" />
      ) : count === 0 ? (
        <EmptyState size="sm" icon={Trash2} title="The trash is empty" description="Notes you delete appear here." />
      ) : (
        <div className="files-trash-list">
          {entries.map((entry) => (
            <ListRow
              key={entry.trash_name}
              icon={entry.is_folder ? <Folder size={16} /> : <FileText size={16} />}
              title={entry.name.replace(/\.md$/i, "")}
              description={`${entry.original_path} · ${when(entry.trashed_at)}`}
              meta={
                <Button
                  size="sm"
                  iconLeft={<RotateCcw size={14} />}
                  disabled={busy}
                  aria-label={`Restore ${entry.original_path}`}
                  onClick={() => void run(() => restoreItem(entry.trash_name))}
                >
                  Restore
                </Button>
              }
            />
          ))}
        </div>
      )}
    </Modal>
  );
}
