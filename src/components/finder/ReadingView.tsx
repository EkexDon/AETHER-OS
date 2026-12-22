import { useEffect } from "react";
import { ArrowUpRight, BookOpen, ChevronLeft, X } from "lucide-react";
import { relativeTime } from "../../lib/home/format";
import { useReadingStore } from "../../lib/finder/reading";
import { useFinderStore } from "../../lib/finder/store";
import { openFile } from "../../lib/ipc";
import { useAetherStore } from "../../lib/store";
import { Button, EmptyState, IconButton, ViewHeader, toast } from "../../ui";
import { useNow } from "../home/hooks";
import { FileIcon } from "./FileIcon";
import { FilesGate } from "./FilesView";
import { Preview } from "./Preview";

/** Reading — a document that stays open while you write beside it. */
export function ReadingView() {
  const { entry, recent } = useReadingStore();
  const { read, close, forget } = useReadingStore.getState();
  const enabled = useFinderStore((s) => s.enabled);
  const { init, allow } = useFinderStore.getState();
  const now = useNow(60_000);
  useEffect(() => {
    void init();
  }, [init]);

  if (enabled === null) return <div className="view" />;
  if (!enabled) return <FilesGate onAllow={() => void allow()} />;
  if (entry) {
    return (
      <div className="view reading">
        <header className="reading-bar">
          <IconButton size="sm" label="All documents" icon={<ChevronLeft size={16} />} onClick={close} />
          <h2 title={entry.path}>{entry.name}</h2>
          <IconButton
            size="sm"
            label="Open with its app"
            icon={<ArrowUpRight size={16} />}
            onClick={() => void openFile(entry.path).catch((e: unknown) => toast.error("Could not open it", { description: e instanceof Error ? e.message : String(e) }))}
          />
        </header>
        <Preview key={entry.path} entry={entry} />
      </div>
    );
  }
  return (
    <div className="view is-column">
      <ViewHeader title="Reading" />
      <div className="view-body">
        {recent.length === 0 ? (
          <EmptyState
            icon={BookOpen}
            title="Read next to your notes"
            description="Look at a PDF, picture or text in Files with the space bar, then choose “Read beside”. It stays open while you write."
            action={
              <Button variant="primary" onClick={() => useAetherStore.getState().setView("files")}>
                Go to Files
              </Button>
            }
          />
        ) : (
          <ul className="reading-list" aria-label="Documents read last">
            {recent.map((doc) => (
              <li key={doc.path}>
                <button type="button" onClick={() => read(doc)} title={doc.path}>
                  <FileIcon kind={doc.kind} name={doc.name} size={30} />
                  <span>{doc.name}</span>
                  <small>{relativeTime(doc.modified * 1000, now)}</small>
                </button>
                <IconButton size="sm" label={`Take ${doc.name} off the list`} icon={<X size={14} />} onClick={() => forget(doc.path)} />
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
