import { useMemo, useState } from "react";
import { Check, FileText, X } from "lucide-react";
import { IconButton } from "../../ui";
import { useAetherStore } from "../../lib/store";

/** Which notes the agent gets excerpts from by itself. */
export function NotePicker({ onClose }: { onClose: () => void }) {
  const { vaultNotes, contextNotes, allNotesInContext, toggleContextNote, resetContextToAll } = useAetherStore();
  const [search, setSearch] = useState("");
  const shown = useMemo(() => {
    const wanted = search.trim().toLowerCase();
    return wanted ? vaultNotes.filter((n) => n.path.toLowerCase().includes(wanted)) : vaultNotes;
  }, [vaultNotes, search]);
  return (
    <div className="context-picker">
      <div className="context-picker-header">
        <span className="context-picker-title">Notes to start from</span>
        <IconButton label="Close" size="sm" icon={<X size={14} />} onClick={onClose} tooltip={false} />
      </div>
      <div className="context-picker-search">
        <input
          type="text"
          placeholder="Filter notes…"
          aria-label="Filter notes"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="settings-input context-picker-filter"
          autoFocus
        />
      </div>
      <div className="context-picker-list">
        <button type="button" className={`context-picker-row ${allNotesInContext ? "context-picker-selected" : ""}`} aria-pressed={allNotesInContext} onClick={resetContextToAll}>
          <Check size={14} className="context-check" />
          <span className="context-picker-all-label">All notes ({vaultNotes.length})</span>
        </button>
        {shown.map((note) => {
          const chosen = allNotesInContext || contextNotes.has(note.path);
          return (
            <button
              key={note.path}
              type="button"
              aria-pressed={chosen}
              className={`context-picker-row ${chosen ? "context-picker-selected" : ""}`}
              onClick={() => toggleContextNote(note.path)}
            >
              <span className="context-check-wrapper">{chosen && <Check size={14} className="context-check" />}</span>
              <FileText size={14} className="context-note-icon" />
              <span className="context-note-name">{note.name.replace(/\.md$/i, "")}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
