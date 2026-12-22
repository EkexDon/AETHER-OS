import { useCallback, useEffect, useState } from "react";
import {
  AlertCircle,
  Code2,
  FileCode,
  GitBranch,
  Loader2,
  PanelBottomClose,
  PanelBottomOpen,
  Save,
  Search,
  TerminalSquare,
  X,
} from "lucide-react";
import { useIdeStore, isDirty } from "../lib/ideStore";
import { isViewShown } from "../shell/split";
import { useAetherStore } from "../lib/store";
import {
  getProjectDirs,
  ideReadFile,
  ideRoots,
  ideWriteFile,
  scanProjects,
} from "../lib/ipc";
import { Button, EmptyState, Spinner, ViewHeader } from "../ui";
import { CodeEditor } from "./CodeEditor";
import { IdeDiffView } from "./IdeDiffView";
import { IdeFileTree } from "./IdeFileTree";
import { IdeSearch } from "./IdeSearch";
import { IdeSourceControl } from "./IdeSourceControl";
import { ProjectCards } from "./projects/ProjectsView";
import { Terminal } from "./Terminal";
import { connectLanguage, type LspStatus } from "../lib/lspMonaco";
import { setupMonaco } from "../lib/monaco";
import { usePanelDrag } from "../lib/usePanelDrag";
import type { Project } from "../types";

const TREE_WIDTH = 240;

const PANELS = [
  { id: "files", label: "Files", icon: FileCode },
  { id: "search", label: "Search", icon: Search },
  { id: "git", label: "Git", icon: GitBranch },
] as const;

export function IdeView() {
  const { rootPath, tabs, activePath, setRoot, openFile, closeFile, setActive, updateContent, markSaved } =
    useIdeStore();
  const setView = useAetherStore((s) => s.setView);

  const [projects, setProjects] = useState<Project[]>([]);
  const [roots, setRoots] = useState<string[]>([]);
  const [scanning, setScanning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showTerminal, setShowTerminal] = useState(false);
  // Once the terminal panel has been opened it stays mounted (hidden via
  // CSS when closed) so its PTY session and scrollback survive toggling.
  const [terminalMounted, setTerminalMounted] = useState(false);
  const toggleTerminal = useCallback(() => {
    setShowTerminal((s) => {
      const next = !s;
      if (next) setTerminalMounted(true);
      return next;
    });
  }, []);
  const [saving, setSaving] = useState(false);
  const sidebarTab = useIdeStore((s) => s.panel);
  const setSidebarTab = useIdeStore((s) => s.setPanel);
  const [diff, setDiff] = useState<{ file: string; staged: boolean } | null>(null);
  const [lspStatuses, setLspStatuses] = useState<Record<string, LspStatus>>({});
  const [sidebarWidth, setSidebarWidth] = useState(TREE_WIDTH);
  const [terminalHeight, setTerminalHeight] = useState(220);

  const dragSidebar = usePanelDrag({
    axis: "x",
    storageKey: "ide-sidebar-width",
    defaultSize: TREE_WIDTH,
    min: 170,
    max: 480,
    onChange: setSidebarWidth,
  });
  const dragTerminal = usePanelDrag({
    axis: "y",
    storageKey: "ide-terminal-height",
    defaultSize: 220,
    min: 120,
    max: 720,
    // The terminal is anchored at the bottom edge: dragging the divider
    // UP must make the panel taller, so the pointer delta is negated.
    invert: true,
    onChange: setTerminalHeight,
  });

  const activeFile = tabs.find((t) => t.path === activePath) ?? null;

  // ── LSP sessions: one per language among the open tabs ──────
  useEffect(() => {
    if (!rootPath) return;
    const disposers = new Map<string, () => void>();
    let cancelled = false;
    const monaco = setupMonaco();

    const ensureLanguage = (languageId: string) => {
      if (disposers.has(languageId)) return;
      disposers.set(languageId, () => undefined); // reserve slot while connecting
      void connectLanguage({
        rootPath,
        languageId,
        monaco,
        onStatus: (status) => {
          if (!cancelled) {
            setLspStatuses((prev) => ({ ...prev, [languageId]: status }));
          }
        },
      }).then((dispose) => {
        disposers.set(languageId, dispose ?? (() => undefined));
        if (!cancelled && dispose) {
          setLspStatuses((prev) => ({ ...prev, [languageId]: "ready" }));
        }
      });
    };

    // Connect lazily as languages appear in tabs.
    for (const tab of useIdeStore.getState().tabs) {
      ensureLanguage(tab.language);
    }
    const unsubscribe = useIdeStore.subscribe((state) => {
      for (const tab of state.tabs) ensureLanguage(tab.language);
    });

    return () => {
      cancelled = true;
      unsubscribe();
      disposers.forEach((dispose) => dispose());
      disposers.clear();
    };
  }, [rootPath]);

  // Discover openable folders: the sandbox roots plus every project inside them.
  useEffect(() => {
    if (rootPath) return;
    let cancelled = false;
    setScanning(true);
    void (async () => {
      try {
        const [allowedRoots, dirs] = await Promise.all([ideRoots(), getProjectDirs()]);
        if (cancelled) return;
        setRoots(allowedRoots);
        if (dirs.length > 0) {
          const found = await scanProjects(dirs);
          if (!cancelled) setProjects(found);
        }
        setError(null);
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : String(e));
      } finally {
        if (!cancelled) setScanning(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [rootPath]);

  const handleOpenFile = useCallback(
    async (path: string) => {
      try {
        const content = await ideReadFile(path);
        openFile(path, content);
        setError(null);
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      }
    },
    [openFile]
  );

  const handleSave = useCallback(async () => {
    const file = useIdeStore.getState().tabs.find((t) => t.path === useIdeStore.getState().activePath);
    if (!file || !isDirty(file)) return;
    setSaving(true);
    try {
      await ideWriteFile(file.path, file.content);
      markSaved(file.path);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  }, [markSaved]);

  // Cmd/Ctrl+S also works when focus is outside the editor (tabs, tree).
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      // The editor stays mounted behind other views.
      if (!isViewShown("ide") || document.activeElement?.closest('.view-frame:not([data-view="ide"])')) return;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        void handleSave();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [handleSave]);

  // After a git mutation (branch switch, discard, commit) reload open tabs
  // whose buffer has no unsaved edits, so they reflect the working tree.
  const handleGitChanged = useCallback(async () => {
    const { tabs, markSaved } = useIdeStore.getState();
    await Promise.all(
      tabs
        .filter((t) => t.content === t.savedContent)
        .map(async (t) => {
          try {
            const fresh = await ideReadFile(t.path);
            updateContent(t.path, fresh);
            markSaved(t.path);
          } catch {
            // File vanished (deleted in a commit/discard) — leave the tab.
          }
        })
    );
  }, [updateContent]);

  // ── Folder picker ────────────────────────────────────────────
  if (!rootPath) {
    const folders = roots.filter((r) => !projects.some((p) => p.path === r));
    return (
      <div className="view is-column">
        <ViewHeader title="Open a project" />
        <div className="view-body">
          {error && (
            <p className="ui-notice ui-notice-danger" role="alert">
              {error}
            </p>
          )}
          {scanning ? (
            <Spinner label="Looking for projects" />
          ) : projects.length === 0 ? (
            <EmptyState
              icon={Code2}
              title="No projects yet"
              description="Choose the folder your code lives in, clone a repository or start something new."
              action={
                <Button variant="primary" onClick={() => setView("projects")}>
                  Go to Projects
                </Button>
              }
            />
          ) : (
            <ProjectCards projects={projects} onOpen={setRoot} />
          )}
          {folders.length > 0 && !scanning && (
            <p className="ide-folders">
              Or a whole folder:
              {folders.map((folder) => (
                <Button key={folder} size="sm" variant="ghost" title={folder} onClick={() => setRoot(folder)}>
                  {folder.split(/[\\/]/).filter(Boolean).pop() ?? folder}
                </Button>
              ))}
            </p>
          )}
        </div>
      </div>
    );
  }

  // ── IDE shell ────────────────────────────────────────────────
  return (
    <div className="ide-shell">
      <div className="ide-sidebar" style={{ width: sidebarWidth, minWidth: sidebarWidth }}>
        <div className="ide-sidebar-header">
          <div className="ide-sidebar-tabs">
            {PANELS.map(({ id, label, icon: Icon }) => (
              <button
                key={id}
                type="button"
                className={`ide-side-tab${sidebarTab === id ? " ide-side-tab-active" : ""}`}
                aria-pressed={sidebarTab === id}
                onClick={() => setSidebarTab(id)}
              >
                <Icon size={14} /> {label}
              </button>
            ))}
          </div>
        </div>
        {sidebarTab === "files" ? (
          <IdeFileTree rootPath={rootPath} activePath={activePath} onOpenFile={handleOpenFile} />
        ) : sidebarTab === "search" ? (
          <IdeSearch
            rootPath={rootPath}
            onOpen={(path, line, column) => {
              useIdeStore.getState().setReveal({ path, line, column });
              if (tabs.some((t) => t.path === path)) setActive(path);
              else void handleOpenFile(path);
            }}
          />
        ) : (
          <IdeSourceControl
            rootPath={rootPath}
            onOpenDiff={(file, staged) => setDiff({ file, staged })}
            onChanged={handleGitChanged}
          />
        )}
      </div>

      <div
        className="ide-resizer"
        onMouseDown={dragSidebar}
        onDoubleClick={() => setSidebarWidth(TREE_WIDTH)}
        title="Drag to resize · double-click to reset"
      />

      <div className="ide-main">
        <div className="ide-tabbar">
          <div className="ide-tabs">
            {tabs.map((tab) => (
              <div
                key={tab.path}
                className={`ide-tab${activePath === tab.path ? " ide-tab-active" : ""}`}
                onClick={() => setActive(tab.path)}
                title={tab.path}
              >
                <span className="ide-tab-name">{tab.name}</span>
                {isDirty(tab) && <span className="ide-tab-dirty">●</span>}
                <button
                  className="ide-tab-close"
                  onClick={(e) => {
                    e.stopPropagation();
                    closeFile(tab.path);
                  }}
                >
                  <X size={14} />
                </button>
              </div>
            ))}
          </div>
          <div className="ide-tabbar-actions">
            {Object.entries(lspStatuses)
              .filter(([, status]) => status === "starting" || status === "error")
              .map(([language, status]) => (
                <span
                  key={language}
                  className={`ide-lsp-chip${status === "error" ? " ide-lsp-chip-error" : ""}`}
                  title={
                    status === "starting"
                      ? `${language} language server starting…`
                      : `${language} language server crashed`
                  }
                >
                  {status === "starting" ? <Loader2 size={14} className="spin" /> : "⚠"} {language}
                </span>
              ))}
            {saving && <Loader2 size={14} className="spin" />}
            <button
              className="btn btn-icon"
              onClick={() => void handleSave()}
              disabled={!activeFile || !isDirty(activeFile)}
              title="Save (Cmd+S)"
            >
              <Save size={14} />
            </button>
            <button
              className={`btn btn-icon${showTerminal ? " btn-active" : ""}`}
              onClick={toggleTerminal}
              title="Toggle terminal"
            >
              {showTerminal ? <PanelBottomClose size={14} /> : <PanelBottomOpen size={14} />}
            </button>
          </div>
        </div>

        {error && (
          <div className="ide-error">
            <AlertCircle size={14} /> {error}
          </div>
        )}

        <div className="ide-editor-area">
          {activeFile ? (
            <CodeEditor
              path={activeFile.path}
              value={activeFile.content}
              language={activeFile.language}
              onChange={(content) => updateContent(activeFile.path, content)}
              onSave={() => void handleSave()}
            />
          ) : (
            <div className="ide-no-file">
              <EmptyState icon={Code2} size="sm" title="No file open" description="Select a file in the tree to start editing." />
            </div>
          )}
          {diff && (
            <IdeDiffView
              rootPath={rootPath}
              file={diff.file}
              staged={diff.staged}
              onClose={() => setDiff(null)}
            />
          )}
        </div>

        {terminalMounted && (
          <div
            className={`ide-terminal-panel${showTerminal ? "" : " ide-terminal-panel-hidden"}`}
            style={showTerminal ? { height: terminalHeight } : undefined}
          >
            <div
              className="ide-terminal-header"
              onMouseDown={dragTerminal}
              onDoubleClick={() => setTerminalHeight(220)}
              title="Drag to resize terminal · double-click to reset"
            >
              <span className="ide-terminal-header-title">
                <TerminalSquare size={14} /> Terminal
              </span>
              <button
                className="btn btn-icon"
                onClick={() => setShowTerminal(false)}
                title="Close terminal panel (session stays alive)"
              >
                <PanelBottomClose size={14} />
              </button>
            </div>
            <div className="ide-terminal-body">
              <Terminal defaultCwd={rootPath} />
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
