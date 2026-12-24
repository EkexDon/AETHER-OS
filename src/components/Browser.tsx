import { useEffect, useState, useCallback, useRef } from "react";
import { setCurrentPage } from "../lib/webPage";
import { ArrowLeft, ArrowRight, Bookmark as BookmarksIcon, RotateCcw, ExternalLink, Search, Star, Globe, Shield, X, Plus, Scissors } from "lucide-react";
import {
  getBrowserInfo,
  browserOpen,
  browserOpenLibreWolf,
  browserWebviewOpen,
  browserWebviewClose,
  browserWebviewNavigate,
  browserWebviewBack,
  browserWebviewForward,
  browserWebviewReload,
  browserWebviewList,
  browserWebviewSetBounds,
  browserWebviewShow,
  browserWebviewHide,
  browserWebviewHideAll,
  onBrowserWebviewNav,
  onBrowserWebviewTitle,
  onBrowserWebviewNewTab,
  onBrowserWebviewDownload,
  isDesktopRuntime,
} from "../lib/ipc";
import type { BrowserInfo } from "../types";
import { EmptyState, IconButton, Spinner, toast } from "../ui";
import { matchesShortcut } from "../lib/shortcuts";
import { useSplitStore } from "../shell/split";
import { resolveBrowserInput } from "../lib/browserUrl";
import { humanizeError } from "../lib/errors";
import { useOverlayOpen } from "../shell/overlays";
import { useShellStore } from "../shell/shellStore";

const BOOKMARKS_KEY = "aether-browser-bookmarks";
const MAX_HISTORY = 50;

interface Bookmark {
  title: string;
  url: string;
}

/** Offered on the start page next to the own bookmarks. */
const START_PAGES: Bookmark[] = [
  { title: "GitHub", url: "https://github.com/" },
  { title: "Stack Overflow", url: "https://stackoverflow.com/" },
  { title: "MDN", url: "https://developer.mozilla.org/" },
  { title: "DevDocs", url: "https://devdocs.io/" },
  { title: "arXiv", url: "https://arxiv.org/" },
  { title: "Wikipedia", url: "https://www.wikipedia.org/" },
];

function loadBookmarks(): Bookmark[] {
  try {
    const raw = localStorage.getItem(BOOKMARKS_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

function saveBookmarks(bm: Bookmark[]) {
  try {
    localStorage.setItem(BOOKMARKS_KEY, JSON.stringify(bm));
  } catch {
    // ignore
  }
}


function urlToTitle(url: string): string {
  return url
    .replace("https://", "")
    .replace("http://", "")
    .replace(/\/$/, "")
    .slice(0, 40);
}

interface Tab {
  label: string;      // webview label (backend identifier)
  url: string;        // current display URL (synced via nav events)
  title: string;
  history: string[];
  historyIndex: number;
}

export function Browser() {
  const [url, setUrl] = useState("");
  const [tabs, setTabs] = useState<Tab[]>([]);
  const [activeLabel, setActiveLabel] = useState<string | null>(null);
  const [bookmarks, setBookmarks] = useState<Bookmark[]>(loadBookmarks());
  const [browserInfo, setBrowserInfo] = useState<BrowserInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showBookmarks, setShowBookmarks] = useState(false);
  const [loading, setLoading] = useState(false);
  const contentRef = useRef<HTMLDivElement>(null);
  const activeLabelRef = useRef<string | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const addressRef = useRef<HTMLInputElement>(null);
  /** Addresses of closed tabs, newest last. */
  const closed = useRef<string[]>([]);

  useEffect(() => {
    activeLabelRef.current = activeLabel;
  }, [activeLabel]);

  useEffect(() => {
    saveBookmarks(bookmarks);
  }, [bookmarks]);

  const activeTab = tabs.find((t) => t.label === activeLabel) ?? null;
  const pageUrl = activeTab?.url;
  const pageTitle = activeTab?.title;
  useEffect(() => {
    setCurrentPage(pageUrl ? { url: pageUrl, title: pageTitle ?? "" } : null);
    return () => setCurrentPage(null);
  }, [pageUrl, pageTitle]);

  // Measure the browser content area. add_child() positions are relative to
  // the main window's content area — identical to getBoundingClientRect().
  const measureRect = useCallback(() => {
    const el = contentRef.current;
    if (!el) return null;
    const r = el.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) return null;
    return { x: r.left, y: r.top, width: r.width, height: r.height };
  }, []);

  const updateBounds = useCallback(async (label: string) => {
    const rect = measureRect();
    if (!rect) return;
    try {
      await browserWebviewSetBounds(label, rect);
    } catch {
      // webview may have been closed
    }
  }, [measureRect]);

  // Initial setup: browser info + restore existing webviews (view remount)
  useEffect(() => {
    if (!isDesktopRuntime()) return;
    void getBrowserInfo()
      .then(setBrowserInfo)
      .catch((e) => setError(humanizeError(e instanceof Error ? e.message : String(e))));
    void browserWebviewList()
      .then((wins) => {
        if (wins.length > 0) {
          setTabs(
            wins.map(([label, u]) => ({
              label,
              url: u,
              title: urlToTitle(u),
              history: [u],
              historyIndex: 0,
            }))
          );
          setActiveLabel(wins[0][0]);
          setUrl(wins[0][1]);
        }
      })
      .catch(() => undefined);
  }, []);

  // Subscribe to navigation/title events from the native webviews
  useEffect(() => {
    if (!isDesktopRuntime()) return;
    let unlistenNav: (() => void) | undefined;
    let unlistenTitle: (() => void) | undefined;

    void onBrowserWebviewNav((e) => {
      setLoading(false);
      setTabs((prev) =>
        prev.map((t) => {
          if (t.label !== e.label) return t;
          const u = e.url;
          if (t.history[t.historyIndex] === u) return { ...t, url: u };
          // Back/forward reconciliation
          if (t.historyIndex > 0 && t.history[t.historyIndex - 1] === u) {
            return { ...t, url: u, historyIndex: t.historyIndex - 1 };
          }
          if (
            t.historyIndex < t.history.length - 1 &&
            t.history[t.historyIndex + 1] === u
          ) {
            return { ...t, url: u, historyIndex: t.historyIndex + 1 };
          }
          const hist = [...t.history.slice(0, t.historyIndex + 1), u].slice(-MAX_HISTORY);
          return { ...t, url: u, history: hist, historyIndex: hist.length - 1 };
        })
      );
      if (activeLabelRef.current === e.label) {
        setUrl(e.url);
      }
    }).then((fn) => (unlistenNav = fn));

    void onBrowserWebviewTitle((e) => {
      if (!e.title) return;
      setTabs((prev) =>
        prev.map((t) => (t.label === e.label ? { ...t, title: e.title.slice(0, 60) } : t))
      );
    }).then((fn) => (unlistenTitle = fn));

    return () => {
      unlistenNav?.();
      unlistenTitle?.();
    };
  }, []);

  // Show active webview / hide others; position it over the content area.
  // While a menu or dialog is open all of them step aside: native pages are
  // drawn above everything the app draws itself.
  const covered = useOverlayOpen();
  useEffect(() => {
    if (!isDesktopRuntime()) return;
    for (const tab of tabs) {
      if (tab.label === activeLabel && !covered) {
        void updateBounds(tab.label).then(() => browserWebviewShow(tab.label));
      } else {
        void browserWebviewHide(tab.label);
      }
    }
    if (!activeLabel) {
      void browserWebviewHideAll();
    }
  }, [activeLabel, tabs, updateBounds, covered]);

  // Reposition when the content area resizes (window resize, layout changes)
  useEffect(() => {
    if (!isDesktopRuntime()) return;
    const el = contentRef.current;
    if (!el) return;
    const observer = new ResizeObserver(() => {
      if (activeLabelRef.current) {
        void updateBounds(activeLabelRef.current);
      }
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [updateBounds]);

  // Hide all webviews when leaving the browser view (unmount)
  useEffect(() => {
    return () => {
      if (isDesktopRuntime()) {
        void browserWebviewHideAll();
      }
    };
  }, []);

  const navigate = useCallback(
    async (rawUrl: string, existingLabel?: string | null) => {
      const input = resolveBrowserInput(rawUrl);
      if (input.kind === "empty") return;
      if (input.kind === "refused") {
        setError(input.reason);
        return;
      }
      const normalized = input.url;
      setError(null);
      setLoading(true);

      try {
        if (existingLabel) {
          await browserWebviewNavigate(existingLabel, normalized);
          setTabs((prev) =>
            prev.map((t) => {
              if (t.label !== existingLabel) return t;
              const hist = [...t.history.slice(0, t.historyIndex + 1), normalized].slice(-MAX_HISTORY);
              return { ...t, url: normalized, history: hist, historyIndex: hist.length - 1 };
            })
          );
        } else {
          const rect = measureRect() ?? { x: 0, y: 0, width: 800, height: 600 };
          const label = await browserWebviewOpen(normalized, rect);
          const newTab: Tab = {
            label,
            url: normalized,
            title: urlToTitle(normalized),
            history: [normalized],
            historyIndex: 0,
          };
          setTabs((prev) => [...prev, newTab]);
          setActiveLabel(label);
        }
        setUrl(normalized);
      } catch (e) {
        setError(humanizeError(e instanceof Error ? e.message : String(e)));
        setLoading(false);
      }
    },
    [measureRect]
  );

  // A page another view asked for opens in its own tab.
  const webRequest = useShellStore((s) => s.webRequest);
  useEffect(() => {
    const requested = webRequest && useShellStore.getState().takeWebRequest();
    if (requested) void navigate(requested);
  }, [webRequest, navigate]);

  const closeTab = useCallback(
    async (label: string) => {
      const gone = tabs.find((t) => t.label === label);
      if (gone) closed.current = [...closed.current, gone.url].slice(-10);
      try {
        await browserWebviewClose(label);
      } catch {
        // already gone
      }
      setTabs((prev) => {
        const filtered = prev.filter((t) => t.label !== label);
        if (activeLabel === label) {
          const next = filtered.length > 0 ? filtered[filtered.length - 1] : null;
          setActiveLabel(next ? next.label : null);
          setUrl(next ? next.url : "");
        }
        return filtered;
      });
    },
    [activeLabel, tabs]
  );

  const newTab = useCallback(() => {
    setActiveLabel(null);
    setUrl("");
    setError(null);
    addressRef.current?.focus();
  }, []);

  // Links that open a window become tabs, and downloads say where they went.
  useEffect(() => {
    if (!isDesktopRuntime()) return;
    let alive = true;
    const stop: (() => void)[] = [];
    const keep = (off: () => void) => (alive ? stop.push(off) : off());
    void onBrowserWebviewNewTab((u) => void navigate(u)).then(keep);
    void onBrowserWebviewDownload((ok) =>
      ok ? toast.success("Saved to Downloads") : toast.error("The download failed")
    ).then(keep);
    return () => {
      alive = false;
      stop.forEach((off) => off());
    };
  }, [navigate]);

  const goBack = useCallback(async () => {
    if (!activeLabel) return;
    try {
      await browserWebviewBack(activeLabel);
    } catch (e) {
      setError(humanizeError(e instanceof Error ? e.message : String(e)));
    }
  }, [activeLabel]);

  const goForward = useCallback(async () => {
    if (!activeLabel) return;
    try {
      await browserWebviewForward(activeLabel);
    } catch (e) {
      setError(humanizeError(e instanceof Error ? e.message : String(e)));
    }
  }, [activeLabel]);

  const reload = useCallback(async () => {
    if (!activeLabel) return;
    setLoading(true);
    try {
      await browserWebviewReload(activeLabel);
    } catch (e) {
      setError(humanizeError(e instanceof Error ? e.message : String(e)));
      setLoading(false);
    }
  }, [activeLabel]);

  const toggleBookmark = useCallback(() => {
    if (!activeTab) return;
    setBookmarks((prev) => {
      const exists = prev.find((b) => b.url === activeTab.url);
      if (exists) return prev.filter((b) => b.url !== activeTab.url);
      return [...prev, { title: activeTab.title, url: activeTab.url }];
    });
  }, [activeTab]);

  const isBookmarked = activeTab ? bookmarks.some((b) => b.url === activeTab.url) : false;

  const openInLibreWolf = useCallback(async () => {
    if (!activeTab) return;
    try {
      await browserOpenLibreWolf(activeTab.url);
    } catch (e) {
      setError(humanizeError(e instanceof Error ? e.message : String(e)));
    }
  }, [activeTab]);

  const openExternal = useCallback(async () => {
    if (!activeTab) return;
    try {
      await browserOpen(activeTab.url);
    } catch (e) {
      setError(humanizeError(e instanceof Error ? e.message : String(e)));
    }
  }, [activeTab]);

  // The usual browser keys, while the keyboard is in the browser. A page that
  // has the focus keeps its keys to itself.
  useEffect(() => {
    if (!isDesktopRuntime()) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      const inside = e.target instanceof Node && !!rootRef.current?.contains(e.target);
      const alone = e.target === document.body && useSplitStore.getState().beside === null;
      if (!inside && !alone) return;
      if (matchesShortcut(e, "mod+l")) addressRef.current?.select();
      else if (matchesShortcut(e, "mod+alt+t")) {
        const last = closed.current.pop();
        if (last) void navigate(last);
      } else if (matchesShortcut(e, "mod+t")) newTab();
      else if (matchesShortcut(e, "mod+w") && activeLabel) void closeTab(activeLabel);
      else if (matchesShortcut(e, "mod+r") && activeLabel) void reload();
      else return;
      if (matchesShortcut(e, "mod+l")) addressRef.current?.focus();
      e.preventDefault();
      e.stopPropagation();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [activeLabel, navigate, newTab, closeTab, reload]);

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Enter") {
      e.preventDefault();
      void navigate(url, activeLabel);
    }
  };

  if (!isDesktopRuntime()) {
    return (
      <div className="view browser-container">
        <div className="browser-error">
          <EmptyState
            icon={Globe}
            title="The browser runs in the desktop app"
            description="Browser requires the desktop runtime. Start with: npm run app"
          />
        </div>
      </div>
    );
  }

  return (
    <div className="view browser-container" ref={rootRef}>
      <div className="browser-tab-bar">
        {tabs.map((tab) => (
          <div
            key={tab.label}
            className={`browser-tab${activeLabel === tab.label ? " browser-tab-active" : ""}`}
            onClick={() => {
              setActiveLabel(tab.label);
              setUrl(tab.url);
              setError(null);
            }}
            onAuxClick={(e) => e.button === 1 && void closeTab(tab.label)}
          >
            <Globe size={14} />
            <span className="browser-tab-title">{tab.title}</span>
            <button
              type="button"
              className="browser-tab-close"
              aria-label="Close tab"
              onClick={(e) => {
                e.stopPropagation();
                void closeTab(tab.label);
              }}
            >
              <X size={14} />
            </button>
          </div>
        ))}
        <button
          className="browser-tab-new"
          onClick={newTab}
          title="New tab"
          aria-label="New tab"
        >
          <Plus size={14} />
        </button>
      </div>

      <div className="browser-toolbar">
        <IconButton
          label="Back"
          icon={<ArrowLeft size={16} />}
          onClick={goBack}
          disabled={!activeTab || activeTab.historyIndex <= 0}
          tooltipPlacement="bottom"
        />
        <IconButton
          label="Forward"
          icon={<ArrowRight size={16} />}
          onClick={goForward}
          disabled={!activeTab || activeTab.historyIndex >= activeTab.history.length - 1}
          tooltipPlacement="bottom"
        />
        <IconButton label="Reload" icon={<RotateCcw size={16} />} onClick={reload} disabled={!activeTab} tooltipPlacement="bottom" />

        <div className="browser-url-bar">
          <Globe size={14} className="browser-url-icon" />
          <input
            ref={addressRef}
            type="text"
            className="browser-url-input"
            placeholder="Search or enter URL…"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            onKeyDown={handleKeyDown}
            spellCheck={false}
            aria-label="Address"
          />
          {loading && <Spinner size={14} className="browser-loading-spinner" />}
        </div>

        <IconButton
          label={isBookmarked ? "Remove bookmark" : "Add bookmark"}
          icon={<Star size={16} fill={isBookmarked ? "currentColor" : "none"} className={isBookmarked ? "browser-bookmark-active" : undefined} />}
          onClick={toggleBookmark}
          disabled={!activeTab}
          active={isBookmarked}
          tooltipPlacement="bottom"
        />
        <IconButton
          label="Bookmarks"
          icon={<BookmarksIcon size={16} />}
          onClick={() => setShowBookmarks((s) => !s)}
          active={showBookmarks}
          tooltipPlacement="bottom"
        />
        {browserInfo?.librewolf_installed && (
          <IconButton
            label="Open in LibreWolf"
            icon={<Shield size={16} />}
            className="browser-librewolf-btn"
            onClick={openInLibreWolf}
            disabled={!activeTab}
            tooltipPlacement="bottom"
          />
        )}
        <IconButton
          label="Save this page as a note"
          icon={<Scissors size={16} />}
          onClick={() => activeTab && useShellStore.getState().setWebClipperOpen(true, activeTab.url)}
          disabled={!activeTab?.url}
          tooltipPlacement="bottom"
        />
        <IconButton
          label="Open in external browser"
          icon={<ExternalLink size={16} />}
          onClick={openExternal}
          disabled={!activeTab}
          tooltipPlacement="bottom"
        />
      </div>

      {showBookmarks && bookmarks.length > 0 && (
        <div className="browser-bookmarks-bar">
          {bookmarks.map((bm) => (
            <button
              key={bm.url}
              className="browser-bookmark-item"
              onClick={() => {
                void navigate(bm.url, activeLabel);
                setShowBookmarks(false);
              }}
            >
              <Globe size={14} />
              <span>{bm.title.slice(0, 30)}</span>
            </button>
          ))}
        </div>
      )}

      {error && <div className="browser-error-banner">{error}</div>}

      <div className="browser-content" ref={contentRef}>
        {!activeLabel && (
          <div className="browser-home">
            <h1>Where to?</h1>
            <form
              className="browser-home-search"
              onSubmit={(e) => {
                e.preventDefault();
                void navigate(url);
              }}
            >
              <Search size={18} aria-hidden="true" />
              <input
                autoFocus
                aria-label="Search the web or enter an address"
                placeholder="Search the web or enter an address"
                value={url}
                spellCheck={false}
                onChange={(e) => setUrl(e.target.value)}
              />
            </form>
            <div className="browser-home-tiles">
              {[...bookmarks, ...START_PAGES.filter((s) => !bookmarks.some((b) => b.url === s.url))].slice(0, 12).map((page) => (
                <button key={page.url} type="button" onClick={() => void navigate(page.url)} title={page.url}>
                  <span className="browser-home-tile" aria-hidden="true">
                    {page.title.trim().charAt(0).toUpperCase() || "·"}
                  </span>
                  <span className="browser-home-name">{page.title}</span>
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
