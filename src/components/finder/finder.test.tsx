import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { resetMockState, setMockLatency } from "../../lib/mock/backend";
import { fileSize, kindLabel } from "../../lib/finder/format";
import { currentTrack, usePlayerStore } from "../../lib/finder/player";
import { useFinderStore, useQuickLook } from "../../lib/finder/store";
import { useAetherStore } from "../../lib/store";
import { useToastStore } from "../../ui/Toast";
import { FilesView } from "./FilesView";
import { MediaView, clock, useMediaShelf } from "./MediaView";
import { PlayerChip, PlayerHost } from "./Player";
import { useReadingStore } from "../../lib/finder/reading";
import { readTextFile, writeTextFile } from "../../lib/ipc";
import { useSplitStore } from "../../shell/split";
import { QuickLook } from "./QuickLook";
import { ReadingView } from "./ReadingView";

const HOME = "/Users/demo";
const initial = useFinderStore.getInitialState();

beforeEach(() => {
  vi.stubEnv("VITE_AETHER_MOCK", "1");
  setMockLatency(0);
  resetMockState();
  window.localStorage.clear();
  Element.prototype.scrollIntoView = vi.fn();
  vi.spyOn(window.HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
  vi.spyOn(window.HTMLMediaElement.prototype, "pause").mockImplementation(() => undefined);
  useFinderStore.setState(initial, true);
  useQuickLook.setState({ entry: null, all: [] });
  usePlayerStore.getState().stop();
  useReadingStore.setState({ entry: null, recent: [] });
  useSplitStore.setState({ beside: null });
  useMediaShelf.setState({ shelf: "image" });
  useAetherStore.setState({ view: "files", vaultPath: null, projects: [] });
  useToastStore.getState().clear();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

const box = () => screen.getByRole("listbox", { name: "Files" });
const file = (name: string) => within(box()).findByRole("option", { name });
const press = (key: string, extra: object = {}) => fireEvent.keyDown(box(), { key, ...extra });
const titles = () => useToastStore.getState().toasts.map((t) => t.title);

/** Files with access granted, in a folder of the home folder. */
const openAt = async (folder: string) => {
  render(<FilesView />);
  fireEvent.click(await screen.findByRole("button", { name: "Open my folders" }));
  await screen.findByRole("listbox", { name: "Files" });
  await waitFor(() => expect(useFinderStore.getState().listing).not.toBeNull());
  await act(() => useFinderStore.getState().open(`${HOME}/${folder}`));
};

describe("FilesView", () => {
  it("asks first, then shows folders and leads through them", async () => {
    await openAt("Documents");
    fireEvent.doubleClick(await file("Uni"));
    fireEvent.doubleClick(await file("Algorithms"));
    await file("Lecture 2.pdf");
    expect(within(box()).getAllByRole("option").map((o) => o.getAttribute("aria-label"))).toEqual([
      "Exercise 3.pdf",
      "Lecture 1.pdf",
      "Lecture 2.pdf",
      "Lecture 10.pdf",
      "solution.py",
    ]);
    fireEvent.click(screen.getByRole("button", { name: "Uni" }));
    await file("Thesis");
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    await file("Lecture 2.pdf");
    // Up selects the folder one came from.
    press("ArrowUp", { ctrlKey: true });
    await waitFor(() => expect(useFinderStore.getState().selection).toEqual([`${HOME}/Documents/Uni/Algorithms`]));
  });

  it("selects with mouse and keyboard and looks into a file", async () => {
    render(<QuickLook />);
    await openAt("Documents/Uni/Algorithms");
    fireEvent.click(await file("Lecture 1.pdf"));
    fireEvent.click(await file("Lecture 10.pdf"), { shiftKey: true });
    expect(useFinderStore.getState().selection).toHaveLength(3);
    expect(screen.getByText(/3 of 5 selected · 5.4 MB/)).toBeInTheDocument();
    fireEvent.click(await file("Lecture 2.pdf"), { ctrlKey: true });
    expect(useFinderStore.getState().selection).toHaveLength(2);
    press("s");
    press("o");
    expect(useFinderStore.getState().selection).toEqual([`${HOME}/Documents/Uni/Algorithms/solution.py`]);
    press(" ");
    const look = await screen.findByRole("dialog", { name: "solution.py" });
    expect(await within(look).findByText(/def merge_sort/)).toBeInTheDocument();
    fireEvent.keyDown(window, { key: "ArrowLeft" });
    expect(await screen.findByRole("dialog", { name: "Lecture 10.pdf" })).toBeInTheDocument();
    fireEvent.keyDown(window, { key: " " });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("creates, renames, duplicates and throws away", async () => {
    await openAt("Documents/Umzug");
    fireEvent.click(screen.getByRole("button", { name: "New folder or file" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "New folder" }));
    const field = await screen.findByRole("textbox", { name: "New name for New folder" });
    fireEvent.change(field, { target: { value: "Kisten" } });
    fireEvent.keyDown(field, { key: "Enter" });
    await file("Kisten");
    fireEvent.click(await file("Kosten.xlsx"));
    press("d", { ctrlKey: true });
    await file("Kosten 2.xlsx");
    press("F2");
    const again = await screen.findByRole("textbox", { name: "New name for Kosten 2.xlsx" });
    fireEvent.change(again, { target: { value: "Kosten.xlsx" } });
    fireEvent.keyDown(again, { key: "Enter" });
    await waitFor(() => expect(titles()).toContain("Could not rename it"));
    fireEvent.click(await file("Kosten 2.xlsx"));
    press("Delete");
    await waitFor(() => expect(within(box()).queryByRole("option", { name: "Kosten 2.xlsx" })).toBeNull());
    expect(titles()).toContain("“Kosten 2.xlsx” is in the trash");
  });

  it("makes a text file, zips it and remembers the order", async () => {
    await openAt("Documents/Umzug");
    fireEvent.contextMenu(box());
    fireEvent.click(await screen.findByRole("menuitem", { name: "New text file" }));
    const field = await screen.findByRole("textbox", { name: "New name for Untitled.txt" });
    fireEvent.change(field, { target: { value: "notes.py" } });
    fireEvent.keyDown(field, { key: "Enter" });
    fireEvent.contextMenu(await file("notes.py"));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Compress to ZIP" }));
    await file("notes.py.zip");
    act(() => useFinderStore.getState().setSort("size"));
    expect(window.localStorage.getItem("aether-files-sort")).toBe("size");
    act(() => useFinderStore.getState().setSort("name"));
  });

  it("moves by cut and paste and by dropping, with a way back", async () => {
    await openAt("Documents/Umzug");
    fireEvent.click(await file("Kosten.xlsx"));
    press("x", { ctrlKey: true });
    await act(() => useFinderStore.getState().open(`${HOME}/Desktop`));
    press("v", { ctrlKey: true });
    await file("Kosten.xlsx");
    const undo = useToastStore.getState().toasts.find((t) => t.title === "Moved 1 item")?.action;
    act(() => undo?.onClick());
    await waitFor(() => expect(within(box()).queryByRole("option", { name: "Kosten.xlsx" })).toBeNull());

    const data = new Map<string, string>();
    const dataTransfer = {
      setData: (type: string, value: string) => void data.set(type, value),
      getData: (type: string) => data.get(type) ?? "",
      get types() {
        return [...data.keys()];
      },
      dropEffect: "",
      effectAllowed: "",
    };
    fireEvent.dragStart(await file("Todo.txt"), { dataTransfer });
    const downloads = screen.getByRole("button", { name: "Downloads" });
    fireEvent.dragOver(downloads, { dataTransfer });
    expect(downloads).toHaveClass("is-over");
    fireEvent.drop(downloads, { dataTransfer });
    await waitFor(() => expect(within(box()).queryByRole("option", { name: "Todo.txt" })).toBeNull());
  });

  it("finds by name below the folder and says where", async () => {
    await openAt("Documents");
    fireEvent.change(screen.getByPlaceholderText("Find here"), { target: { value: "lecture 10" } });
    const hit = await file("Lecture 10.pdf");
    expect(within(hit).getByText("Algorithms")).toBeInTheDocument();
    fireEvent.change(screen.getByPlaceholderText("Find here"), { target: { value: "zzz" } });
    expect(await screen.findByText("Nothing named “zzz” in here")).toBeInTheDocument();
  });
});

describe("reading and changing", () => {
  it("keeps a document open beside the work and remembers it", async () => {
    render(<QuickLook />);
    await openAt("Documents/Uni/Algorithms");
    fireEvent.click(await file("Lecture 1.pdf"));
    press(" ");
    fireEvent.click(within(await screen.findByRole("dialog", { name: "Lecture 1.pdf" })).getByRole("button", { name: "Read beside" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(useSplitStore.getState().beside).toBe("reading");
    render(<ReadingView />);
    expect(await screen.findByTitle("Lecture 1.pdf")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "All documents" }));
    const list = screen.getByRole("list", { name: "Documents read last" });
    expect(within(list).getAllByRole("listitem")).toHaveLength(1);
    fireEvent.click(within(list).getByRole("button", { name: "Take Lecture 1.pdf off the list" }));
    expect(screen.getByText("Read next to your notes")).toBeInTheDocument();
  });

  it("changes a text in the preview, and not over somebody else's change", async () => {
    render(<QuickLook />);
    await openAt("Documents/Uni/Algorithms");
    fireEvent.click(await file("solution.py"));
    press(" ");
    const look = within(await screen.findByRole("dialog", { name: "solution.py" }));
    fireEvent.click(await look.findByRole("button", { name: "Edit" }));
    const field = look.getByRole("textbox", { name: "Text of solution.py" });
    // Keys go to the text, not to the preview.
    fireEvent.keyDown(field, { key: " " });
    fireEvent.change(field, { target: { value: "print(1)" } });
    fireEvent.click(look.getByRole("button", { name: "Save" }));
    expect(await look.findByText("print(1)", { selector: "pre" })).toBeInTheDocument();
    const path = `${HOME}/Documents/Uni/Algorithms/solution.py`;
    await expect(readTextFile(path)).resolves.toBe("print(1)");
    fireEvent.click(look.getByRole("button", { name: "Edit" }));
    await writeTextFile(path, "print(1)", "other");
    fireEvent.change(look.getByRole("textbox"), { target: { value: "mine" } });
    fireEvent.click(look.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(titles()).toContain("Could not save “solution.py”"));
    await expect(readTextFile(path)).resolves.toBe("other");
  });
});

describe("Media and the player", () => {
  it("shows photos by month and opens them large", async () => {
    render(
      <>
        <MediaView />
        <QuickLook />
      </>
    );
    fireEvent.click(await screen.findByRole("button", { name: "Open my folders" }));
    fireEvent.click(await screen.findByRole("button", { name: "Aurora" }));
    expect(await screen.findByRole("dialog", { name: "Aurora.jpg" })).toBeInTheDocument();
  });

  it("plays a queue that outlives the view", async () => {
    const { unmount } = render(<MediaView />);
    render(
      <>
        <PlayerHost />
        <PlayerChip />
      </>
    );
    fireEvent.click(await screen.findByRole("button", { name: "Open my folders" }));
    fireEvent.click(await screen.findByRole("radio", { name: "Music" }));
    fireEvent.click(await screen.findByRole("button", { name: "Play Rain on Glass" }));
    await waitFor(() => expect(window.HTMLMediaElement.prototype.play).toHaveBeenCalled());
    unmount();
    expect(screen.getByRole("button", { name: "Rain on Glass" })).toBeInTheDocument();
    fireEvent.ended(document.querySelector("audio")!);
    expect(currentTrack(usePlayerStore.getState())?.name).toBe("Night Drive.mp3");
    fireEvent.click(screen.getByRole("button", { name: "Pause" }));
    expect(usePlayerStore.getState().playing).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Close the player" }));
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("goes to the start before it goes back a song", () => {
    const track = (name: string) => ({ name, path: `/${name}`, kind: "audio" as const, size: 1, modified: 0 });
    const queue = [track("a"), track("b")];
    const player = usePlayerStore.getState();
    player.play(queue[1], queue);
    player.progress(20, 60);
    player.previous();
    expect(usePlayerStore.getState()).toMatchObject({ index: 1, time: 0 });
    player.previous();
    expect(usePlayerStore.getState().index).toBe(0);
  });
});

describe("file words", () => {
  it("writes sizes, kinds and times", () => {
    expect([0, 999, 1500, 1_840_000, 184_000_000, 2.5e9].map(fileSize)).toEqual(["0 B", "999 B", "2 KB", "1.8 MB", "184 MB", "2.5 GB"]);
    expect([kindLabel("folder", "x"), kindLabel("text", "a.py"), kindLabel("image", "a.png")]).toEqual(["Folder", "PY text", "Picture"]);
    expect([clock(0), clock(75), clock(Number.NaN)]).toEqual(["0:00", "1:15", "0:00"]);
  });
});
