import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { mockInvoke, resetMockState, setMockLatency } from "../../lib/mock/backend";
import type { CalendarEvent, Project, TaskItem, TaskProject, VaultNote } from "../../types";
import { FocusView } from "./FocusView";
import { TodayView } from "./TodayView";
import { useFocusStore } from "../../lib/focusStore";
import { DEFAULT_POMODORO_SETTINGS, initialTimer } from "../../lib/home/pomodoro";
import { useHomeStore } from "../../lib/homeStore";
import { useIdeStore } from "../../lib/ideStore";
import { defaultPinGroups, usePinsStore } from "../../lib/pinsStore";
import { useAetherStore } from "../../lib/store";
import { addDaysIso, todayIso } from "../../lib/vaulttasks/dates";
import { useVaultTasksStore } from "../../lib/vaultTasksStore";
import { useShellStore } from "../../shell/shellStore";
import { useToastStore } from "../../ui/Toast";

const HOUR = 10;
const at = (hour: number, day = 0) => {
  const d = new Date();
  d.setDate(d.getDate() + day);
  d.setHours(hour, 0, 0, 0);
  return d;
};
let today = "";
let project: TaskProject;

const boardTask = (title: string, due: string | null) =>
  mockInvoke("cmd_create_task", { projectId: project.id, title, description: "", status: "todo", priority: "none", dueDate: due, labels: [] }) as Promise<TaskItem>;

const event = (title: string, from: Date, hours = 1) =>
  mockInvoke("cmd_create_calendar_event", {
    title,
    description: "",
    allDay: false,
    start: from.toISOString(),
    end: new Date(from.getTime() + hours * 3_600_000).toISOString(),
    due: null,
    color: "#3fb0a3",
    tags: [],
    attendees: [],
    location: null,
  }) as Promise<CalendarEvent>;

const codeProject: Project = {
  name: "aether",
  path: "/dev/aether",
  git_branch: "main",
  git_status: "2 modified, 1 untracked",
  last_commit_msg: "wip",
  last_commit_date: Math.floor(Date.now() / 1000) - 60,
  language: "Rust",
};

beforeEach(async () => {
  vi.stubEnv("VITE_AETHER_MOCK", "1");
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(at(HOUR));
  window.localStorage.clear();
  setMockLatency(0);
  resetMockState();
  today = todayIso();
  // Only what the test itself creates.
  for (const t of (await mockInvoke("cmd_list_tasks", { projectId: null })) as TaskItem[]) await mockInvoke("cmd_delete_task", { id: t.id });
  for (const e of (await mockInvoke("cmd_list_calendar_events", {})) as CalendarEvent[]) await mockInvoke("cmd_delete_calendar_event", { id: e.id });
  project = (await mockInvoke("cmd_create_task_project", { name: "Thesis", description: "", color: "#e27a4e" })) as TaskProject;
  const notes = (await mockInvoke("cmd_get_vault_notes", {})) as VaultNote[];
  useAetherStore.setState({ view: "dashboard", vaultPath: null, vaultNotes: notes, projects: [codeProject], calendarEvents: [], selectedNotePath: null, chatOpen: false });
  useHomeStore.setState({ boardTasks: [], taskProjects: [], conversations: [], focusStats: null, errors: {}, loading: {}, loaded: false, pinsDrawerOpen: false });
  useVaultTasksStore.setState({ tasks: [], loaded: false, error: null });
  usePinsStore.setState({ groups: defaultPinGroups().map((g) => ({ ...g, items: [] })) });
  useFocusStore.setState({ settings: { ...DEFAULT_POMODORO_SETTINGS }, timer: initialTimer(), focusMode: false, statsVersion: 0 });
  useShellStore.setState({ newNoteOpen: false, launcherOpen: false, settingsOpen: false, creating: null });
  useToastStore.getState().clear();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

const show = async () => {
  render(<TodayView />);
  await waitFor(() => expect(useHomeStore.getState().loaded).toBe(true));
};

describe("TodayView", () => {
  it("sums up the day and puts its events on the arc", async () => {
    await boardTask("Write chapter", today);
    await event("Review", at(14));
    await show();
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Good morning");
    expect(await screen.findByText("1 event and 1 task for today. Next: Review at 14:00.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "14:00 Review" }));
    expect(await screen.findByDisplayValue("Review")).toBeInTheDocument();
  });

  it("lists what is due, celebrates a tick and can take it back", async () => {
    await boardTask("Write chapter", today);
    await boardTask("Late one", addDaysIso(today, -3));
    await boardTask("Another day", addDaysIso(today, 4));
    await show();
    const todo = screen.getByRole("region", { name: "To do" });
    expect(within(todo).getByText("3d overdue")).toBeInTheDocument();
    expect(within(todo).queryByText("Another day")).toBeNull();
    for (const title of ["Late one", "Write chapter"]) {
      fireEvent.click(within(todo).getByRole("checkbox", { name: `Complete ${title}` }));
      await waitFor(() => expect(within(todo).queryByText(title)).toBeNull(), { timeout: 2000 });
    }
    expect(within(todo).getByText("All done for today. Well done!")).toBeInTheDocument();
    const undo = useToastStore.getState().toasts.find((t) => t.description === "Write chapter")?.action;
    act(() => undo?.onClick());
    expect(await within(todo).findByText("Write chapter")).toBeInTheDocument();
  });

  it("leads back into the last project, note and conversation", async () => {
    await show();
    const go = screen.getByRole("region", { name: "Continue" });
    expect(within(go).getByRole("button", { name: /aether.*main · 3 changed/ })).toBeInTheDocument();
    fireEvent.click(within(go).getByRole("button", { name: /^Project/ }));
    expect(useAetherStore.getState().view).toBe("ide");
    expect(useIdeStore.getState().rootPath).toBe("/dev/aether");
    const newest = [...useAetherStore.getState().vaultNotes].sort((a, b) => b.mtime - a.mtime)[0];
    fireEvent.click(within(go).getByRole("button", { name: /^Note/ }));
    expect(useAetherStore.getState().selectedNotePath).toBe(newest.path);
  });

  it("offers the first steps until they are done or hidden", async () => {
    useAetherStore.setState({ vaultNotes: [], projects: [] });
    await show();
    const steps = screen.getByRole("region", { name: "First steps" });
    fireEvent.click(within(steps).getByRole("button", { name: /Plan something/ }));
    await waitFor(() => expect(useShellStore.getState().creating).toBe("task"));
    fireEvent.click(within(steps).getByRole("button", { name: "Hide the first steps" }));
    expect(screen.queryByRole("region", { name: "First steps" })).toBeNull();
  });

  it("helps to end the day in the evening only", async () => {
    await boardTask("Write chapter", today);
    await show();
    expect(screen.queryByRole("region", { name: "Wrap up your day" })).toBeNull();
    vi.setSystemTime(at(19));
    act(() => window.dispatchEvent(new Event("focus")));
    render(<TodayView />);
    const wrap = await screen.findByRole("region", { name: "Wrap up your day" });
    expect(within(wrap).getByText(/aether: 3 changed, not committed/)).toBeInTheDocument();
    fireEvent.click(await within(wrap).findByRole("button", { name: "Move to tomorrow" }));
    await waitFor(() => expect(useHomeStore.getState().boardTasks[0].due_date).toBe(addDaysIso(today, 1)));
    expect(useToastStore.getState().toasts.some((t) => t.title === "Moved 1 task to tomorrow")).toBe(true);
  });

  it("shows a failing source without losing the rest", async () => {
    await boardTask("Write chapter", today);
    vi.spyOn(useHomeStore.getState(), "refreshEvents").mockImplementation(async () => useHomeStore.setState({ errors: { events: "calendar store unreadable" } }));
    await show();
    expect(screen.getByRole("alert")).toHaveTextContent("calendar store unreadable");
    expect(await screen.findByText("Write chapter")).toBeInTheDocument();
  });
});

describe("FocusView", () => {
  it("runs the timer and shows the week", async () => {
    render(<FocusView />);
    expect(screen.getByText("25:00")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Start focus" }));
    expect(useFocusStore.getState().timer).toMatchObject({ phase: "work", status: "running" });
    expect(screen.getByRole("button", { name: "Pause" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Stop" }));
    expect(useFocusStore.getState().timer.phase).toBe("idle");
    expect(await screen.findByRole("region", { name: "This week" })).toBeInTheDocument();
  });
});
