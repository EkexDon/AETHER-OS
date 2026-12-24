import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";

vi.mock("../lib/ipc", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/ipc")>()),
  indexVault: vi.fn(),
  openProject: vi.fn().mockResolvedValue(undefined),
  createNote: vi.fn().mockResolvedValue("/vault/New.md"),
  getVaultNotes: vi.fn().mockResolvedValue([]),
  getMemoryFacts: vi.fn().mockResolvedValue([]),
  logFrontendError: vi.fn().mockResolvedValue(undefined),
  isDesktopRuntime: () => false,
  isTauriRuntime: () => false,
}));

import { Dock } from "./Dock";
import { Toolbar } from "./Toolbar";
import { ViewHost, enterFrom } from "./ViewHost";
import { useSplitStore } from "./split";
import { windowView } from "./windows";
import { skyPhase } from "./sky";
import { useShellStore } from "./shellStore";
import { useGlobalShortcuts } from "./useGlobalShortcuts";
import { useAetherStore } from "../lib/store";
import { useThemeStore } from "../lib/theme";
import { useAppearanceStore } from "../lib/appearance";
import { useAreaStore } from "../views/areas";
import { isMacPlatform } from "../lib/shortcuts";
import { buildTree } from "../components/VaultSidebar";

function modKey(key: string, extra: Partial<KeyboardEventInit> = {}) {
  const mac = isMacPlatform();
  fireEvent.keyDown(window, { key, metaKey: mac, ctrlKey: !mac, ...extra });
}

function Shortcuts() {
  useGlobalShortcuts();
  return null;
}

beforeEach(() => {
  localStorage.clear();
  useAetherStore.setState({ view: "dashboard", vaultPath: "/vault/Second-Brain", vaultNotes: [], health: null });
  useShellStore.setState({ launcherOpen: false, settingsOpen: false, shortcutsOpen: false, newNoteOpen: false, creating: null });
  useAppearanceStore.setState({ sidebarHidden: false });
  useAreaStore.setState({ last: {} });
  useThemeStore.setState({ preference: "dark", resolved: "dark" });
});

describe("Dock", () => {
  it("names every area, marks the current one and opens the others", () => {
    render(<Dock />);
    expect(screen.getAllByRole("button").map((b) => b.textContent || b.getAttribute("aria-label"))).toEqual([
      "Today",
      "Notes",
      "Calendar",
      "Code",
      "Files",
      "Web",
      "System",
      "Settings",
    ]);
    expect(screen.getByRole("button", { name: "Today" })).toHaveAttribute("aria-current", "page");
    fireEvent.click(screen.getByRole("button", { name: "Calendar" }));
    expect(useAetherStore.getState().view).toBe("calendar");
    expect(screen.getByRole("button", { name: "Calendar" })).toHaveAttribute("aria-current", "page");
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    expect(useShellStore.getState().settingsOpen).toBe(true);
  });
});

describe("Toolbar", () => {
  it("shows the tabs of the area and keeps rare views in a menu", () => {
    useAetherStore.setState({ view: "editor" });
    render(<Toolbar />);
    const tabs = screen.getByRole("navigation", { name: "Notes views" });
    expect(within(tabs).getAllByRole("button").map((b) => b.textContent)).toEqual(["Notes", "Study", "Graph", "More"]);
    fireEvent.click(within(tabs).getByRole("button", { name: "More" }));
    fireEvent.click(screen.getByRole("menuitemradio", { name: "History" }));
    expect(useAetherStore.getState().view).toBe("history");
    expect(within(tabs).getByRole("button", { name: "History" })).toHaveAttribute("aria-current", "page");
  });

  it("names a view that stands alone", () => {
    useAetherStore.setState({ view: "browser" });
    render(<Toolbar />);
    expect(screen.getByText("Browser")).toBeInTheDocument();
    expect(screen.queryByRole("navigation")).toBeNull();
  });

  it("hides the note tree only where there is one", () => {
    useAetherStore.setState({ view: "editor" });
    const { unmount } = render(<Toolbar />);
    fireEvent.click(screen.getByRole("button", { name: "Hide sidebar" }));
    expect(useAppearanceStore.getState().sidebarHidden).toBe(true);
    unmount();
    useAetherStore.setState({ view: "calendar" });
    render(<Toolbar />);
    expect(screen.queryByRole("button", { name: "Show sidebar" })).toBeNull();
  });

  it("creates everything from one menu", async () => {
    render(<Toolbar />);
    fireEvent.click(screen.getByRole("button", { name: "New" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "New task" }));
    await waitFor(() => expect(useShellStore.getState().creating).toBe("task"));
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("keeps the background state in the status panel", () => {
    useAetherStore.setState({
      vaultStats: { note_count: 12, total_tasks: 0, open_tasks: 0, total_cards: 0, total_tags: 0, total_links: 0 },
      health: { ollama_online: true, openrouter_configured: false, claude_configured: false, vault_connected: true },
    });
    render(<Toolbar />);
    expect(screen.queryByRole("dialog", { name: "Status" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Status" }));
    const panel = screen.getByRole("dialog", { name: "Status" });
    expect(within(panel).getByText("Second-Brain")).toBeInTheDocument();
    expect(within(panel).getByText("12 notes")).toBeInTheDocument();
    expect(within(panel).getByText("online")).toBeInTheDocument();
    fireEvent.click(within(panel).getByRole("radio", { name: "Light" }));
    expect(document.documentElement.dataset.theme).toBe("light");
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "Status" })).toBeNull();
  });
});

describe("sky and transitions", () => {
  it("follows the time of day", () => {
    expect([4.5, 5, 9, 16.9, 17, 21].map(skyPhase)).toEqual(["night", "dawn", "day", "day", "dusk", "night"]);
  });

  it("moves views the way their places lie", () => {
    expect(enterFrom("dashboard", "calendar")).toBe("down");
    expect(enterFrom("terminal", "editor")).toBe("up");
    expect(enterFrom("projects", "terminal")).toBe("right");
    expect(enterFrom("history", "editor")).toBe("left");
    expect(enterFrom("search", "editor")).toBe("none");
  });
});

describe("global shortcuts", () => {
  it("routes mod+k, mod+/, mod+, and mod+digit to commands", async () => {
    render(<Shortcuts />);
    modKey("k");
    await act(async () => undefined);
    expect(useShellStore.getState().launcherOpen).toBe(true);
    modKey("/");
    await act(async () => undefined);
    expect(useShellStore.getState().shortcutsOpen).toBe(true);
    modKey(",");
    await act(async () => undefined);
    expect(useShellStore.getState().settingsOpen).toBe(true);
    useAreaStore.getState().remember("terminal");
    modKey("4");
    await act(async () => undefined);
    expect(useAetherStore.getState().view).toBe("terminal");
  });

  it("leaves events alone that an editor already handled", async () => {
    render(<Shortcuts />);
    const mac = isMacPlatform();
    const ev = new KeyboardEvent("keydown", { key: "k", metaKey: mac, ctrlKey: !mac, bubbles: true, cancelable: true });
    ev.preventDefault();
    window.dispatchEvent(ev);
    await act(async () => undefined);
    expect(useShellStore.getState().launcherOpen).toBe(false);
  });

  it("ignores plain keys", async () => {
    render(<Shortcuts />);
    fireEvent.keyDown(window, { key: "k" });
    await act(async () => undefined);
    expect(useShellStore.getState().launcherOpen).toBe(false);
  });
});

describe("split view", () => {
  beforeEach(() => {
    useSplitStore.setState({ beside: null });
    useAetherStore.setState({ view: "tools" });
  });
  const Host = () => <ViewHost view={useAetherStore((s) => s.view)} />;
  const frame = (mode: string) => document.querySelector(`.view-frame[data-view="${mode}"]`);

  it("asks what goes beside, changes sides and closes", async () => {
    render(<Host />);
    act(() => useSplitStore.getState().toggle());
    fireEvent.click(screen.getByRole("button", { name: "Media" }));
    expect(frame("media")).toHaveClass("is-beside");
    expect(frame("tools")).not.toHaveClass("is-beside");
    const tools = frame("tools");
    fireEvent.click(screen.getByRole("button", { name: "Change sides" }));
    expect(useAetherStore.getState().view).toBe("media");
    expect(frame("tools")).toBe(tools);
    expect(tools).toHaveClass("is-beside");
    // Going to what is already there keeps both halves as they are.
    act(() => useAetherStore.getState().setView("tools"));
    expect(useAetherStore.getState().view).toBe("media");
    expect(useSplitStore.getState().beside).toBe("tools");
    expect(document.querySelector(".split-pulse")).not.toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Change sides" }));
    fireEvent.click(screen.getByRole("button", { name: "Close the right half" }));
    expect(frame("media")).toBeNull();
    await screen.findByLabelText("Calculation");
  });

  it("opens beside from the dock's right-click menu and moves the line", () => {
    render(
      <>
        <Dock />
        <Host />
      </>
    );
    fireEvent.contextMenu(screen.getByRole("button", { name: "Files" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Open beside" }));
    expect(useSplitStore.getState().beside).toBe("files");
    const line = screen.getByRole("separator", { name: "Resize both halves" });
    act(() => useSplitStore.getState().setRatio(0.5));
    fireEvent.keyDown(line, { key: "ArrowRight" });
    expect(line).toHaveAttribute("aria-valuenow", "55");
    act(() => useSplitStore.getState().setRatio(0.01));
    expect(line).toHaveAttribute("aria-valuenow", "25");
  });

  it("only gives safe views a window of their own", () => {
    expect(windowView("?window=files")).toBe("files");
    expect(windowView("?window=editor")).toBeNull();
    expect(windowView("")).toBeNull();
  });
});

describe("ViewHost", () => {
  it("renders the active view and keeps keep-alive views mounted but hidden", async () => {
    const { rerender, container } = render(<ViewHost view="memory" />);
    expect(container.querySelector('[data-view="memory"]')).not.toBeNull();
    rerender(<ViewHost view="terminal" />);
    expect(container.querySelector('[data-view="terminal"]')).not.toBeNull();
    rerender(<ViewHost view="memory" />);
    const terminal = container.querySelector('[data-view="terminal"]');
    expect(terminal).not.toBeNull();
    expect(terminal).toHaveClass("is-hidden");
  });
});

describe("vault tree", () => {
  it("is relative to the notes folder, folders first, naturally sorted", () => {
    const tree = buildTree(
      [
        { path: "/v/Welcome.md", name: "Welcome" },
        { path: "/v/daily/2026-09-22.md", name: "2026-09-22" },
        { path: "/v/10-Archive/a.md", name: "a" },
        { path: "/v/2-Areas/b.md", name: "b" },
      ],
      "/v/"
    );
    expect(tree.map((n) => n.name)).toEqual(["2-Areas", "10-Archive", "daily", "Welcome"]);
    expect(tree[3].path).toBe("/v/Welcome.md");
    expect(tree[2].children[0].name).toBe("2026-09-22");
  });
});
