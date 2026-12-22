import { useEffect, useMemo, useRef, useState, type DragEvent, type KeyboardEvent, type MouseEvent } from "react";
import {
  ArrowDownAZ,
  ChevronLeft,
  ChevronRight,
  Clapperboard,
  Cloud,
  Clipboard as ClipboardIcon,
  Copy,
  CopyPlus,
  Download,
  FileArchive,
  FilePlus,
  Eye,
  ExternalLink,
  Folder,
  FolderPlus,
  HardDrive,
  House,
  Image,
  LayoutGrid,
  Monitor,
  Music,
  PencilLine,
  Rows3,
  Scissors,
  SquareTerminal,
  Trash2,
  X,
  type LucideIcon,
} from "lucide-react";
import type { FileEntry, FilePlace } from "../../types";
import { fileSize, kindLabel, PREVIEWABLE } from "../../lib/finder/format";
import { openEntry, useFinderStore, useQuickLook, type FileSort } from "../../lib/finder/store";
import { relativeTime } from "../../lib/home/format";
import { addFilePlace, openFile, removeFilePlace, revealFile } from "../../lib/ipc";
import { canPickFolder, pickFolder } from "../../lib/onboarding/vaultActions";
import { useProjectsStore } from "../../lib/projects/store";
import { isMacPlatform } from "../../lib/shortcuts";
import { Button, EmptyState, IconButton, Menu, MenuAction, Popover, SearchField, Spinner, cx, toast } from "../../ui";
import { ContextMenu, type MenuItem, type MenuState } from "../files/ContextMenu";
import { useNow } from "../home/hooks";
import { FileIcon } from "./FileIcon";
import { Thumb } from "./Thumb";
import { fileManagerName } from "../../lib/paths";

const DRAG_TYPE = "application/x-aether-files";
const ICONS: Record<string, LucideIcon> = {
  home: House,
  desktop: Monitor,
  documents: Folder,
  downloads: Download,
  pictures: Image,
  music: Music,
  movies: Clapperboard,
  cloud: Cloud,
  volume: HardDrive,
};
const SORTS: { id: FileSort; label: string }[] = [
  { id: "name", label: "Name" },
  { id: "modified", label: "Last changed" },
  { id: "size", label: "Size" },
  { id: "kind", label: "Kind" },
];

const COLUMNS: { id: FileSort; label: string }[] = [
  { id: "name", label: "Name" },
  { id: "modified", label: "Changed" },
  { id: "size", label: "Size" },
  { id: "kind", label: "Kind" },
];

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));
const report = (what: string) => (e: unknown) => toast.error(what, { description: errorText(e) });

const byName = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

/** A listing arrives in name order; search results arrive newest first. */
function sorted(entries: FileEntry[], sort: FileSort, searched: boolean): FileEntry[] {
  if (sort === "name" && !searched) return entries;
  const by: Record<FileSort, (a: FileEntry, b: FileEntry) => number> = {
    name: (a, b) => byName.compare(a.name, b.name),
    modified: (a, b) => b.modified - a.modified,
    size: (a, b) => b.size - a.size,
    kind: (a, b) => kindLabel(a.kind, a.name).localeCompare(kindLabel(b.kind, b.name)),
  };
  return [...entries].sort((a, b) => Number(b.kind === "folder") - Number(a.kind === "folder") || by[sort](a, b));
}

/** Files — the person's own folders, the way a file manager shows them. */
export function FilesView() {
  const enabled = useFinderStore((s) => s.enabled);
  const { init, allow } = useFinderStore.getState();
  useEffect(() => {
    void init();
    const again = () => void useFinderStore.getState().refresh();
    window.addEventListener("focus", again);
    return () => window.removeEventListener("focus", again);
  }, [init]);

  if (enabled === null) return <div className="view" />;
  if (!enabled) return <FilesGate onAllow={() => void allow()} />;
  return (
    <div className="view finder">
      <Places />
      <FolderPane />
    </div>
  );
}

/** Shown until the person lets AETHER at their folders. */
export function FilesGate({ onAllow }: { onAllow: () => void }) {
  return (
    <div className="view finder-gate">
      <FileIcon kind="folder" name="" size={112} />
      <h1>Your files, right here</h1>
      <p>Browse, preview and tidy up without leaving AETHER. Your computer asks you once whether that is all right. Hidden and system folders stay closed.</p>
      <Button variant="primary" onClick={onAllow}>
        Open my folders
      </Button>
    </div>
  );
}

/** Makes an element a place to drop files on. */
function useFileDrop(folder: string | null) {
  const [over, setOver] = useState(false);
  if (folder === null) return { over: false, props: {} };
  return {
    over,
    props: {
      onDragOver: (e: DragEvent) => {
        if (!e.dataTransfer.types.includes(DRAG_TYPE)) return;
        e.preventDefault();
        e.stopPropagation();
        e.dataTransfer.dropEffect = e.altKey ? "copy" : "move";
        setOver(true);
      },
      onDragLeave: () => setOver(false),
      onDrop: (e: DragEvent) => {
        setOver(false);
        const raw = e.dataTransfer.getData(DRAG_TYPE);
        if (!raw) return;
        e.preventDefault();
        e.stopPropagation();
        void useFinderStore.getState().drop(JSON.parse(raw) as string[], folder, e.altKey);
      },
    },
  };
}

function Places() {
  const places = useFinderStore((s) => s.places);
  const here = useFinderStore((s) => s.listing?.trail[0]?.path);
  const add = async () => {
    const path = canPickFolder() ? await pickFolder("Add a folder to Files") : null;
    if (path) useFinderStore.setState({ places: await addFilePlace(path) });
  };
  return (
    <nav className="finder-places" aria-label="Places">
      {places.map((place) => (
        <PlaceRow key={place.path} place={place} current={place.path === here} />
      ))}
      <button type="button" className="finder-place is-add" onClick={() => void add().catch(report("Could not add the folder"))}>
        <FolderPlus size={16} aria-hidden="true" /> Add a folder…
      </button>
    </nav>
  );
}

function PlaceRow({ place, current }: { place: FilePlace; current: boolean }) {
  const drop = useFileDrop(place.path);
  const Icon = ICONS[place.icon] ?? Folder;
  return (
    <div className="finder-place-row">
      <button
        type="button"
        className={cx("finder-place", current && "is-active", drop.over && "is-over")}
        aria-current={current ? "page" : undefined}
        onClick={() => void useFinderStore.getState().open(place.path)}
        {...drop.props}
      >
        <Icon size={16} aria-hidden="true" /> <span>{place.name}</span>
      </button>
      {place.icon === "added" && (
        <IconButton
          size="sm"
          label={`Take ${place.name} off the list`}
          icon={<X size={12} />}
          onClick={() =>
            void removeFilePlace(place.path)
              .then((places) => useFinderStore.setState({ places }))
              .catch(report("Could not remove the folder"))
          }
        />
      )}
    </div>
  );
}

function FolderPane() {
  const state = useFinderStore();
  const { listing, found, query, loading, error, selection, cursor, layout, sort, hidden, at, trail, renaming } = state;
  const act = useFinderStore.getState();
  const content = useRef<HTMLDivElement>(null);
  const [menu, setMenu] = useState<MenuState | null>(null);
  const typed = useRef({ text: "", at: 0 });
  const entries = useMemo(() => sorted(found ?? listing?.entries ?? [], sort, found !== null), [found, listing, sort]);
  const selected = useMemo(() => new Set(selection), [selection]);
  const chosen = entries.filter((e) => selected.has(e.path));
  const mac = isMacPlatform();

  // The focused item stays in view.
  useEffect(() => {
    if (cursor) content.current?.querySelector(`[data-path="${CSS.escape(cursor)}"]`)?.scrollIntoView({ block: "nearest" });
  }, [cursor]);

  const look = (entry: FileEntry | undefined) => {
    if (entry && entry.kind !== "folder") useQuickLook.getState().show(entry, entries);
  };
  const pick = (entry: FileEntry, e: { shiftKey: boolean; metaKey: boolean; ctrlKey: boolean }) => {
    if (e.shiftKey && cursor) {
      const [a, b] = [entries.findIndex((x) => x.path === cursor), entries.findIndex((x) => x.path === entry.path)].sort((x, y) => x - y);
      if (a >= 0) return act.select(entries.slice(a, b + 1).map((x) => x.path), cursor);
    }
    if (e.metaKey || e.ctrlKey) {
      return act.select(selected.has(entry.path) ? selection.filter((p) => p !== entry.path) : [...selection, entry.path], entry.path);
    }
    act.select([entry.path]);
  };

  const menuFor = (entry: FileEntry | null): MenuItem[] => {
    if (!entry) {
      return [
        { label: "New folder", icon: <FolderPlus size={14} />, onSelect: () => void act.newFolder() },
        { label: "New text file", icon: <FilePlus size={14} />, onSelect: () => void act.newFile() },
        ...(state.clipboard ? [{ label: "Paste here", icon: <ClipboardIcon size={14} />, shortcut: "mod+v", onSelect: () => void act.paste() }] : []),
        {
          label: "Terminal here",
          icon: <SquareTerminal size={14} />,
          separated: true,
          onSelect: () => listing && useProjectsStore.getState().openTerminal(listing.path),
        },
      ];
    }
    const items: MenuItem[] = [{ label: "Open", icon: <ExternalLink size={14} />, onSelect: () => openEntry(entry, entries) }];
    if (PREVIEWABLE.has(entry.kind)) items.push({ label: "Quick Look", icon: <Eye size={14} />, shortcut: "space", onSelect: () => look(entry) });
    if (entry.kind === "folder") {
      items.push({ label: "Terminal here", icon: <SquareTerminal size={14} />, onSelect: () => useProjectsStore.getState().openTerminal(entry.path) });
    } else {
      items.push({ label: "Open with its app", icon: <ExternalLink size={14} />, onSelect: () => void openFile(entry.path).catch(report("Could not open it")) });
    }
    items.push({ label: `Show in ${fileManagerName()}`, icon: <Folder size={14} />, onSelect: () => void revealFile(entry.path).catch(report("Could not show it")) });
    if (selection.length <= 1) items.push({ label: "Rename", icon: <PencilLine size={14} />, shortcut: "f2", separated: true, onSelect: () => act.setRenaming(entry.path) });
    items.push(
      { label: "Duplicate", icon: <CopyPlus size={14} />, shortcut: "mod+d", onSelect: () => void act.duplicate() },
      { label: "Compress to ZIP", icon: <FileArchive size={14} />, onSelect: () => void act.compress() },
      { label: "Copy", icon: <Copy size={14} />, shortcut: "mod+c", onSelect: () => act.copy(false) },
      { label: "Cut", icon: <Scissors size={14} />, shortcut: "mod+x", onSelect: () => act.copy(true) },
      { label: "Move to trash", icon: <Trash2 size={14} />, shortcut: mac ? "mod+backspace" : "delete", separated: true, onSelect: () => void act.trash() }
    );
    return items;
  };
  const openMenu = (e: MouseEvent, entry: FileEntry | null) => {
    e.preventDefault();
    e.stopPropagation();
    if (entry && !selected.has(entry.path)) act.select([entry.path]);
    if (!entry) act.select([]);
    setMenu({ x: e.clientX, y: e.clientY, label: entry?.name ?? "Folder", items: menuFor(entry), opener: content.current });
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (renaming || e.defaultPrevented) return;
    const mod = e.metaKey || e.ctrlKey;
    const index = entries.findIndex((x) => x.path === cursor);
    const current = entries[index];
    const go = (to: number) => {
      const next = entries[Math.max(0, Math.min(entries.length - 1, to))];
      if (!next) return;
      if (e.shiftKey && cursor) act.select([...new Set([...selection, next.path])], next.path);
      else act.select([next.path]);
    };
    const row = () => {
      if (layout === "list") return 1;
      const items = Array.from(content.current?.querySelectorAll<HTMLElement>("[data-path]") ?? []);
      return Math.max(1, items.filter((i) => i.offsetTop === items[0]?.offsetTop).length);
    };
    const key = e.key.toLowerCase();
    if (mod && !e.altKey) {
      const commands: Record<string, () => void> = {
        a: () => act.select(entries.map((x) => x.path), cursor),
        c: () => act.copy(false),
        x: () => act.copy(true),
        v: () => void act.paste(),
        d: () => void act.duplicate(),
        arrowup: act.up,
        arrowdown: () => current && openEntry(current, entries),
        "[": act.back,
        "]": act.forward,
        backspace: () => void act.trash(),
      };
      if (!commands[key] || e.shiftKey) return;
      commands[key]();
    } else if (e.altKey) return;
    else if (e.key === "ArrowRight" && layout === "grid") go(index + 1);
    else if (e.key === "ArrowLeft" && layout === "grid") go(index < 0 ? 0 : index - 1);
    else if (e.key === "ArrowDown") go(index < 0 ? 0 : index + row());
    else if (e.key === "ArrowUp") go(index < 0 ? 0 : index - row());
    else if (e.key === "Home") go(0);
    else if (e.key === "End") go(entries.length - 1);
    else if (e.key === "Enter") current && openEntry(current, entries);
    else if (e.key === " ") look(current);
    else if (e.key === "F2") current && act.setRenaming(current.path);
    else if (e.key === "Delete" || (e.key === "Backspace" && !mac)) void act.trash();
    else if (e.key === "Escape") act.select([]);
    else if (e.key.length === 1) {
      // Type a name to jump to it.
      const now = Date.now();
      typed.current = { text: now - typed.current.at < 800 ? typed.current.text + key : key, at: now };
      const hit = entries.findIndex((x) => x.name.toLowerCase().startsWith(typed.current.text));
      if (hit >= 0) act.select([entries[hit].path]);
    } else return;
    e.preventDefault();
  };

  return (
    <section className="finder-main" aria-label={listing?.trail[listing.trail.length - 1]?.name ?? "Files"}>
      <div className="finder-bar">
        <IconButton label="Back" icon={<ChevronLeft size={16} />} disabled={at <= 0} onClick={act.back} />
        <IconButton label="Forward" icon={<ChevronRight size={16} />} disabled={at >= trail.length - 1} onClick={act.forward} />
        <nav className="finder-trail" aria-label="Path">
          {listing?.trail.map((step, i) => (
            <Crumb key={step.path} step={step} last={i === listing.trail.length - 1} />
          ))}
        </nav>
        <SearchField size="sm" value={query} onChange={(q) => void act.search(q)} placeholder="Find here" className="finder-search" />
        <Popover
          placement="bottom-end"
          aria-label="New"
          trigger={<IconButton label="New folder or file" icon={<FolderPlus size={16} />} />}
        >
          {(close) => (
            <Menu aria-label="New">
              <MenuAction
                label="New folder"
                onSelect={() => {
                  close();
                  void act.newFolder();
                }}
              />
              <MenuAction
                label="New text file"
                onSelect={() => {
                  close();
                  void act.newFile();
                }}
              />
            </Menu>
          )}
        </Popover>
        <Popover placement="bottom-end" aria-label="View" trigger={<IconButton label="Sort and view" icon={<ArrowDownAZ size={16} />} />}>
          {(close) => (
            <Menu aria-label="Sort and view">
              {SORTS.map((s) => (
                <MenuAction
                  key={s.id}
                  label={s.label}
                  checked={sort === s.id}
                  onSelect={() => {
                    close();
                    act.setSort(s.id);
                  }}
                />
              ))}
              <div className="ui-menu-separator" role="separator" />
              <MenuAction
                label="Hidden files"
                checked={hidden}
                onSelect={() => {
                  close();
                  act.toggleHidden();
                }}
              />
            </Menu>
          )}
        </Popover>
        <IconButton
          label={layout === "grid" ? "Show as a list" : "Show as icons"}
          icon={layout === "grid" ? <Rows3 size={16} /> : <LayoutGrid size={16} />}
          onClick={() => act.setLayout(layout === "grid" ? "list" : "grid")}
        />
      </div>
      {error && (
        <p className="ui-notice ui-notice-danger finder-error" role="alert">
          {error}
        </p>
      )}
      <div
        ref={content}
        className={cx("finder-content", `is-${layout}`)}
        role="listbox"
        aria-label="Files"
        aria-multiselectable="true"
        tabIndex={0}
        onKeyDown={onKeyDown}
        onClick={(e) => e.target === e.currentTarget && act.select([])}
        onContextMenu={(e) => openMenu(e, null)}
      >
        {layout === "list" && entries.length > 0 && (
          <div className="finder-head" aria-hidden="true">
            {COLUMNS.map((column) => (
              // The mouse sorts here; the keyboard uses the sort menu.
              <button key={column.id} type="button" tabIndex={-1} className={cx(sort === column.id && "is-sorted")} onClick={() => act.setSort(column.id)}>
                {column.label}
              </button>
            ))}
          </div>
        )}
        {entries.map((entry) => (
          <Item
            key={entry.path}
            entry={entry}
            grid={layout === "grid"}
            selected={selected.has(entry.path)}
            cut={!!state.clipboard?.cut && state.clipboard.paths.includes(entry.path)}
            renaming={renaming === entry.path}
            place={found ? entry.path.split(/[\\/]/).slice(-2, -1)[0] : undefined}
            onPick={(e) => {
              content.current?.focus();
              pick(entry, e);
            }}
            onOpen={() => openEntry(entry, entries)}
            onMenu={(e) => openMenu(e, entry)}
            onDragStart={(e) => {
              const paths = selected.has(entry.path) ? selection : [entry.path];
              if (!selected.has(entry.path)) act.select([entry.path]);
              e.dataTransfer.setData(DRAG_TYPE, JSON.stringify(paths));
              e.dataTransfer.effectAllowed = "copyMove";
            }}
          />
        ))}
        {entries.length === 0 && !loading && listing && (
          <EmptyState size="sm" icon={Folder} title={found ? `Nothing named “${query}” in here` : "This folder is empty"} />
        )}
      </div>
      <footer className="finder-foot" role="status">
        {loading && <Spinner size={12} />}
        {chosen.length > 0
          ? `${chosen.length} of ${entries.length} selected${chosen.some((e) => e.size > 0) ? ` · ${fileSize(chosen.reduce((n, e) => n + e.size, 0))}` : ""}`
          : `${entries.length} item${entries.length === 1 ? "" : "s"}${listing?.truncated ? " shown, there are more" : ""}`}
      </footer>
      {menu && <ContextMenu menu={menu} onClose={() => setMenu(null)} />}
    </section>
  );
}

function Crumb({ step, last }: { step: FilePlace; last: boolean }) {
  const drop = useFileDrop(last ? null : step.path);
  return (
    <button
      type="button"
      className={cx("finder-crumb", drop.over && "is-over")}
      aria-current={last ? "page" : undefined}
      disabled={last}
      onClick={() => void useFinderStore.getState().open(step.path)}
      {...drop.props}
    >
      {step.name}
    </button>
  );
}

function Item(props: {
  entry: FileEntry;
  grid: boolean;
  selected: boolean;
  cut: boolean;
  renaming: boolean;
  /** Folder it was found in. */
  place?: string;
  onPick: (e: MouseEvent) => void;
  onOpen: () => void;
  onMenu: (e: MouseEvent) => void;
  onDragStart: (e: DragEvent) => void;
}) {
  const { entry, grid, selected } = props;
  const now = useNow(60_000);
  const drop = useFileDrop(entry.kind === "folder" ? entry.path : null);
  const icon = entry.kind === "image" ? <Thumb entry={entry} size={grid ? 84 : 22} /> : <FileIcon kind={entry.kind} name={entry.name} size={grid ? 76 : 22} />;
  return (
    <div
      role="option"
      aria-selected={selected}
      aria-label={entry.name}
      data-path={entry.path}
      className={cx("finder-item", selected && "is-selected", props.cut && "is-cut", drop.over && "is-over")}
      draggable={!props.renaming}
      title={entry.name}
      onClick={props.onPick}
      onDoubleClick={props.onOpen}
      onContextMenu={props.onMenu}
      onDragStart={props.onDragStart}
      {...drop.props}
    >
      <span className="finder-icon">{icon}</span>
      <span className="finder-name">
        {props.renaming ? <RenameField entry={entry} /> : <span>{entry.name}</span>}
        {props.place && <small>{props.place}</small>}
      </span>
      {!grid && (
        <>
          <span className="finder-cell">{relativeTime(entry.modified * 1000, now)}</span>
          <span className="finder-cell">{entry.kind === "folder" ? "—" : fileSize(entry.size)}</span>
          <span className="finder-cell">{kindLabel(entry.kind, entry.name)}</span>
        </>
      )}
    </div>
  );
}

function RenameField({ entry }: { entry: FileEntry }) {
  const [name, setName] = useState(entry.name);
  const field = useRef<HTMLInputElement>(null);
  const finished = useRef(false);
  useEffect(() => {
    field.current?.focus();
    // The ending usually stays.
    const dot = entry.kind === "folder" ? -1 : entry.name.lastIndexOf(".");
    field.current?.setSelectionRange(0, dot > 0 ? dot : entry.name.length);
  }, [entry]);
  const finish = (save: boolean) => {
    if (finished.current) return;
    finished.current = true;
    const { rename, setRenaming } = useFinderStore.getState();
    const box = field.current?.closest<HTMLElement>(".finder-content");
    if (save) void rename(entry.path, name);
    else setRenaming(null);
    box?.focus();
  };
  return (
    <input
      ref={field}
      className="finder-rename"
      aria-label={`New name for ${entry.name}`}
      value={name}
      spellCheck={false}
      onChange={(e) => setName(e.target.value)}
      onBlur={() => finish(true)}
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Enter") finish(true);
        if (e.key === "Escape") finish(false);
      }}
    />
  );
}
