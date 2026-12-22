import { FileText } from "lucide-react";
import { useAetherStore } from "../../lib/store";

const SHOWN = 4;

const nameOf = (path: string) => (path.split(/[\\/]/).pop() ?? path).replace(/\.md$/i, "");

/** The notes an answer rests on; a click opens the note. */
export function AnswerSources({ paths }: { paths: string[] }) {
  const vaultNotes = useAetherStore((s) => s.vaultNotes);
  const known = paths.filter((path) => vaultNotes.some((n) => n.path === path));
  if (known.length === 0) return null;
  const open = (path: string) => {
    const aether = useAetherStore.getState();
    aether.selectNote(path);
    aether.setView("editor");
  };
  return (
    <div className="intel-sources" aria-label="Notes used for this answer">
      {known.slice(0, SHOWN).map((path) => (
        <button key={path} type="button" className="intel-source" title={path} onClick={() => open(path)}>
          <FileText size={12} aria-hidden="true" />
          <span className="intel-source-name">{nameOf(path)}</span>
        </button>
      ))}
      {known.length > SHOWN && (
        <span className="intel-source-more" title={known.slice(SHOWN).map(nameOf).join(", ")}>
          +{known.length - SHOWN}
        </span>
      )}
    </div>
  );
}
