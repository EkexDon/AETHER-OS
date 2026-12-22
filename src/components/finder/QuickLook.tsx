import { useEffect, useRef, useState } from "react";
import { ArrowUpRight, ChevronLeft, ChevronRight, FolderOpen, X } from "lucide-react";
import type { FileEntry } from "../../types";
import { fileSize } from "../../lib/finder/format";
import { useQuickLook } from "../../lib/finder/store";
import { mediaUrl, openFile, playableUrl, readTextFile, revealFile } from "../../lib/ipc";
import { EmptyState, IconButton, Portal, Spinner, toast } from "../../ui";
import { MarkdownRenderer } from "../MarkdownRenderer";
import { FileIcon } from "./FileIcon";

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/**
 * Quick Look: one file, large, over everything. Space or Escape closes,
 * arrows go on to the next one.
 */
export function QuickLook() {
  const { entry, all } = useQuickLook();
  const { step, close } = useQuickLook.getState();
  const panel = useRef<HTMLDivElement>(null);
  const open = entry !== null;

  // The keyboard belongs to the preview, and goes back where it was.
  useEffect(() => {
    if (!open) return;
    const back = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    panel.current?.focus();
    return () => back?.focus();
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      const inPlayer = e.target instanceof HTMLMediaElement;
      // In a text the up and down arrows belong to the page, to scroll it.
      const reading = e.target instanceof HTMLElement && e.target.classList.contains("quick-look-page");
      if (e.key === "Escape" || (e.key === " " && !inPlayer)) close();
      else if (e.key === "ArrowRight" || (e.key === "ArrowDown" && !reading)) step(1);
      else if (e.key === "ArrowLeft" || (e.key === "ArrowUp" && !reading)) step(-1);
      else return;
      e.preventDefault();
      e.stopPropagation();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [open, step, close]);

  if (!entry) return null;
  const index = all.findIndex((e) => e.path === entry.path);
  const run = (work: Promise<unknown>) => void work.catch((e) => toast.error("That did not work", { description: errorText(e) }));
  return (
    <Portal>
      <div className="ui-modal-backdrop quick-look-backdrop" onClick={(e) => e.target === e.currentTarget && close()}>
        <div ref={panel} tabIndex={-1} className="quick-look" role="dialog" aria-modal="true" aria-label={entry.name} data-kind={entry.kind}>
          <header>
            <IconButton label="Close" shortcut="escape" icon={<X size={16} />} onClick={close} />
            <h2>{entry.name}</h2>
            <span>{fileSize(entry.size)}</span>
            {all.length > 1 && (
              <>
                <IconButton label="Previous" icon={<ChevronLeft size={16} />} disabled={index <= 0} onClick={() => step(-1)} />
                <IconButton label="Next" icon={<ChevronRight size={16} />} disabled={index >= all.length - 1} onClick={() => step(1)} />
              </>
            )}
            <IconButton label="Show in its folder" icon={<FolderOpen size={16} />} onClick={() => run(revealFile(entry.path))} />
            <IconButton label="Open with its app" icon={<ArrowUpRight size={16} />} onClick={() => run(openFile(entry.path))} />
          </header>
          <Preview key={entry.path} entry={entry} />
        </div>
      </div>
    </Portal>
  );
}

function Preview({ entry }: { entry: FileEntry }) {
  const [content, setContent] = useState<{ url?: string; text?: string | null } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const isText = entry.kind === "text";
  const plays = entry.kind === "video" || entry.kind === "audio";
  const media = entry.kind === "image" || entry.kind === "video" || entry.kind === "audio" || entry.kind === "pdf";
  useEffect(() => {
    if (!isText && !media) return;
    let alive = true;
    let release: (() => void) | undefined;
    const load = async () => {
      if (isText) return { text: await readTextFile(entry.path) };
      if (!plays) return { url: await mediaUrl(entry.path) };
      const ready = await playableUrl(entry.path, entry.size);
      if (!alive) ready.release();
      else release = ready.release;
      return { url: ready.url };
    };
    load()
      .then((c) => alive && setContent(c))
      .catch((e) => alive && setError(errorText(e)));
    return () => {
      alive = false;
      release?.();
    };
  }, [entry.path, entry.size, isText, media, plays]);

  if (error || (!isText && !media) || content?.text === null) {
    return (
      <div className="quick-look-body">
        <FileIcon kind={entry.kind} name={entry.name} size={96} />
        <EmptyState size="sm" title={error ?? "No preview for this kind of file"} />
      </div>
    );
  }
  if (!content) {
    return (
      <div className="quick-look-body">
        <Spinner size={24} label="Loading" />
      </div>
    );
  }
  const failed = () => setError("This file cannot be shown here. Open it with its app.");
  return (
    <div className="quick-look-body">
      {entry.kind === "image" && <img src={content.url} alt={entry.name} onError={failed} />}
      {entry.kind === "video" && <video src={content.url} controls autoPlay onError={failed} />}
      {entry.kind === "audio" && (
        <div className="quick-look-audio">
          <FileIcon kind="audio" name={entry.name} size={128} />
          <audio src={content.url} controls autoPlay onError={failed} />
        </div>
      )}
      {entry.kind === "pdf" && <iframe src={content.url} title={entry.name} />}
      {typeof content.text === "string" &&
        (/\.(md|markdown)$/i.test(entry.name) ? (
          <div className="quick-look-page" tabIndex={0}>
            <MarkdownRenderer content={content.text} allowMedia={false} />
          </div>
        ) : (
          <pre className="quick-look-page" tabIndex={0}>
            {content.text || "This file is empty."}
          </pre>
        ))}
    </div>
  );
}
