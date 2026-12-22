import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronRight,
  ChevronsDownUp,
  Copy,
  ExternalLink,
  FilePlus2,
  FileText,
  Folder,
  FolderInput,
  FolderOpen,
  FolderPlus,
  Link2,
  MoreHorizontal,
  PencilLine,
  Pin,
  PinOff,
  Trash2,
} from "lucide-react";
import { useAetherStore } from "../lib/store";
import { countPins, findPin, usePinsStore } from "../lib/pinsStore";
import { EmptyState, IconButton, SearchField } from "../ui";
import { useShellStore } from "../shell/shellStore";
import { PinsPanel } from "./home/PinsPanel";
import { ContextMenu, type MenuItem, type MenuState } from "./files/ContextMenu";
import { TreeRename } from "./files/TreeRename";
import {
  copyWikilink,
  createNoteIn,
  duplicateItem,
  folderPath,
  moveItem,
  openNote,
  reportError,
  togglePin,
  trashItem,
} from "../lib/files/actions";
import { useFilesStore } from "../lib/files/store";
import { parentRel, relPath } from "../lib/files/paths";

/** localStorage key of the collapsed state of the sidebar's "Pinned" section. */
export const SIDEBAR_PINS_COLLAPSED_KEY = "aether-sidebar-pins-collapsed";

function readCollapsed(): boolean {
  try {
    return window.localStorage.getItem(SIDEBAR_PINS_COLLAPSED_KEY) === "1";
  } catch {
    return false;
  }
}

function writeCollapsed(collapsed: boolean): void {
  try {
    window.localStorage.setItem(SIDEBAR_PINS_COLLAPSED_KEY, collapsed ? "1" : "0");
  } catch {
    // storage unavailable — the state still applies for this session
  }
}

/**
 * Pins (notes, projects, commands, chats, links) above the note tree, under
 * a collapsible "Pinned" header whose state persists. Hidden without pins.
 */
export function SidebarPins() {
  const total = usePinsStore((s) => countPins(s.groups));
  const [collapsed, setCollapsed] = useState(readCollapsed);
  if (total === 0) return null;

  const toggle = () => {
    const next = !collapsed;
    writeCollapsed(next);
    setCollapsed(next);
  };

  return (
    <section className={`sidebar-pins${collapsed ? " is-collapsed" : ""}`} aria-label="Pinned">
      <div className="sidebar-header sidebar-pins-header">
        <button
          type="button"
          className="sidebar-section-toggle"
          aria-expanded={!collapsed}
          aria-controls="sidebar-pins-body"
          onClick={toggle}
        >
          <span className={`tree-chevron${collapsed ? "" : " is-open"}`} aria-hidden="true">
            <ChevronRight size={14} />
          </span>
          <span className="sidebar-title">
            Pinned
            <span className="sidebar-count">{total}</span>
          </span>
        </button>
      </div>
      {!collapsed && (
        <div className="sidebar-pins-body" id="sidebar-pins-body">
          <PinsPanel variant="compact" className="sidebar-pins-panel" />
        </div>
      )}
    </section>
  );
}

/** Arrow keys, Home and End move between the visible rows. */
function moveInTree(e: React.KeyboardEvent<HTMLDivElement>) {
  const row = e.target as HTMLElement;
  if (row.getAttribute("role") !== "treeitem" || e.altKey || e.metaKey || e.ctrlKey) return;
  const rows = [...e.currentTarget.querySelectorAll<HTMLElement>("[role=treeitem]")];
  const at = rows.indexOf(row);
  const parent = row.closest("[role=group]")?.previousElementSibling as HTMLElement | null | undefined;
  const open = row.getAttribute("aria-expanded");
  const target =
    e.key === "ArrowDown" ? rows[at + 1]
    : e.key === "ArrowUp" ? rows[at - 1]
    : e.key === "Home" ? rows[0]
    : e.key === "End" ? rows[rows.length - 1]
    : e.key === "ArrowRight" && open === "true" ? rows[at + 1]
    : e.key === "ArrowLeft" && open !== "true" ? parent
    : undefined;
  // A row that just opened or closed already handled the key.
  if (!target || e.defaultPrevented) return;
  e.preventDefault();
  target.focus();
}

/** Drag data type of a tree row. */
const DRAG_TYPE = "application/x-aether-item";

/** The vault-relative folder a tree node is, or is in (for notes). */
function folderOf(node: TreeNodeData, vaultPath: string | null): string {
  return node.isDir ? node.path.slice(1) : parentRel(relPath(node.path, vaultPath));
}

/** Absolute path of a tree node (folder keys are vault-relative). */
function itemPath(node: TreeNodeData): string {
  return node.isDir ? folderPath(node.path) : node.path;
}

const trash = (node: TreeNodeData) => void trashItem(itemPath(node)).catch(reportError("Could not move to the trash"));

function noteMenu(node: TreeNodeData): MenuItem[] {
  const files = useFilesStore.getState();
  const pinned = findPin(usePinsStore.getState().groups, "note", node.path) !== undefined;
  return [
    { label: "Open", icon: <ExternalLink size={14} />, onSelect: () => openNote(node.path) },
    { label: "Rename", icon: <PencilLine size={14} />, shortcut: "f2", onSelect: () => files.setRenaming(node.path) },
    {
      label: "Move to…",
      icon: <FolderInput size={14} />,
      onSelect: () => files.openDialog({ kind: "move", path: node.path, isDir: false }),
    },
    {
      label: "Duplicate",
      icon: <Copy size={14} />,
      onSelect: () => void duplicateItem(node.path).catch(reportError("Could not duplicate the note")),
    },
    {
      label: "Copy wikilink",
      icon: <Link2 size={14} />,
      separated: true,
      onSelect: () => void copyWikilink(node.path).catch(reportError("Could not copy the link")),
    },
    {
      label: pinned ? "Unpin" : "Pin",
      icon: pinned ? <PinOff size={14} /> : <Pin size={14} />,
      onSelect: () => togglePin(node.path),
    },
    {
      label: "Move to trash",
      icon: <Trash2 size={14} />,
      shortcut: "delete",
      separated: true,
      onSelect: () => trash(node),
    },
  ];
}

function folderMenu(node: TreeNodeData): MenuItem[] {
  const files = useFilesStore.getState();
  return [
    {
      label: "New note here",
      icon: <FilePlus2 size={14} />,
      onSelect: () => void createNoteIn(node.path.slice(1)).catch(reportError("Could not create the note")),
    },
    {
      label: "New folder",
      icon: <FolderPlus size={14} />,
      onSelect: () => files.openDialog({ kind: "newFolder", parent: node.path.slice(1) }),
    },
    {
      label: "Rename",
      icon: <PencilLine size={14} />,
      shortcut: "f2",
      separated: true,
      onSelect: () => files.setRenaming(node.path),
    },
    {
      label: "Move to…",
      icon: <FolderInput size={14} />,
      onSelect: () => files.openDialog({ kind: "move", path: folderPath(node.path), isDir: true }),
    },
    {
      label: "Move to trash",
      icon: <Trash2 size={14} />,
      shortcut: "delete",
      separated: true,
      onSelect: () => trash(node),
    },
  ];
}

export function VaultSidebar({ width = 240 }: { width?: number }) {
  const { vaultNotes, selectedNotePath, selectNote, setView, vaultPath } = useAetherStore();
  const openNewNote = useShellStore((s) => s.setNewNoteOpen);
  const { folders, expanded, renaming, setExpanded, openDialog, refreshFolders } = useFilesStore();
  const [query, setQuery] = useState("");
  const [menu, setMenu] = useState<MenuState | null>(null);
  const closeMenu = useCallback(() => setMenu(null), []);
  const dragged = useRef<TreeNodeData | null>(null);
  const [dropTarget, setDropTarget] = useState<string | null>(null);

  // Open folders are remembered only while the sidebar is shown.
  useEffect(() => () => setExpanded(() => new Set()), [setExpanded]);

  useEffect(() => {
    if (vaultPath) void refreshFolders();
  }, [vaultNotes, vaultPath, refreshFolders]);

  const filtered = useMemo(() => {
    if (!query.trim()) return vaultNotes;
    const q = query.toLowerCase();
    // The folder counts too: "daily" lists what is in that folder.
    return vaultNotes.filter((n) => relPath(n.path, vaultPath).toLowerCase().replace(/\.md$/, "").includes(q));
  }, [vaultNotes, query, vaultPath]);

  // While filtering, every folder with a match is open (matches must not hide
  // in collapsed folders); folders closed during the search stay closed until
  // the query changes.
  const filtering = query.trim().length > 0;
  const tree = useMemo(
    () => buildTree(filtered, vaultPath, filtering ? [] : folders),
    [filtered, vaultPath, filtering, folders]
  );
  const [collapsedWhileFiltering, setCollapsedWhileFiltering] = useState<Set<string>>(new Set());
  useEffect(() => setCollapsedWhileFiltering(new Set()), [query]);
  const shownExpanded = useMemo(
    () => (filtering ? new Set(treeDirs(tree).filter((d) => !collapsedWhileFiltering.has(d))) : expanded),
    [filtering, tree, collapsedWhileFiltering, expanded]
  );

  // Reveal the open note (opened from the launcher, a link, a plugin…).
  useEffect(() => {
    if (!selectedNotePath) return;
    const dirs = ancestorDirs(selectedNotePath, vaultPath);
    if (dirs.length === 0) return;
    setExpanded((prev) => (dirs.every((d) => prev.has(d)) ? prev : new Set([...prev, ...dirs])));
  }, [selectedNotePath, vaultPath, setExpanded]);

  const handleSelect = (path: string) => {
    selectNote(path);
    setView("editor");
  };

  const toggle = (dir: string) => {
    const flip = (prev: Set<string>) => {
      const next = new Set(prev);
      if (next.has(dir)) next.delete(dir);
      else next.add(dir);
      return next;
    };
    if (filtering) setCollapsedWhileFiltering(flip);
    else setExpanded(flip);
  };

  /** Where the dragged row would go in `folder`; `false` when that is a no-op or impossible. */
  const canDrop = (folder: string) => {
    const node = dragged.current;
    if (!node) return false;
    const rel = node.isDir ? node.path.slice(1) : relPath(node.path, vaultPath);
    return folder !== parentRel(rel) && !(node.isDir && (folder === rel || folder.startsWith(`${rel}/`)));
  };

  const dnd: TreeDnd = {
    target: dropTarget,
    start: (node, e) => {
      dragged.current = node;
      e.dataTransfer.setData(DRAG_TYPE, node.path);
      e.dataTransfer.effectAllowed = "move";
    },
    end: () => {
      dragged.current = null;
      setDropTarget(null);
    },
    over: (folder, e) => {
      if (!e.dataTransfer.types.includes(DRAG_TYPE)) return;
      e.stopPropagation();
      if (!canDrop(folder)) return setDropTarget(null);
      e.preventDefault();
      setDropTarget(folder);
    },
    drop: (folder, e) => {
      if (!e.dataTransfer.types.includes(DRAG_TYPE)) return;
      e.preventDefault();
      e.stopPropagation();
      const node = dragged.current;
      const allowed = canDrop(folder);
      dnd.end();
      if (node && allowed) void moveItem(itemPath(node), folder).catch(reportError("Could not move"));
    },
  };

  const openMenu = (node: TreeNodeData, row: HTMLElement, at?: { x: number; y: number }) => {
    const box = row.getBoundingClientRect();
    setMenu({
      x: at?.x ?? box.left + 24,
      y: at?.y ?? box.bottom,
      label: `Actions for ${node.name}`,
      items: node.isDir ? folderMenu(node) : noteMenu(node),
      opener: row,
    });
  };

  const openRootMenu = (e: React.MouseEvent) => {
    e.preventDefault();
    if (!vaultPath) return;
    setMenu({
      x: e.clientX,
      y: e.clientY,
      label: "More actions",
      opener: null,
      items: [
        { label: "New note", icon: <FilePlus2 size={14} />, onSelect: () => openNewNote(true) },
        { label: "New folder", icon: <FolderPlus size={14} />, onSelect: () => openDialog({ kind: "newFolder", parent: "" }) },
      ],
    });
  };

  return (
    <aside className="vault-sidebar" style={{ width, minWidth: width }} aria-label="Vault">
      <SidebarPins />
      <div className="sidebar-header">
        <span className="sidebar-title">
          Notes
          <span className="sidebar-count">{vaultNotes.length}</span>
        </span>
        <span className="sidebar-header-actions">
          {expanded.size > 0 && !filtering && (
            <IconButton
              label="Collapse all folders"
              size="sm"
              icon={<ChevronsDownUp size={14} />}
              onClick={() => setExpanded(() => new Set())}
            />
          )}
          <IconButton
            label="New folder"
            size="sm"
            icon={<FolderPlus size={14} />}
            disabled={!vaultPath}
            onClick={() => openDialog({ kind: "newFolder", parent: "" })}
          />
          <IconButton
            label="New note"
            shortcut="mod+n"
            size="sm"
            icon={<FilePlus2 size={14} />}
            onClick={() => openNewNote(true)}
          />
        </span>
      </div>
      <div className="sidebar-search">
        <SearchField
          value={query}
          onChange={setQuery}
          placeholder="Search notes…"
          size="sm"
          className="sidebar-search-input"
        />
      </div>
      <div
        className={`sidebar-tree${dropTarget === "" ? " is-drop-target" : ""}`}
        role="tree"
        aria-label="Notes"
        onContextMenu={openRootMenu}
        onKeyDown={moveInTree}
        onDragOver={(e) => dnd.over("", e)}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropTarget(null);
        }}
        onDrop={(e) => dnd.drop("", e)}
      >
        {tree.length === 0 && (
          <EmptyState
            size="sm"
            icon={FileText}
            title="No notes found"
            description={query.trim() ? "Try a different name." : "Create a note or choose a notes folder in Settings."}
            className="sidebar-empty"
          />
        )}
        {tree.map((node) => (
          <TreeNode
            key={node.path}
            node={node}
            depth={0}
            expanded={shownExpanded}
            onToggle={toggle}
            onSelect={handleSelect}
            selectedPath={selectedNotePath}
            renaming={renaming}
            onMenu={openMenu}
            dnd={dnd}
            vaultPath={vaultPath}
          />
        ))}
      </div>
      {vaultPath && (
        <button type="button" className="files-trash-row" onClick={() => openDialog({ kind: "trash" })}>
          <Trash2 size={14} />
          <span>Trash</span>
        </button>
      )}
      {menu && <ContextMenu menu={menu} onClose={closeMenu} />}
    </aside>
  );
}

export interface TreeNodeData {
  name: string;
  path: string;
  isDir: boolean;
  children: TreeNodeData[];
}

/**
 * Build the folder tree. Paths are shown relative to the vault root, so the
 * tree starts at the vault's own folders instead of `/Users/...`.
 */
export function buildTree(
  notes: { path: string; name: string }[],
  vaultRoot?: string | null,
  folders: string[] = []
): TreeNodeData[] {
  const root: TreeNodeData[] = [];
  const prefix = vaultRoot ? vaultRoot.replace(/[\\/]+$/, "") + "/" : null;
  /** The folder node for `parts[0..=i]` among `siblings`, created if missing. */
  const dir = (siblings: TreeNodeData[], parts: string[], i: number): TreeNodeData => {
    let node = siblings.find((c) => c.isDir && c.name === parts[i]);
    if (!node) {
      node = { name: parts[i], path: "/" + parts.slice(0, i + 1).join("/"), isDir: true, children: [] };
      siblings.push(node);
    }
    return node;
  };
  for (const folder of folders) {
    const parts = folder.split("/");
    let current = root;
    for (let i = 0; i < parts.length; i++) current = dir(current, parts, i).children;
  }
  for (const note of notes) {
    const rel = prefix && note.path.startsWith(prefix) ? note.path.slice(prefix.length) : note.path;
    const parts = rel.split("/").filter(Boolean);
    let current = root;
    for (let i = 0; i < parts.length - 1; i++) current = dir(current, parts, i).children;
    const file = parts[parts.length - 1];
    if (file) current.push({ name: file.replace(/\.md$/i, ""), path: note.path, isDir: false, children: [] });
  }
  return sortTree(root);
}

/** Every folder path of a tree (depth first). */
export function treeDirs(nodes: TreeNodeData[]): string[] {
  const out: string[] = [];
  for (const node of nodes) {
    if (!node.isDir) continue;
    out.push(node.path);
    out.push(...treeDirs(node.children));
  }
  return out;
}

/** Tree folder paths (`/01-Projects`, `/01-Projects/app`) that contain `notePath`. */
export function ancestorDirs(notePath: string, vaultRoot?: string | null): string[] {
  const prefix = vaultRoot ? vaultRoot.replace(/[\\/]+$/, "") + "/" : null;
  const rel = prefix && notePath.startsWith(prefix) ? notePath.slice(prefix.length) : null;
  if (!rel) return [];
  const parts = rel.split("/").filter(Boolean).slice(0, -1);
  return parts.map((_, i) => "/" + parts.slice(0, i + 1).join("/"));
}

/** Folders first, then notes; each alphabetically (natural number order). */
function sortTree(nodes: TreeNodeData[]): TreeNodeData[] {
  nodes.sort((a, b) =>
    a.isDir !== b.isDir ? (a.isDir ? -1 : 1) : a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" })
  );
  for (const n of nodes) if (n.children.length > 0) sortTree(n.children);
  return nodes;
}

interface TreeDnd {
  /** Folder the drag is over (`""` = root). */
  target: string | null;
  start: (node: TreeNodeData, e: React.DragEvent) => void;
  end: () => void;
  over: (folder: string, e: React.DragEvent) => void;
  drop: (folder: string, e: React.DragEvent) => void;
}

interface TreeNodeProps {
  node: TreeNodeData;
  depth: number;
  expanded: Set<string>;
  onToggle: (dir: string) => void;
  onSelect: (path: string) => void;
  selectedPath: string | null;
  renaming: string | null;
  onMenu: (node: TreeNodeData, row: HTMLElement, at?: { x: number; y: number }) => void;
  dnd: TreeDnd;
  vaultPath: string | null;
}

function TreeNode(props: TreeNodeProps) {
  const { node, depth, expanded, onToggle, onSelect, selectedPath, renaming, onMenu, dnd, vaultPath } = props;
  const isExpanded = node.isDir && expanded.has(node.path);
  const isSelected = !node.isDir && selectedPath === node.path;
  const isRenaming = renaming === node.path;
  const folder = folderOf(node, vaultPath);
  const activate = () => (node.isDir ? onToggle(node.path) : onSelect(node.path));

  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget) return;
    if (e.key === "Enter" || e.key === " ") activate();
    else if (node.isDir && e.key === "ArrowRight" && !isExpanded) onToggle(node.path);
    else if (node.isDir && e.key === "ArrowLeft" && isExpanded) onToggle(node.path);
    else if (e.key === "F2") useFilesStore.getState().setRenaming(node.path);
    else if (e.key === "Delete" || (e.key === "Backspace" && e.metaKey)) trash(node);
    else if (e.key === "ContextMenu" || (e.key === "F10" && e.shiftKey)) onMenu(node, e.currentTarget);
    else return;
    e.preventDefault();
  };

  const row = (
    <div
      className={`tree-row ${node.isDir ? "tree-dir" : "tree-file"}${isSelected ? " tree-selected" : ""}${
        node.isDir && dnd.target === folder ? " is-drop-target" : ""
      }`}
      role="treeitem"
      aria-expanded={node.isDir ? isExpanded : undefined}
      aria-selected={node.isDir ? undefined : isSelected}
      tabIndex={0}
      style={{ paddingLeft: depth * 14 + (node.isDir ? 6 : 25) }}
      title={node.isDir ? undefined : node.path}
      draggable={!isRenaming}
      onClick={activate}
      onKeyDown={onKeyDown}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
        const pointer = e.clientX || e.clientY;
        onMenu(node, e.currentTarget, pointer ? { x: e.clientX, y: e.clientY } : undefined);
      }}
      onDragStart={(e) => dnd.start(node, e)}
      onDragEnd={dnd.end}
      onDragOver={(e) => dnd.over(folder, e)}
      onDrop={(e) => dnd.drop(folder, e)}
    >
      {node.isDir && (
        <span className={`tree-chevron${isExpanded ? " is-open" : ""}`}>
          <ChevronRight size={14} />
        </span>
      )}
      {!node.isDir ? (
        <FileText size={14} className="tree-file-icon" />
      ) : isExpanded ? (
        <FolderOpen size={14} className="tree-folder-icon" />
      ) : (
        <Folder size={14} className="tree-folder-icon" />
      )}
      {isRenaming ? (
        <TreeRename path={itemPath(node)} name={node.name} isDir={node.isDir} />
      ) : (
        <>
          <span className="files-row-name">{node.name}</span>
          <button
            type="button"
            className="files-row-more"
            aria-label={`Actions for ${node.name}`}
            aria-haspopup="menu"
            tabIndex={-1}
            onClick={(e) => {
              e.stopPropagation();
              onMenu(node, e.currentTarget.parentElement as HTMLElement);
            }}
          >
            <MoreHorizontal size={14} />
          </button>
        </>
      )}
    </div>
  );

  if (!node.isDir) return row;
  return (
    <div className="tree-node" role="none">
      {row}
      {isExpanded && (
        <div role="group">
          {node.children.map((child) => (
            <TreeNode {...props} key={child.path} node={child} depth={depth + 1} />
          ))}
        </div>
      )}
    </div>
  );
}
