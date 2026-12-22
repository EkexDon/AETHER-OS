import { useEffect, useRef, useState } from "react";
import { renameItem, reportError } from "../../lib/files/actions";
import { nameProblem } from "../../lib/files/paths";
import { useFilesStore } from "../../lib/files/store";
import { toast } from "../../ui";

/** The inline name field of a tree row: Enter or leaving saves, Escape cancels. */
export function TreeRename({ path, name, isDir }: { path: string; name: string; isDir: boolean }) {
  const [value, setValue] = useState(name);
  const input = useRef<HTMLInputElement>(null);
  const done = useRef(false);

  useEffect(() => {
    input.current?.focus();
    input.current?.select();
  }, []);

  const finish = (save: boolean, refocus: boolean) => {
    if (done.current) return;
    const problem = save ? nameProblem(value, isDir ? "folder" : "note") : null;
    // Enter on a bad name keeps the field open; leaving it gives up.
    if (problem) {
      toast.error("Cannot rename", { description: problem });
      if (refocus) return;
    }
    done.current = true;
    const row = refocus ? input.current?.closest<HTMLElement>("[role=treeitem]") : null;
    useFilesStore.getState().setRenaming(null);
    row?.focus();
    if (save && !problem && value !== name) void renameItem(path, value).catch(reportError("Could not rename"));
  };

  return (
    <input
      ref={input}
      className="files-rename-input"
      aria-label={`New name for ${name}`}
      value={value}
      spellCheck={false}
      draggable={false}
      onChange={(e) => setValue(e.target.value)}
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Enter") finish(true, true);
        else if (e.key === "Escape") finish(false, true);
      }}
      onBlur={() => finish(true, false)}
    />
  );
}
