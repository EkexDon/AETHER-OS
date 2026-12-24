import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetMockState, setMockLatency } from "../../lib/mock/backend";
import { usePlannerStore } from "../../lib/plannerStore";
import { useAetherStore } from "../../lib/store";
import { addDaysIso, formatLongDate, todayIso } from "../../lib/vaulttasks/dates";
import { PlannerView } from "./PlannerView";

/** A minimal DataTransfer that survives from dragstart to drop. */
function transfer() {
  const data = new Map<string, string>();
  return {
    get types() {
      return [...data.keys()];
    },
    setData: (type: string, value: string) => void data.set(type, value),
    getData: (type: string) => data.get(type) ?? "",
    effectAllowed: "",
    dropEffect: "",
  };
}

const row = (title: string) => screen.getByRole("button", { name: new RegExp(`^${title}`) }).closest("li")!;

beforeEach(() => {
  vi.stubEnv("VITE_AETHER_MOCK", "1");
  setMockLatency(0);
  resetMockState();
  localStorage.clear();
  useAetherStore.setState({ vaultPath: "/vault", calendarEvents: [], view: "planner" });
  usePlannerStore.setState({ day: null, busy: {}, briefing: null, target: null });
});
afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
});

const add = async (line: string, title: string) => {
  fireEvent.change(await screen.findByRole("textbox", { name: "Add a task" }), { target: { value: line } });
  fireEvent.submit(screen.getByRole("textbox", { name: "Add a task" }));
  await screen.findByRole("button", { name: new RegExp(`^${title}`) });
};

// The whole planner is drawn each time, which takes seconds on a busy computer.
vi.setConfig({ testTimeout: 20_000 });

describe("PlannerView", () => {
  it("shows what the quick-add line means and files the task under its day", async () => {
    render(<PlannerView />);
    fireEvent.change(await screen.findByRole("textbox", { name: "Add a task" }), { target: { value: "Zahnarzt morgen !hoch" } });
    expect(screen.getByText(/High priority/)).toHaveTextContent(new RegExp(`${Number(addDaysIso(todayIso(), 1).slice(8))} · High priority`));
    await add("Zahnarzt morgen !hoch", "Zahnarzt");
    expect(within(screen.getByRole("region", { name: "Tomorrow" })).getByText("Zahnarzt")).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Add a task" })).toHaveValue("");
  });

  it("drops a task on another day to move it", async () => {
    render(<PlannerView />);
    await add("Paket abholen heute", "Paket abholen");
    const target = addDaysIso(todayIso(), 1);
    const dataTransfer = transfer();
    fireEvent.dragStart(row("Paket abholen"), { dataTransfer });
    const day = screen.getByRole("button", { name: new RegExp(`^${formatLongDate(target)}`) });
    fireEvent.dragOver(day, { dataTransfer });
    fireEvent.drop(day, { dataTransfer });
    await waitFor(() =>
      expect(within(screen.getByRole("region", { name: "Tomorrow" })).getByText("Paket abholen")).toBeInTheDocument()
    );
  });

  it("moves a task from the date menu", async () => {
    render(<PlannerView />);
    await add("Paket abholen heute", "Paket abholen");
    fireEvent.click(screen.getByRole("button", { name: "Change the date of Paket abholen" }));
    fireEvent.click(await screen.findByRole("button", { name: "Remove the date" }));
    await waitFor(() =>
      expect(within(screen.getByRole("region", { name: "No date" })).getByText("Paket abholen")).toBeInTheDocument()
    );
  });

  it("opens the event editor at the clicked hour of the chosen day", async () => {
    render(<PlannerView />);
    const target = addDaysIso(todayIso(), 2);
    fireEvent.click(await screen.findByRole("button", { name: new RegExp(`^${formatLongDate(target)}`) }));
    fireEvent.click(screen.getByRole("button", { name: "New event at 23:00" }));
    const values = [...(await screen.findByRole("dialog")).querySelectorAll("input")].map((i) => i.value);
    expect(values).toEqual(expect.arrayContaining([target, "23:00", addDaysIso(target, 1), "00:00"]));
  });
});
