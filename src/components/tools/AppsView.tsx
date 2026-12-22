import { useEffect, useMemo, useState } from "react";
import type { AppEntry } from "../../types";
import { appIcon, launchApp, searchApps } from "../../lib/ipc";
import { EmptyState, SearchField, Spinner, ViewHeader, toast } from "../../ui";

const icons = new Map<string, Promise<string | null>>();
/** Each icon is asked for once while the app runs. */
const iconOf = (path: string): Promise<string | null> => {
  let icon = icons.get(path);
  if (!icon) icons.set(path, (icon = appIcon(path).catch(() => null)));
  return icon;
};

/** Apps — everything installed, one click to start it. */
export function AppsView() {
  const [apps, setApps] = useState<AppEntry[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");

  useEffect(() => {
    let alive = true;
    searchApps()
      .then((list) => alive && setApps([...list].sort((a, b) => a.name.localeCompare(b.name))))
      .catch((e) => alive && setError(e instanceof Error ? e.message : String(e)));
    return () => {
      alive = false;
    };
  }, []);

  const shown = useMemo(() => (apps ?? []).filter((a) => a.name.toLowerCase().includes(query.trim().toLowerCase())), [apps, query]);
  const start = (app: AppEntry) => {
    void launchApp(app.path)
      .then(() => toast.success(`Starting ${app.name}`))
      .catch((e: unknown) => toast.error(`Could not start ${app.name}`, { description: e instanceof Error ? e.message : String(e) }));
  };
  return (
    <div className="view is-column">
      <ViewHeader
        title="Apps"
        actions={
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (query && shown[0]) start(shown[0]);
            }}
          >
            <SearchField value={query} onChange={setQuery} placeholder="Find an app" autoFocus />
          </form>
        }
      />
      <div className="view-body">
        {error ? (
          <p className="ui-notice ui-notice-danger" role="alert">
            {error}
          </p>
        ) : !apps ? (
          <Spinner size={18} label="Looking for your apps" />
        ) : shown.length === 0 ? (
          <EmptyState title={query ? `No app named “${query}”` : "No apps found"} description={query ? undefined : "Starting apps works on Mac and Windows so far."} />
        ) : (
          <div className="apps-grid">
            {shown.map((app) => (
              <button key={app.path} type="button" onClick={() => start(app)}>
                <AppIcon app={app} />
                <span>{app.name}</span>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function AppIcon({ app }: { app: AppEntry }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    void iconOf(app.path).then((u) => alive && setUrl(u));
    return () => {
      alive = false;
    };
  }, [app.path]);
  if (url) return <img className="app-icon" src={url} alt="" />;
  // A letter on a color of its own until (or instead of) the real icon.
  const hue = [...app.name].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7);
  return (
    <span className="app-icon is-letter" style={{ "--hue": hue } as React.CSSProperties} aria-hidden="true">
      {app.name.charAt(0).toUpperCase()}
    </span>
  );
}
