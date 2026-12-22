import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { RecentExport } from "../../types";

vi.mock("../../lib/ipc", () => ({
  isTauriRuntime: () => false,
  exportListRecent: vi.fn(),
  exportClearRecent: vi.fn().mockResolvedValue(undefined),
  exportOpenPath: vi.fn().mockResolvedValue(undefined),
  exportPrintDocument: vi.fn(),
  exportResolveScope: vi.fn().mockResolvedValue({ total: 0, notes: [], truncated: false, label: "" }),
  exportPreviewHtml: vi.fn().mockResolvedValue("<p>x</p>"),
  exportPreviewMarkdown: vi.fn().mockResolvedValue(""),
  exportListTags: vi.fn().mockResolvedValue([]),
  onExportProgress: vi.fn(async () => () => undefined),
}));

import * as ipc from "../../lib/ipc";
import { ExportView } from "./ExportView";
import { ToastProvider } from "../../ui";
import { useExportStore } from "../../lib/exportStore";
import { useAetherStore } from "../../lib/store";

const RECENTS: RecentExport[] = [
  {
    id: "1",
    kind: "site",
    title: "Garden",
    scope_label: "All notes (3 notes)",
    path: "/Users/demo/Sites/garden",
    created_at: new Date().toISOString(),
    items: 3,
    bytes: 4096,
    exists: true,
  },
  {
    id: "2",
    kind: "bundle",
    title: "notes",
    scope_label: "#rust (2 notes)",
    path: "/Users/demo/notes.zip",
    created_at: new Date().toISOString(),
    items: 2,
    bytes: 100,
    exists: false,
  },
];

const renderView = () =>
  render(
    <ToastProvider>
      <ExportView />
    </ToastProvider>
  );

describe("ExportView", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useExportStore.setState({ wizard: null, recents: [], recentsStatus: "idle", recentsError: null });
    useAetherStore.setState({ vaultPath: "/Users/demo/Vault", vaultNotes: [], selectedNotePath: null });
  });

  it("offers the three export flows", async () => {
    vi.mocked(ipc.exportListRecent).mockResolvedValue([]);
    renderView();
    expect(screen.getByRole("heading", { name: "Export" })).toBeInTheDocument();
    for (const title of ["Note as PDF", "Note as web page", "Website", "Zip of Markdown files"]) {
      expect(screen.getByRole("heading", { name: title })).toBeInTheDocument();
    }
    expect(await screen.findByText("No exports yet")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Publish site/ }));
    expect(await screen.findByRole("dialog", { name: "Publish as static site" })).toBeInTheDocument();
  });

  it("lists recent exports with open and reveal actions", async () => {
    vi.mocked(ipc.exportListRecent).mockResolvedValue(RECENTS);
    renderView();
    expect(await screen.findByText("Garden")).toBeInTheDocument();
    expect(screen.getByText("Moved or deleted")).toBeInTheDocument();
    const row = screen.getByText("Garden").closest(".ui-list-row") as HTMLElement;
    fireEvent.click(within(row).getByRole("button", { name: "Open site in browser" }));
    expect(ipc.exportOpenPath).toHaveBeenCalledWith("/Users/demo/Sites/garden/index.html", false);
    fireEvent.click(within(row).getByRole("button", { name: "Show in folder" }));
    expect(ipc.exportOpenPath).toHaveBeenCalledWith("/Users/demo/Sites/garden", true);
    const missing = screen.getByText("notes").closest(".ui-list-row") as HTMLElement;
    expect(within(missing).queryByRole("button", { name: "Show in folder" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: /Clear list/ }));
    await waitFor(() => expect(ipc.exportClearRecent).toHaveBeenCalled());
    expect(await screen.findByText("No exports yet")).toBeInTheDocument();
  });

  it("saves the chosen note as PDF right from the first card", async () => {
    vi.mocked(ipc.exportListRecent).mockResolvedValue([]);
    useAetherStore.setState({
      vaultNotes: [{ path: "/Users/demo/Vault/Essay.md", name: "Essay" }] as never,
    });
    vi.mocked(ipc.exportPrintDocument).mockResolvedValue({ title: "Essay", css: "", body: "", warnings: [] });
    window.print = vi.fn();
    renderView();
    const save = screen.getByRole("button", { name: "Save as PDF…" });
    expect(save).toBeDisabled();
    fireEvent.change(screen.getByRole("combobox", { name: "Note to save as PDF" }), {
      target: { value: "/Users/demo/Vault/Essay.md" },
    });
    fireEvent.click(save);
    await waitFor(() =>
      expect(ipc.exportPrintDocument).toHaveBeenCalledWith("/Users/demo/Vault/Essay.md", expect.anything())
    );
    await waitFor(() => expect(window.print).toHaveBeenCalled());
  });

  it("shows loading errors", async () => {
    vi.mocked(ipc.exportListRecent).mockRejectedValue(new Error("disk unreadable"));
    renderView();
    expect(await screen.findByRole("alert")).toHaveTextContent("disk unreadable");
  });
});
