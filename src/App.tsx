import { useEffect, useState, useCallback, useRef } from "react";
import { useAetherStore } from "./lib/store";
import { initTheme } from "./lib/theme";
import { initAppearance, useAppearanceStore } from "./lib/appearance";
import { getVaultPath, getVaultNotes, getVaultStats, getVaultGraph, getHealth, isTauriRuntime } from "./lib/ipc";
import { takeHealth } from "./lib/onboarding/vaultActions";
import { getView } from "./views/registry";
import { useAreaStore } from "./views/areas";
import type { ViewMode } from "./views/modes";
import { VaultSidebar } from "./components/VaultSidebar";
import { AgentPanel } from "./components/agent/AgentPanel";
import { Launcher } from "./components/launcher/Launcher";
import { SettingsPanel } from "./components/SettingsPanel";
import { QuickCapture } from "./components/QuickCapture";
import { WebClipper } from "./components/WebClipper";
import { Toolbar } from "./shell/Toolbar";
import { Dock } from "./shell/Dock";
import { useSky } from "./shell/sky";
import { ViewHost } from "./shell/ViewHost";
import { NAVIGATE_EVENT } from "./shell/windows";
import { ShortcutsOverlay } from "./shell/ShortcutsOverlay";
import { NewNoteDialog } from "./shell/NewNoteDialog";
import { FeatureHosts } from "./shell/FeatureHosts";
import { useShellStore } from "./shell/shellStore";
import { useGlobalShortcuts } from "./shell/useGlobalShortcuts";
import { ShellErrorBoundary } from "./shell/ErrorBoundary";
import { ToastProvider, cx } from "./ui";

// Apply theme, accent and density before the first render.
initTheme();
initAppearance();

const SIDEBAR_MIN = 160;
const SIDEBAR_MAX = 480;
const CHAT_MIN = 280;
const CHAT_MAX = 640;

function readWidth(key: string, fallback: number, min: number, max: number): number {
  try {
    const raw = window.localStorage.getItem(key);
    const parsed = raw !== null ? Number(raw) : NaN;
    return Number.isFinite(parsed) ? Math.max(min, Math.min(max, parsed)) : fallback;
  } catch {
    return fallback;
  }
}

export function App() {
  const { view, setVaultPath, setVaultNotes, setVaultStats, setGraph, showQuickCapture, chatOpen } =
    useAetherStore();
  const sidebarHidden = useAppearanceStore((s) => s.sidebarHidden);
  const shell = useShellStore();

  const [sidebarWidth, setSidebarWidth] = useState(() => readWidth("aether-sidebar-width", 232, SIDEBAR_MIN, SIDEBAR_MAX));
  const [chatWidth, setChatWidth] = useState(() => readWidth("aether-chat-width", 320, CHAT_MIN, CHAT_MAX));
  const [dragging, setDragging] = useState<null | "sidebar" | "chat">(null);
  const latestWidths = useRef({ sidebar: sidebarWidth, chat: chatWidth });
  latestWidths.current = { sidebar: sidebarWidth, chat: chatWidth };

  useGlobalShortcuts();
  useSky();

  useEffect(() => useAreaStore.getState().remember(view), [view]);

  // Windows with a single view send everything else here.
  useEffect(() => {
    if (!isTauriRuntime()) return;
    let stop: (() => void) | undefined;
    let gone = false;
    void (async () => {
      const [{ listen }, { getCurrentWindow }] = await Promise.all([import("@tauri-apps/api/event"), import("@tauri-apps/api/window")]);
      const off = await listen<ViewMode>(NAVIGATE_EVENT, ({ payload }) => {
        if (!getView(payload)) return;
        useAetherStore.getState().setView(payload);
        void getCurrentWindow().setFocus();
      });
      if (gone) off();
      else stop = off;
    })().catch((e: unknown) => console.error("Window messages are off:", e));
    return () => {
      gone = true;
      stop?.();
    };
  }, []);

  // Drag updates are coalesced into animation frames: one layout pass per
  // frame instead of one React render per mousemove event.
  useEffect(() => {
    if (!dragging) return;
    let frame: number | null = null;
    let nextSidebar: number | undefined;
    let nextChat: number | undefined;
    const stageLeft = document.querySelector(".app-stage")?.getBoundingClientRect().left ?? 84;

    const apply = () => {
      frame = null;
      if (nextSidebar !== undefined) setSidebarWidth(nextSidebar);
      if (nextChat !== undefined) setChatWidth(nextChat);
    };

    const onMove = (e: MouseEvent) => {
      if (dragging === "sidebar") {
        nextSidebar = Math.max(SIDEBAR_MIN, Math.min(SIDEBAR_MAX, e.clientX - stageLeft));
        nextChat = undefined;
      } else {
        nextChat = Math.max(CHAT_MIN, Math.min(CHAT_MAX, window.innerWidth - e.clientX));
        nextSidebar = undefined;
      }
      if (frame === null) frame = requestAnimationFrame(apply);
    };

    const onUp = () => {
      if (frame !== null) cancelAnimationFrame(frame);
      setDragging(null);
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
      try {
        window.localStorage.setItem("aether-sidebar-width", String(latestWidths.current.sidebar));
        window.localStorage.setItem("aether-chat-width", String(latestWidths.current.chat));
      } catch {
        // storage unavailable — widths still apply for this session
      }
    };

    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
    return () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
  }, [dragging]);

  const startDrag = useCallback((which: "sidebar" | "chat") => {
    setDragging(which);
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";
  }, []);

  useEffect(() => {
    void (async () => {
      try {
        const [path, notes, stats, graph, h] = await Promise.all([
          getVaultPath(),
          getVaultNotes(),
          getVaultStats(),
          getVaultGraph(),
          getHealth(),
        ]);
        if (path) setVaultPath(path);
        setVaultNotes(notes);
        setVaultStats(stats);
        setGraph(graph);
        takeHealth(h);
      } catch (e) {
        console.error("Init failed:", e);
      }
    })();
  }, [setVaultPath, setVaultNotes, setVaultStats, setGraph]);

  const showSidebar = !!getView(view)?.vaultSidebar && !sidebarHidden;

  return (
    <ToastProvider>
      <div className={cx("app-root", dragging && "is-resizing")}>
        <Toolbar />
        <div className="app-shell">
          <Dock />
          <div className="app-stage">
            {showSidebar && (
              <>
                <ShellErrorBoundary label="Notes sidebar">
                  <VaultSidebar width={sidebarWidth} />
                </ShellErrorBoundary>
                <div
                  className="resizer resizer-sidebar"
                  role="separator"
                  aria-orientation="vertical"
                  aria-label="Resize sidebar"
                  onMouseDown={() => startDrag("sidebar")}
                />
              </>
            )}

            <main className="main-content" data-view={view}>
              <ViewHost view={view} />
            </main>
          </div>

          {chatOpen && (
            <>
              <div
                className="resizer resizer-chat"
                role="separator"
                aria-orientation="vertical"
                aria-label="Resize agent panel"
                onMouseDown={() => startDrag("chat")}
              />
              <ShellErrorBoundary label="AI agent panel">
                <AgentPanel width={chatWidth} />
              </ShellErrorBoundary>
            </>
          )}
        </div>

        {shell.settingsOpen && (
          <SettingsPanel
            onClose={shell.closeSettings}
            initialSection={shell.settingsSection}
            onSectionChange={shell.setSettingsSection}
          />
        )}
        <Launcher open={shell.launcherOpen} onClose={() => shell.setLauncherOpen(false)} />
        {showQuickCapture && <QuickCapture />}
        {shell.webClipperOpen && <WebClipper onClose={() => shell.setWebClipperOpen(false)} />}
        <ShortcutsOverlay open={shell.shortcutsOpen} onClose={() => shell.setShortcutsOpen(false)} />
        <NewNoteDialog open={shell.newNoteOpen} onClose={() => shell.setNewNoteOpen(false)} />
        <FeatureHosts />
      </div>
    </ToastProvider>
  );
}
