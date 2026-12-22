import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { Folder, FolderInput } from "lucide-react";
import { Button, Modal, SearchField } from "../../ui";
import { moveItem, reportError } from "../../lib/files/actions";
import { displayName, isSameOrInside, parentRel, relPath } from "../../lib/files/paths";
import { useFilesStore } from "../../lib/files/store";
import { useAetherStore } from "../../lib/store";

/** Folders `item` can move into: not its own folder, itself or below it. */
export function moveTargets(folders: string[], itemRel: string, isDir: boolean): string[] {
  const current = parentRel(itemRel);
  return ["", ...folders].filter((f) => f !== current && !(isDir && isSameOrInside(f, itemRel)));
}

/** "Move to…": pick a folder from a filterable list. */
export function MoveDialog({ path, isDir, onClose }: { path: string; isDir: boolean; onClose: () => void }) {
  const folders = useFilesStore((s) => s.folders);
  const vaultPath = useAetherStore((s) => s.vaultPath);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const search = useRef<HTMLDivElement>(null);
  const q = query.trim().toLowerCase();
  const targets = moveTargets(folders, relPath(path, vaultPath), isDir).filter((f) =>
    (f || "notes folder").toLowerCase().includes(q)
  );
  const index = Math.min(active, targets.length - 1);

  useEffect(() => void useFilesStore.getState().refreshFolders(), []);
  useEffect(() => {
    search.current?.querySelector("input")?.focus();
  }, []);

  const move = (folder: string) => {
    onClose();
    void moveItem(path, folder).catch(reportError("Could not move"));
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (targets.length) setActive((index + (e.key === "ArrowDown" ? 1 : -1) + targets.length) % targets.length);
    } else if (e.key === "Enter" && (e.target as HTMLElement).tagName === "INPUT" && index >= 0) {
      e.preventDefault();
      move(targets[index]);
    }
  };

  return (
    <Modal
      open
      onClose={onClose}
      size="sm"
      icon={FolderInput}
      title={`Move "${displayName(path)}"`}
      footer={
        <Button variant="ghost" onClick={onClose}>
          Cancel
        </Button>
      }
    >
      <div ref={search} onKeyDown={onKeyDown}>
        <SearchField
          value={query}
          onChange={(v) => {
            setQuery(v);
            setActive(0);
          }}
          placeholder="Filter folders…"
          aria-label="Filter folders"
        />
        <div className="files-folder-list" role="listbox" aria-label="Folders">
          {targets.map((folder, i) => (
            <button
              key={folder}
              type="button"
              role="option"
              aria-selected={i === index}
              className={`ui-menu-item${i === index ? " is-active" : ""}`}
              onClick={() => move(folder)}
              onMouseEnter={() => setActive(i)}
            >
              <Folder size={14} />
              <span>{folder || "Notes folder"}</span>
            </button>
          ))}
        </div>
        {targets.length === 0 && <p className="files-hint">No folder matches.</p>}
      </div>
    </Modal>
  );
}
