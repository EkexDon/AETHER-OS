import { describe, expect, it, vi, beforeEach } from "vitest";

const desktop = vi.hoisted(() => ({ on: false }));
vi.mock("../lib/ipc", () => ({
  isDesktopRuntime: () => desktop.on,
  getBrowserInfo: vi.fn(),
  browserOpen: vi.fn(),
  browserOpenLibreWolf: vi.fn(),
  browserWebviewOpen: vi.fn(),
  browserWebviewClose: vi.fn(),
  browserWebviewNavigate: vi.fn(),
  browserWebviewBack: vi.fn(),
  browserWebviewForward: vi.fn(),
  browserWebviewReload: vi.fn(),
  browserWebviewList: vi.fn(),
  browserWebviewSetBounds: vi.fn(),
  browserWebviewShow: vi.fn(),
  browserWebviewHide: vi.fn(),
  browserWebviewHideAll: vi.fn(),
  onBrowserWebviewNav: vi.fn().mockResolvedValue(() => undefined),
  onBrowserWebviewTitle: vi.fn().mockResolvedValue(() => undefined),
  onBrowserWebviewNewTab: vi.fn().mockResolvedValue(() => undefined),
  onBrowserWebviewDownload: vi.fn().mockResolvedValue(() => undefined),
}));

import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import * as ipc from "../lib/ipc";
import { Browser } from "./Browser";

describe("Browser", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    try { localStorage.clear(); } catch { /* jsdom may not support */ }
  });

  it("shows error when not in desktop runtime", () => {
    render(<Browser />);
    expect(screen.getByText(/desktop runtime/i)).toBeTruthy();
  });

  it("renders browser error with Globe icon text", () => {
    render(<Browser />);
    expect(screen.getByText(/Browser requires the desktop runtime/i)).toBeTruthy();
  });

  it("closes a tab with the keyboard and brings it back", async () => {
    desktop.on = true;
    vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
    for (const call of [ipc.getBrowserInfo, ipc.browserWebviewClose, ipc.browserWebviewShow, ipc.browserWebviewHide, ipc.browserWebviewHideAll, ipc.browserWebviewSetBounds]) {
      vi.mocked(call as () => Promise<unknown>).mockResolvedValue(undefined);
    }
    vi.mocked(ipc.browserWebviewList).mockResolvedValue([["browser-webview-1", "https://example.com/"]]);
    vi.mocked(ipc.browserWebviewOpen).mockResolvedValue("browser-webview-2");
    render(<Browser />);
    const address = await screen.findByRole("textbox", { name: "Address" });
    await screen.findByRole("button", { name: "Close tab" });
    fireEvent.keyDown(address, { key: "w", ctrlKey: true });
    await waitFor(() => expect(screen.queryByRole("button", { name: "Close tab" })).toBeNull());
    fireEvent.keyDown(address, { key: "t", ctrlKey: true, altKey: true });
    await waitFor(() => expect(ipc.browserWebviewOpen).toHaveBeenCalledWith("https://example.com/", expect.anything()));
    desktop.on = false;
    vi.unstubAllGlobals();
  });
});
