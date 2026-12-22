import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent } from "react";
import {
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  ClipboardCopy,
  File,
  FilePlus,
  Folder,
  FolderOpen,
  FolderPlus,
  PencilLine,
  RotateCw,
  SquareTerminal,
  Trash2,
} from "lucide-react";
import { ideCreateDir, ideCreateFile, ideListDir, ideRename, ideTrash } from "../lib/ipc";
import { isDirty, useIdeStore } from "../lib/ideStore";
import { languageForPath } from "../lib/language";
import { languageSign } from "../lib/projects/languages";
import { useProjectsStore } from "../lib/projects/store";
import { isMacPlatform } from "../lib/shortcuts";
import type { FsEntry } from "../types";
import { IconButton, Spinner, confirmAction, cx, toast } from "../ui";
import { ContextMenu, type MenuItem, type MenuState } from "./files/ContextMenu";
import { isViewShown } from "../shell/split";

interface IdeFileTreeProps {
  rootPath: string;
  activePath: string | null;
  onOpenFile: (path: string) => void;
}

/** A name being typed: a new entry in `folder`, or another name for `entry`. */
type Naming = { kind: "file" | "folder"; folder: string } | { kind: "rename"; entry: FsEntry };

interface Row {
  entry: FsEntry;
  depth: number;
}

const parentOf = (path: string) => path.slice(0, path.lastIndexOf("/"));
const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/**
 * The files of the open folder: a tree that loads one level at a time, since
 * real projects are too large to walk at once. Everything works with the
 * mouse, the right-click menu and the keyboard.
 */
export function IdeFileTree({ rootPath, activePath, onOpenFile }: IdeFileTreeProps) {
  const [children, setChildren] = useState<Record<string, FsEntry[]>>({});
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set([rootPath]));
  const [error, setError] = useState<string | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [naming, setNaming] = useState<Naming | null>(null);
  const [menu, setMenu] = useState<MenuState | null>(null);
  const tree = useRef<HTMLDivElement>(null);
  const open = useRef(expanded);
  open.current = expanded;

  const load = useCallback(async (path: string) => {
    try {
      const entries = await ideListDir(path);
      setChildren((prev) => ({ ...prev, [path]: entries }));
      setError(null);
    } catch (e) {
      setError(errorText(e));
    }
  }, []);
  /** Read every open folder again; other programs change files as well. */
  const refresh = useCallback(() => Promise.all([...open.current].map(load)), [load]);

  useEffect(() => {
    setChildren({});
    setExpanded(new Set([rootPath]));
    setError(null);
    setCursor(null);
    setNaming(null);
    void load(rootPath);
    window.addEventListener("focus", refresh);
    // The terminal next door makes files too.
    const timer = window.setInterval(() => {
      if (isViewShown("ide")) void refresh();
    }, 4000);
    return () => {
      window.removeEventListener("focus", refresh);
      window.clearInterval(timer);
    };
  }, [rootPath, load, refresh]);

  const rows = useMemo(() => {
    const out: Row[] = [];
    const walk = (path: string, depth: number) => {
      for (const entry of children[path] ?? []) {
        out.push({ entry, depth });
        if (entry.is_dir && expanded.has(entry.path)) walk(entry.path, depth + 1);
      }
    };
    walk(rootPath, 0);
    return out;
  }, [children, expanded, rootPath]);

  useEffect(() => {
    if (cursor) tree.current?.querySelector(`[data-path="${CSS.escape(cursor)}"]`)?.scrollIntoView?.({ block: "nearest" });
  }, [cursor]);

  const setFolder = (path: string, wide: boolean) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (wide) next.add(path);
      else next.delete(path);
      return next;
    });
    if (wide && !children[path]) void load(path);
  };
  const activate = (entry: FsEntry) => {
    setCursor(entry.path);
    if (entry.is_dir) setFolder(entry.path, !expanded.has(entry.path));
    else onOpenFile(entry.path);
  };
  /** Folder a new entry goes into: the marked one, or the one around it. */
  const targetFolder = () => {
    const current = rows.find((r) => r.entry.path === cursor)?.entry;
    return current ? (current.is_dir ? current.path : parentOf(current.path)) : rootPath;
  };
  const startNew = (kind: "file" | "folder", folder = targetFolder()) => {
    if (folder !== rootPath) setFolder(folder, true);
    setNaming({ kind, folder });
  };

  const finishNaming = async (name: string | null) => {
    const now = naming;
    setNaming(null);
    tree.current?.focus();
    const wanted = name?.trim();
    if (!now || !wanted) return;
    try {
      if (now.kind === "rename") {
        if (wanted === now.entry.name) return;
        const path = await ideRename(now.entry.path, wanted);
        useIdeStore.getState().moved(now.entry.path, path);
        setExpanded((prev) => new Set([...prev].map((p) => (p === now.entry.path || p.startsWith(`${now.entry.path}/`) ? path + p.slice(now.entry.path.length) : p))));
        if (now.entry.is_dir && expanded.has(now.entry.path)) await load(path);
        await load(parentOf(path));
        setCursor(path);
        return;
      }
      // `src/lib/a.ts` makes the folders on the way.
      const parts = wanted.split("/").filter(Boolean);
      let folder = now.folder;
      for (const part of parts.slice(0, -1)) {
        // A closed folder has not been read yet: look before creating it.
        const inside = children[folder] ?? (await ideListDir(folder));
        const known = inside.some((e) => e.is_dir && e.name === part);
        folder = known ? `${folder}/${part}` : await ideCreateDir(`${folder}/${part}`);
        setExpanded((prev) => new Set(prev).add(folder));
        await load(parentOf(folder));
      }
      const path = `${folder}/${parts[parts.length - 1]}`;
      const made = now.kind === "file" ? await ideCreateFile(path, "") : await ideCreateDir(path);
      await load(folder);
      setCursor(made);
      if (now.kind === "file") onOpenFile(made);
    } catch (e) {
      toast.error("That did not work", { description: errorText(e) });
      await refresh();
    }
  };

  const remove = async (entry: FsEntry) => {
    const unsaved = useIdeStore.getState().tabs.some((t) => isDirty(t) && (t.path === entry.path || t.path.startsWith(`${entry.path}/`)));
    const sure = await confirmAction({
      title: `Move “${entry.name}” to the trash?`,
      description: unsaved ? "It has changes that are not saved; they are lost." : "You can bring it back from the trash of your computer.",
      action: "Move to trash",
      danger: true,
    });
    tree.current?.focus();
    if (!sure) return;
    try {
      await ideTrash(entry.path);
      useIdeStore.getState().gone(entry.path);
      const at = rows.findIndex((r) => r.entry.path === entry.path);
      setCursor(rows[at - 1]?.entry.path ?? null);
      await load(parentOf(entry.path));
    } catch (e) {
      toast.error(`Could not remove “${entry.name}”`, { description: errorText(e) });
    }
  };

  const openMenu = (e: MouseEvent, entry: FsEntry | null) => {
    e.preventDefault();
    e.stopPropagation();
    if (entry) setCursor(entry.path);
    const folder = entry ? (entry.is_dir ? entry.path : parentOf(entry.path)) : rootPath;
    const items: MenuItem[] = [
      { label: "New file", icon: <FilePlus size={14} />, onSelect: () => startNew("file", folder) },
      { label: "New folder", icon: <FolderPlus size={14} />, onSelect: () => startNew("folder", folder) },
      { label: "Terminal here", icon: <SquareTerminal size={14} />, onSelect: () => useProjectsStore.getState().openTerminal(folder) },
    ];
    if (entry) {
      const inside = entry.path.slice(rootPath.length + 1);
      items.push(
        { label: "Copy path", icon: <ClipboardCopy size={14} />, separated: true, onSelect: () => void navigator.clipboard.writeText(inside).then(() => toast.success("Path copied")) },
        { label: "Rename", icon: <PencilLine size={14} />, shortcut: "f2", onSelect: () => setNaming({ kind: "rename", entry }) },
        { label: "Move to trash", icon: <Trash2 size={14} />, shortcut: isMacPlatform() ? "mod+backspace" : "delete", separated: true, onSelect: () => void remove(entry) }
      );
    }
    setMenu({ x: e.clientX, y: e.clientY, label: entry?.name ?? "Project", items, opener: tree.current });
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (naming || e.altKey) return;
    const at = rows.findIndex((r) => r.entry.path === cursor);
    const entry = rows[at]?.entry;
    const go = (to: number) => setCursor(rows[Math.max(0, Math.min(rows.length - 1, to))]?.entry.path ?? null);
    const mod = e.metaKey || e.ctrlKey;
    if (mod && e.key === "Backspace") entry && void remove(entry);
    else if (mod) return;
    else if (e.key === "ArrowDown") go(at + 1);
    else if (e.key === "ArrowUp") go(at < 0 ? 0 : at - 1);
    else if (e.key === "Home") go(0);
    else if (e.key === "End") go(rows.length - 1);
    else if (e.key === "ArrowRight" && entry?.is_dir) {
      if (expanded.has(entry.path)) go(at + 1);
      else setFolder(entry.path, true);
    } else if (e.key === "ArrowLeft" && entry) {
      if (entry.is_dir && expanded.has(entry.path)) setFolder(entry.path, false);
      else if (parentOf(entry.path) !== rootPath) setCursor(parentOf(entry.path));
    } else if ((e.key === "Enter" || e.key === " ") && entry) activate(entry);
    else if (e.key === "F2" && entry) setNaming({ kind: "rename", entry });
    else if (e.key === "Delete" && entry) void remove(entry);
    else return;
    e.preventDefault();
  };

  const field = (depth: number, kind: "file" | "folder", value: string) => (
    <div className="ide-tree-row" style={{ paddingLeft: depth * 12 + 8 }}>
      <span className="ide-tree-chevron" />
      {kind === "folder" ? <Folder size={14} className="ide-tree-icon ide-tree-icon-dir" /> : <File size={14} className="ide-tree-icon" />}
      <NameField initial={value} label={value ? `New name for ${value}` : kind === "file" ? "Name of the new file" : "Name of the new folder"} onDone={finishNaming} />
    </div>
  );
  const newIn = (folder: string) => naming && naming.kind !== "rename" && naming.folder === folder;

  return (
    <div className="ide-tree" onContextMenu={(e) => openMenu(e, null)}>
      <div className="ide-tree-header" title={rootPath}>
        <span>{rootPath.split("/").filter(Boolean).pop() ?? rootPath}</span>
        <IconButton size="sm" label="New file" icon={<FilePlus size={14} />} onClick={() => startNew("file")} />
        <IconButton size="sm" label="New folder" icon={<FolderPlus size={14} />} onClick={() => startNew("folder")} />
        <IconButton size="sm" label="Read again" icon={<RotateCw size={14} />} onClick={() => void refresh()} />
        <IconButton size="sm" label="Close all folders" icon={<ChevronsDownUp size={14} />} onClick={() => setExpanded(new Set([rootPath]))} />
      </div>
      {error && (
        <div className="ide-tree-error" role="alert">
          {error}
        </div>
      )}
      {!children[rootPath] && !error && (
        <div className="ide-tree-loading">
          <Spinner size={14} /> Loading…
        </div>
      )}
      <div ref={tree} role="tree" aria-label="Project files" tabIndex={0} className="ide-tree-rows" onKeyDown={onKeyDown}>
        {naming && newIn(rootPath) && field(0, naming.kind === "folder" ? "folder" : "file", "")}
        {rows.map(({ entry, depth }) => {
          const wide = entry.is_dir && expanded.has(entry.path);
          if (naming?.kind === "rename" && naming.entry.path === entry.path) {
            return <div key={entry.path}>{field(depth, entry.is_dir ? "folder" : "file", entry.name)}</div>;
          }
          return (
            <div key={entry.path} role="none">
              <div
                role="treeitem"
                aria-level={depth + 1}
                aria-expanded={entry.is_dir ? wide : undefined}
                aria-selected={cursor === entry.path}
                data-path={entry.path}
                className={cx("ide-tree-row", activePath === entry.path && "ide-tree-row-active", cursor === entry.path && "is-cursor")}
                style={{ paddingLeft: depth * 12 + 8 }}
                title={entry.path}
                onClick={() => {
                  tree.current?.focus();
                  activate(entry);
                }}
                onContextMenu={(e) => openMenu(e, entry)}
              >
                <span className="ide-tree-chevron" aria-hidden="true">
                  {entry.is_dir && (wide ? <ChevronDown size={14} /> : <ChevronRight size={14} />)}
                </span>
                {entry.is_dir ? (
                  wide ? (
                    <FolderOpen size={14} className="ide-tree-icon ide-tree-icon-dir" aria-hidden="true" />
                  ) : (
                    <Folder size={14} className="ide-tree-icon ide-tree-icon-dir" aria-hidden="true" />
                  )
                ) : (
                  <File size={14} className="ide-tree-icon" style={{ color: languageSign(languageForPath(entry.path)).color }} aria-hidden="true" />
                )}
                <span className="ide-tree-name">{entry.name}</span>
              </div>
              {naming && wide && newIn(entry.path) && field(depth + 1, naming.kind === "folder" ? "folder" : "file", "")}
            </div>
          );
        })}
      </div>
      {menu && <ContextMenu menu={menu} onClose={() => setMenu(null)} />}
    </div>
  );
}

/** Enter takes the name, Escape or leaving it empty does not. */
function NameField({ initial, label, onDone }: { initial: string; label: string; onDone: (name: string | null) => void }) {
  const [name, setName] = useState(initial);
  const input = useRef<HTMLInputElement>(null);
  const finished = useRef(false);
  useEffect(() => {
    input.current?.focus();
    const dot = initial.lastIndexOf(".");
    input.current?.setSelectionRange(0, dot > 0 ? dot : initial.length);
  }, [initial]);
  const finish = (value: string | null) => {
    if (finished.current) return;
    finished.current = true;
    onDone(value);
  };
  return (
    <input
      ref={input}
      className="ide-tree-field"
      aria-label={label}
      value={name}
      spellCheck={false}
      onChange={(e) => setName(e.target.value)}
      onBlur={() => finish(name)}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Enter") finish(name);
        if (e.key === "Escape") finish(null);
      }}
    />
  );
}
