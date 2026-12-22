import { useEffect, useRef, useState } from "react";
import { CaseSensitive, ChevronRight, Regex } from "lucide-react";
import type { ProjectHits } from "../types";
import { searchProject } from "../lib/ipc";
import { IconButton, Input, Spinner, cx } from "../ui";

const DELAY_MS = 220;

/** Find in project: type, and jump to the line. */
export function IdeSearch({ rootPath, onOpen }: { rootPath: string; onOpen: (path: string, line: number, column: number) => void }) {
  const [query, setQuery] = useState("");
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [regex, setRegex] = useState(false);
  const [result, setResult] = useState<ProjectHits | null>(null);
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [closed, setClosed] = useState<ReadonlySet<string>>(new Set());
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => input.current?.focus(), []);

  useEffect(() => {
    if (query.trim().length < 2) {
      setResult(null);
      setError(null);
      setSearching(false);
      return;
    }
    let alive = true;
    setSearching(true);
    const timer = window.setTimeout(() => {
      searchProject(rootPath, query, { caseSensitive, regex })
        .then((hits) => {
          if (!alive) return;
          setResult(hits);
          setError(null);
        })
        .catch((e) => alive && setError(e instanceof Error ? e.message : String(e)))
        .finally(() => alive && setSearching(false));
    }, DELAY_MS);
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [rootPath, query, caseSensitive, regex]);

  const count = result?.files.reduce((n, f) => n + f.hits.length, 0) ?? 0;
  return (
    <div className="ide-search">
      <div className="ide-search-bar">
        <Input
          ref={input}
          size="sm"
          aria-label="Find in project"
          placeholder="Find in project"
          value={query}
          spellCheck={false}
          onChange={(e) => setQuery(e.target.value)}
          suffix={searching ? <Spinner size={14} label="Searching" /> : undefined}
        />
        <IconButton size="sm" label="Match case" active={caseSensitive} icon={<CaseSensitive size={16} />} onClick={() => setCaseSensitive(!caseSensitive)} />
        <IconButton size="sm" label="Regular expression" active={regex} icon={<Regex size={14} />} onClick={() => setRegex(!regex)} />
      </div>
      {error ? (
        <p className="ide-search-info" role="alert">
          {error}
        </p>
      ) : (
        result && (
          <p className="ide-search-info" role="status">
            {count === 0 ? "Nothing found" : `${result.truncated ? "More than " : ""}${count} in ${result.files.length} file${result.files.length === 1 ? "" : "s"}`}
          </p>
        )
      )}
      <div className="ide-search-results">
        {result?.files.map((file) => {
          const open = !closed.has(file.path);
          const name = file.relative.split("/").pop();
          return (
            <section key={file.path}>
              <button
                type="button"
                className="ide-search-file"
                aria-expanded={open}
                title={file.relative}
                onClick={() =>
                  setClosed((prev) => {
                    const next = new Set(prev);
                    if (!next.delete(file.path)) next.add(file.path);
                    return next;
                  })
                }
              >
                <ChevronRight size={14} className={cx("tree-chevron", open && "is-open")} aria-hidden="true" />
                <strong>{name}</strong>
                <span>{file.relative.slice(0, -(name?.length ?? 0) - 1)}</span>
                <em>{file.hits.length}</em>
              </button>
              {open &&
                file.hits.map((hit) => (
                  <button key={hit.line} type="button" className="ide-search-hit" onClick={() => onOpen(file.path, hit.line, hit.column)}>
                    <span>{hit.line}</span>
                    <code>
                      {hit.text.slice(0, hit.start)}
                      <mark>{hit.text.slice(hit.start, hit.end)}</mark>
                      {hit.text.slice(hit.end)}
                    </code>
                  </button>
                ))}
            </section>
          );
        })}
      </div>
    </div>
  );
}
