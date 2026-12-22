import { useMemo, useState } from "react";
import { Keyboard } from "lucide-react";
import { groupCommands, runCommand, useCommands } from "../lib/commands/registry";
import { scoreFields } from "../lib/commands/fuzzy";
import { EmptyState, Kbd, Modal, SearchField } from "../ui";

/** A titled group of shortcuts handled inside one editor or panel. */
export interface ContextShortcutGroup {
  group: string;
  items: { title: string; shortcut: string }[];
}

/**
 * Shortcuts owned by individual editors (not global commands). The single
 * source for this overlay, Settings → Shortcuts and the exported cheat sheet.
 */
export const CONTEXT_SHORTCUTS: ContextShortcutGroup[] = [
  {
    group: "Search",
    items: [
      { title: "Open the selected result", shortcut: "enter" },
      { title: "Open it another way", shortcut: "mod+enter" },
      { title: "Jump to the next group", shortcut: "tab" },
      { title: "Clear, then close", shortcut: "escape" },
    ],
  },
  {
    group: "Notes editor",
    items: [
      { title: "Save note", shortcut: "mod+s" },
      { title: "Bold", shortcut: "mod+b" },
      { title: "Italic", shortcut: "mod+i" },
      { title: "Underline", shortcut: "mod+u" },
    ],
  },
  {
    group: "AI agent",
    items: [
      { title: "Send message", shortcut: "enter" },
      { title: "New line", shortcut: "shift+enter" },
    ],
  },
  {
    group: "Code editor",
    items: [
      { title: "Run file", shortcut: "f5" },
      { title: "Save file", shortcut: "mod+s" },
      { title: "Close tab", shortcut: "mod+w" },
      { title: "Commit staged changes", shortcut: "mod+enter" },
      { title: "Close diff", shortcut: "escape" },
    ],
  },
  {
    group: "Files",
    items: [
      { title: "Look into a file", shortcut: "space" },
      { title: "Open", shortcut: "enter" },
      { title: "Rename", shortcut: "f2" },
      { title: "Duplicate", shortcut: "mod+d" },
      { title: "Move to trash", shortcut: "delete" },
    ],
  },
  {
    group: "Web",
    items: [
      { title: "Address", shortcut: "mod+l" },
      { title: "New tab", shortcut: "mod+t" },
      { title: "Close tab", shortcut: "mod+w" },
      { title: "Closed tab back", shortcut: "mod+alt+t" },
      { title: "Load again", shortcut: "mod+r" },
    ],
  },
  {
    group: "Calendar",
    items: [
      { title: "Move the event", shortcut: "alt+arrowdown" },
      { title: "Delete the event", shortcut: "delete" },
    ],
  },
];

/** ⌘/ — every registered command grouped, plus editor-local shortcuts. */
export function ShortcutsOverlay({ open, onClose }: { open: boolean; onClose: () => void }) {
  const commands = useCommands();
  const [query, setQuery] = useState("");

  const groups = useMemo(() => {
    const q = query.trim();
    const filtered = q
      ? commands.filter((c) => scoreFields(q, c.title, [c.group, ...(c.keywords ?? [])]) > 0)
      : commands;
    return groupCommands(filtered);
  }, [commands, query]);

  const contextGroups = useMemo(() => {
    const q = query.trim();
    if (!q) return CONTEXT_SHORTCUTS;
    return CONTEXT_SHORTCUTS.map((g) => ({
      ...g,
      items: g.items.filter((i) => scoreFields(q, i.title, [g.group]) > 0),
    })).filter((g) => g.items.length > 0);
  }, [query]);

  const empty = groups.length === 0 && contextGroups.length === 0;

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Keyboard shortcuts"
      description="Every command can also be found by name in Search."
      icon={Keyboard}
      size="xl"
      className="shortcuts-modal"
      headerActions={
        <SearchField value={query} onChange={setQuery} placeholder="Filter shortcuts" size="sm" className="shortcuts-search" autoFocus />
      }
    >
      {empty ? (
        <EmptyState icon={Keyboard} title="No matching shortcuts" description="Try a different word." size="sm" />
      ) : (
        <div className="shortcuts-grid">
          {groups.map((g) => (
            <section key={g.group} className="shortcuts-group">
              <h3 className="ui-section-label">{g.group}</h3>
              <ul>
                {g.commands.map((c) => {
                  const Icon = c.icon;
                  return (
                    <li key={c.id}>
                      <button
                        type="button"
                        className="shortcuts-row"
                        onClick={() => {
                          onClose();
                          void runCommand(c.id).catch(() => undefined);
                        }}
                      >
                        {Icon && <Icon size={14} className="shortcuts-row-icon" />}
                        <span className="shortcuts-row-title">{c.title}</span>
                        {c.shortcut && <Kbd shortcut={c.shortcut} />}
                      </button>
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
          {contextGroups.map((g) => (
            <section key={g.group} className="shortcuts-group">
              <h3 className="ui-section-label">{g.group}</h3>
              <ul>
                {g.items.map((i) => (
                  <li key={i.title} className="shortcuts-row is-static">
                    <span className="shortcuts-row-title">{i.title}</span>
                    <Kbd shortcut={i.shortcut} />
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}
    </Modal>
  );
}
