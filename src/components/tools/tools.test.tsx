import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { resetMockState, setMockLatency } from "../../lib/mock/backend";
import { controlState } from "../../lib/ipc";
import { useAetherStore } from "../../lib/store";
import { useClockStore } from "../../lib/tools/clock";
import { useSplitStore } from "../../shell/split";
import { ConfirmHost } from "../../ui";
import { useToastStore } from "../../ui/Toast";
import { SystemMonitor } from "../SystemMonitor";
import { AppsView } from "./AppsView";
import { ControlCenter } from "./ControlCenter";
import { TimerChip, TimerHost, ToolsView, useToolStore } from "./ToolsView";

const writeText = vi.fn(() => Promise.resolve());

beforeEach(() => {
  vi.stubEnv("VITE_AETHER_MOCK", "1");
  setMockLatency(0);
  resetMockState();
  window.localStorage.clear();
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
  writeText.mockClear();
  useToolStore.setState({ tool: "calculator" });
  useClockStore.getState().clearTimer();
  useClockStore.getState().resetStopwatch();
  useSplitStore.setState({ beside: null });
  useAetherStore.setState({ view: "tools" });
  useToastStore.getState().clear();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

const titles = () => useToastStore.getState().toasts.map((t) => t.title);

describe("ToolsView", () => {
  it("calculates while typing and keeps a tape", () => {
    render(<ToolsView />);
    const field = screen.getByLabelText("Calculation");
    fireEvent.change(field, { target: { value: "200 + 19%" } });
    expect(screen.getByLabelText("Result")).toHaveTextContent("238");
    fireEvent.submit(field.closest("form")!);
    expect(field).toHaveValue("238");
    for (const key of ["×", "2", "="]) fireEvent.click(screen.getByRole("button", { name: key }));
    expect(field).toHaveValue("476");
    fireEvent.click(screen.getByRole("button", { name: "Copy 238" }));
    expect(writeText).toHaveBeenCalledWith("238");
    fireEvent.click(screen.getByRole("button", { name: "Clear" }));
    expect(field).toHaveValue("");
  });

  it("converts units", () => {
    render(<ToolsView />);
    fireEvent.click(screen.getByRole("radio", { name: "Convert" }));
    fireEvent.click(screen.getByRole("radio", { name: "Temperature" }));
    fireEvent.change(screen.getByLabelText("Amount"), { target: { value: "100" } });
    expect(screen.getByText("212 °F")).toBeInTheDocument();
  });

  it("formats and explains for developers", async () => {
    render(<ToolsView />);
    fireEvent.click(screen.getByRole("radio", { name: "Developer" }));
    fireEvent.change(screen.getByLabelText("Input"), { target: { value: '{"a":1' } });
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Input"), { target: { value: '{"a":1}' } });
    await waitFor(() => expect(screen.getByLabelText("Result").textContent).toBe('{\n  "a": 1\n}'));
  });
});

describe("timer", () => {
  it("runs in the toolbar and rings anywhere", () => {
    vi.useFakeTimers();
    useToolStore.setState({ tool: "clock" });
    const { unmount } = render(<ToolsView />);
    render(
      <>
        <TimerHost />
        <TimerChip />
      </>
    );
    fireEvent.change(screen.getByLabelText("Own time"), { target: { value: "1:30" } });
    fireEvent.click(screen.getByRole("button", { name: "Start 1:30" }));
    unmount();
    act(() => void vi.advanceTimersByTime(30_000));
    expect(screen.getByRole("button", { name: "1:00" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Pause the timer" }));
    act(() => void vi.advanceTimersByTime(600_000));
    expect(titles()).toEqual([]);
    fireEvent.click(screen.getByRole("button", { name: "Go on with the timer" }));
    act(() => void vi.advanceTimersByTime(61_000));
    expect(titles()).toEqual(["Time is up"]);
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("takes laps", () => {
    vi.useFakeTimers();
    useToolStore.setState({ tool: "clock" });
    render(<ToolsView />);
    const watch = within(screen.getByRole("region", { name: "Stopwatch" }));
    fireEvent.click(watch.getByRole("button", { name: "Start" }));
    act(() => void vi.advanceTimersByTime(2500));
    fireEvent.click(watch.getByRole("button", { name: "Lap" }));
    act(() => void vi.advanceTimersByTime(1000));
    fireEvent.click(watch.getByRole("button", { name: "Lap" }));
    expect(watch.getAllByRole("listitem")[0]).toHaveTextContent("Lap 20:01.00:03.5");
  });
});

describe("control center", () => {
  it("switches Wi-Fi, staying awake, volume and the split view", async () => {
    const leave = vi.fn();
    render(<ControlCenter open onLeave={leave} />);
    fireEvent.click(await screen.findByRole("button", { name: "Wi-Fi", pressed: true }));
    fireEvent.click(screen.getByRole("button", { name: "Stay awake", pressed: false }));
    fireEvent.change(screen.getByRole("slider", { name: "Volume" }), { target: { value: "70" } });
    await waitFor(async () => expect(await controlState()).toMatchObject({ wifi: false, awake: true, volume: { level: 70, muted: false } }));
    fireEvent.click(screen.getByRole("button", { name: "Mute" }));
    await waitFor(async () => expect((await controlState()).volume?.muted).toBe(true));
    fireEvent.click(screen.getByRole("button", { name: "Split view" }));
    expect(leave).toHaveBeenCalled();
    expect(useSplitStore.getState().beside).toBe("choose");
  });
});

describe("apps and processes", () => {
  it("finds an app and starts it with Enter", async () => {
    render(<AppsView />);
    await screen.findByRole("button", { name: "Safari" });
    fireEvent.change(screen.getByPlaceholderText("Find an app"), { target: { value: "saf" } });
    expect(screen.queryByRole("button", { name: "Slack" })).toBeNull();
    fireEvent.submit(screen.getByPlaceholderText("Find an app").closest("form")!);
    await waitFor(() => expect(titles()).toEqual(["Starting Safari"]));
  });

  it("asks before it ends a process", async () => {
    render(
      <>
        <SystemMonitor />
        <ConfirmHost />
      </>
    );
    const [end] = await screen.findAllByRole("button", { name: /^End / });
    const name = end.getAttribute("aria-label")!.replace("End ", "");
    fireEvent.click(end);
    fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "End it" }));
    await waitFor(() => expect(titles()).toEqual([`“${name}” was asked to end`]));
  });
});
