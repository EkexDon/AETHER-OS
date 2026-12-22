import { useEffect, useState } from "react";
import { Check, FolderCode, FolderOpen, Plus } from "lucide-react";
import type { CodeFolder } from "../../../types";
import { addProjectDir, detectCodeFolders, getProjectDirs, removeProjectDir, scanProjects } from "../../../lib/ipc";
import { canPickFolder, folderName, pickFolder } from "../../../lib/onboarding/vaultActions";
import { useAetherStore } from "../../../lib/store";
import { Button, EmptyState, Input, Spinner, cx } from "../../../ui";

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Choose the folders whose projects show up in Code. */
export function CodeStep() {
  const [dirs, setDirs] = useState<string[]>([]);
  const [found, setFound] = useState<CodeFolder[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [manual, setManual] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    void getProjectDirs().then((d) => alive && setDirs(d)).catch(() => undefined);
    detectCodeFolders()
      .then((list) => alive && setFound(list))
      .catch(() => alive && setFound([]));
    return () => {
      alive = false;
    };
  }, []);

  const change = async (path: string, update: (path: string) => Promise<string[]>) => {
    setBusy(path);
    setError(null);
    try {
      const next = await update(path);
      setDirs(next);
      setManual(null);
      useAetherStore.getState().setProjects(next.length > 0 ? await scanProjects(next) : []);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(null);
    }
  };

  const choose = async () => {
    if (!canPickFolder()) {
      setManual("");
      return;
    }
    const picked = await pickFolder("Choose a folder with your projects").catch(() => null);
    if (picked) await change(picked, addProjectDir);
  };

  // What was found, and folders added by hand.
  const rows = [
    ...(found ?? []),
    ...dirs.filter((d) => !found?.some((f) => f.path === d)).map((path) => ({ path, name: folderName(path), project_count: null })),
  ];
  return (
    <>
      {found === null ? (
        <p className="ob-loading">
          <Spinner size={14} /> Looking for your code…
        </p>
      ) : rows.length === 0 ? (
        <EmptyState size="sm" icon={FolderCode} title="No code folders found" description="Choose the folder your projects live in, or do it later in Code." />
      ) : (
        <ul className="ob-rows">
          {rows.map((row) => {
            const added = dirs.includes(row.path);
            return (
              <li key={row.path} className={cx("ob-row", added && "is-on")}>
                <FolderCode size={18} aria-hidden="true" />
                <span className="ob-row-text">
                  <strong>{row.name}</strong>
                  <span title={row.path}>
                    {row.project_count === null ? row.path : `${row.project_count} project${row.project_count === 1 ? "" : "s"} · ${row.path}`}
                  </span>
                </span>
                <Button
                  size="sm"
                  variant={added ? "ghost" : "secondary"}
                  iconLeft={added ? <Check size={14} /> : <Plus size={14} />}
                  loading={busy === row.path}
                  aria-label={added ? `Remove ${row.name}` : `Add ${row.name}`}
                  onClick={() => void change(row.path, added ? removeProjectDir : addProjectDir)}
                >
                  {added ? "Added" : "Add"}
                </Button>
              </li>
            );
          })}
        </ul>
      )}
      <Button variant="ghost" size="sm" iconLeft={<FolderOpen size={14} />} onClick={() => void choose()}>
        Choose another folder…
      </Button>
      {manual !== null && (
        <form
          className="ob-path"
          onSubmit={(e) => {
            e.preventDefault();
            if (manual.trim()) void change(manual.trim(), addProjectDir);
          }}
        >
          <Input aria-label="Folder path" autoFocus value={manual} placeholder="/Users/you/Developer" spellCheck={false} onChange={(e) => setManual(e.target.value)} />
          <Button type="submit" disabled={!manual.trim()}>
            Add
          </Button>
        </form>
      )}
      {error && (
        <p className="ui-field-error" role="alert">
          {error}
        </p>
      )}
    </>
  );
}
