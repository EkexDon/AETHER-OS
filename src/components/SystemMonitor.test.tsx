import { describe, expect, it, vi, beforeEach } from "vitest";

const desktop = vi.hoisted(() => ({ on: false }));
vi.mock("../lib/ipc", () => ({
  isDesktopRuntime: () => desktop.on,
  getSystemMetrics: vi.fn(),
  quitProcess: vi.fn(),
}));

import { fireEvent, render, screen } from "@testing-library/react";
import { getSystemMetrics } from "../lib/ipc";
import { SystemMonitor } from "./SystemMonitor";

describe("SystemMonitor", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("shows error message when not in desktop runtime", async () => {
    render(<SystemMonitor />);
    await vi.waitFor(() => {
      expect(screen.getByText(/desktop runtime/i)).toBeTruthy();
    });
  });

  it("renders the monitor title in error state", async () => {
    render(<SystemMonitor />);
    await vi.waitFor(() => {
      expect(screen.getByRole("heading", { name: /Activity/i })).toBeTruthy();
    });
  });

  it("finds a process and sorts by memory", async () => {
    desktop.on = true;
    vi.mocked(getSystemMetrics).mockResolvedValue({
      timestamp: 1,
      cpus: [],
      overall_cpu: 1,
      memory: { total: 100, used: 50, available: 50 },
      disks: [],
      network: [],
      battery: null,
      uptime: 60,
      processes: [
        { pid: 11, name: "compiler", cpu_usage: 90, memory: 1 },
        { pid: 12, name: "hog", cpu_usage: 1, memory: 9000 },
      ],
    });
    render(<SystemMonitor />);
    await screen.findByText("compiler");
    const names = () => screen.getAllByRole("button", { name: /^End / }).map((b) => b.getAttribute("aria-label"));
    expect(names()).toEqual(["End compiler", "End hog"]);
    fireEvent.click(screen.getByRole("button", { name: "Memory" }));
    expect(names()).toEqual(["End hog", "End compiler"]);
    fireEvent.change(screen.getByPlaceholderText("Find a process"), { target: { value: "comp" } });
    expect(names()).toEqual(["End compiler"]);
    desktop.on = false;
  });
});
