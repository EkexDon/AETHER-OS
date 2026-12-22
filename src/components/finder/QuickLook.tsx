import { useEffect, useRef, useState } from "react";
import { ArrowUpRight, ChevronLeft, ChevronRight, Columns2, FolderOpen, X } from "lucide-react";
import type { FileEntry } from "../../types";
import { fileSize } from "../../lib/finder/format";
import { isReadable, readBeside } from "../../lib/finder/reading";
import { useQuickLook } from "../../lib/finder/store";
import { openFile, revealFile } from "../../lib/ipc";
import { IconButton, Portal, toast } from "../../ui";
import { Preview } from "./Preview";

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
      // Writing in a text: every key belongs to the field.
      if (e.target instanceof HTMLTextAreaElement) return;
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
            {isReadable(entry) && (
              <IconButton
                label="Read beside"
                icon={<Columns2 size={16} />}
                onClick={() => {
                  close();
                  readBeside(entry);
                }}
              />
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
