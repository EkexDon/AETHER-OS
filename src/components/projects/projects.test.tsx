import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { resetMockState, setMockLatency } from "../../lib/mock/backend";
import { changeMockSync } from "../../lib/mock/git";
import { useHomeStore } from "../../lib/homeStore";
import { useIdeStore } from "../../lib/ideStore";
import { useProjectsStore } from "../../lib/projects/store";
import { useAetherStore } from "../../lib/store";
import { useShellStore } from "../../shell/shellStore";
import { useToastStore } from "../../ui/Toast";
import { IdeSearch } from "../IdeSearch";
import { ProjectDialogs } from "./NewProjectDialogs";
import { ProjectSwitcher } from "./ProjectSwitcher";
import { ProjectsView } from "./ProjectsView";

const DEV = "/Users/demo/Developer";
const APP = `${DEV}/aether-demo-app`;

beforeEach(() => {
  vi.stubEnv("VITE_AETHER_MOCK", "1");
  setMockLatency(0);
  resetMockState();
  window.localStorage.clear();
  useProjectsStore.setState({ page: null, dialog: null, jobs: {}, version: 0, terminalRequest: null });
  useAetherStore.setState({ view: "projects", projects: [], vaultPath: "/Users/demo/Documents/Second-Brain" });
  useIdeStore.setState({ rootPath: null, tabs: [], activePath: null, panel: "files", reveal: null });
  useHomeStore.setState({ boardTasks: [], taskProjects: [] });
  useToastStore.getState().clear();
});

afterEach(() => {
  vi.unstubAllEnvs();
});

const toastTitles = () => useToastStore.getState().toasts.map((t) => t.title);

describe("ProjectsView", () => {
  it("lists the projects and opens one as the current project", async () => {
    render(<ProjectsView />);
    fireEvent.click(await screen.findByRole("button", { name: /aether-demo-app/ }));
    expect(await screen.findByRole("heading", { level: 1, name: "aether-demo-app" })).toBeInTheDocument();
    expect(useIdeStore.getState().rootPath).toBe(APP);
    expect(await screen.findByText(/A tiny focus timer/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "All projects" }));
    expect(await screen.findByRole("button", { name: /ferris-notes/ })).toBeInTheDocument();
  });

  it("leads from a project into editor, changes and terminal", async () => {
    useProjectsStore.getState().openPage(APP);
    render(<ProjectsView />);
    fireEvent.click(await screen.findByRole("button", { name: "Review and commit" }));
    expect(useAetherStore.getState().view).toBe("ide");
    expect(useIdeStore.getState().panel).toBe("git");
    fireEvent.click(screen.getByRole("button", { name: "Terminal" }));
    expect(useProjectsStore.getState().terminalRequest?.cwd).toBe(APP);
    expect(useAetherStore.getState().view).toBe("terminal");
  });

  it("keeps the project's tasks on a board of its own name", async () => {
    useProjectsStore.getState().openPage(APP);
    render(<ProjectsView />);
    const todo = await screen.findByRole("region", { name: "To do" });
    const input = within(todo).getByRole("textbox", { name: "Add a task to this project" });
    fireEvent.change(input, { target: { value: "Fix the drift !high" } });
    fireEvent.submit(input.closest("form")!);
    expect(await within(todo).findByText("Fix the drift")).toBeInTheDocument();
    expect(useHomeStore.getState().taskProjects.some((b) => b.name === "aether-demo-app")).toBe(true);
    fireEvent.click(within(todo).getByRole("checkbox", { name: "Fix the drift" }));
    await waitFor(() => expect(within(todo).queryByText("Fix the drift")).toBeNull());
  });

  it("shows what waits on GitHub and opens it in the app's browser", async () => {
    useProjectsStore.getState().openPage(APP);
    render(<ProjectsView />);
    const github = await screen.findByRole("region", { name: "On GitHub" });
    expect(await within(github).findByText("Needs review")).toBeInTheDocument();
    fireEvent.click(within(github).getByRole("button", { name: /Timer drifts/ }));
    expect(useAetherStore.getState().view).toBe("browser");
    expect(useShellStore.getState().takeWebRequest()).toMatch(/issues\/31$/);
    expect(useShellStore.getState().takeWebRequest()).toBeNull();
  });
});

describe("exchange with the server", () => {
  it("pushes, and pulls first when the server is ahead", async () => {
    changeMockSync(APP, { ahead: 2, behind: 0 });
    useProjectsStore.getState().openPage(APP);
    render(<ProjectsView />);
    fireEvent.click(await screen.findByRole("button", { name: "Push 2" }));
    expect(await screen.findByRole("button", { name: "Stop" })).toBeInTheDocument();
    await waitFor(() => expect(toastTitles()).toContain("Pushed 2 commits"), { timeout: 3000 });
    expect(await screen.findByRole("button", { name: "Push" })).toBeInTheDocument();

    changeMockSync(APP, { ahead: 1, behind: 3 });
    await act(async () => void (await useProjectsStore.getState().sync(APP, "push")));
    expect(toastTitles()).toContain("Could not push");
    await act(async () => void (await useProjectsStore.getState().sync(APP, "pull")));
    const rebase = useToastStore.getState().toasts.find((t) => t.title === "Could not pull")?.action;
    expect(rebase?.label).toBe("Pull with rebase");
    act(() => rebase?.onClick());
    await waitFor(() => expect(toastTitles()).toContain("Pulled 3 commits"), { timeout: 3000 });
  });

  it("can be stopped without a complaint", async () => {
    const running = useProjectsStore.getState().sync(APP, "pull");
    await waitFor(() => expect(useProjectsStore.getState().jobs[APP]).toBeDefined());
    await expect(useProjectsStore.getState().sync(APP, "push")).resolves.toBe(false);
    useProjectsStore.getState().cancel(APP);
    await expect(running).resolves.toBe(false);
    expect(useProjectsStore.getState().jobs[APP]).toBeUndefined();
    expect(toastTitles()).toEqual([]);
  });
});

describe("new projects", () => {
  it("clones with progress and opens the result", async () => {
    render(<ProjectDialogs />);
    act(() => useProjectsStore.getState().setDialog("clone"));
    const address = screen.getByRole("textbox", { name: "Address" });
    fireEvent.change(address, { target: { value: "not a repo" } });
    await screen.findByRole("combobox", { name: "Folder" });
    fireEvent.click(screen.getByRole("button", { name: "Clone" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("no repository address");
    fireEvent.change(address, { target: { value: "tauri-apps/tauri" } });
    fireEvent.click(screen.getByRole("button", { name: "Clone" }));
    expect(await screen.findByRole("progressbar")).toBeInTheDocument();
    await waitFor(() => expect(useProjectsStore.getState().page).toBe(`${DEV}/tauri`), { timeout: 4000 });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(useAetherStore.getState().projects.some((p) => p.name === "tauri")).toBe(true);
  });

  it("starts one from a template", async () => {
    render(<ProjectDialogs />);
    act(() => useProjectsStore.getState().setDialog("new"));
    await screen.findByRole("combobox", { name: "Folder" });
    expect(screen.getByRole("button", { name: "Create" })).toBeDisabled();
    fireEvent.change(screen.getByRole("textbox", { name: "Name" }), { target: { value: "homework" } });
    fireEvent.click(screen.getByRole("radio", { name: /Python/ }));
    fireEvent.click(screen.getByRole("button", { name: "Create" }));
    await waitFor(() => expect(useProjectsStore.getState().page).toBe(`${DEV}/homework`));
  });
});

describe("one project everywhere", () => {
  it("keeps the open files of each project", () => {
    const ide = useIdeStore.getState();
    ide.setRoot("/a");
    ide.openFile("/a/x.ts", "x");
    ide.updateContent("/a/x.ts", "unsaved");
    ide.setRoot("/b");
    expect(useIdeStore.getState().tabs).toEqual([]);
    ide.openFile("/b/y.ts", "y");
    ide.setRoot("/a");
    expect(useIdeStore.getState()).toMatchObject({ activePath: "/a/x.ts", tabs: [{ content: "unsaved" }] });
    ide.setRoot("/b");
    expect(useIdeStore.getState().activePath).toBe("/b/y.ts");
  });

  it("switches from the toolbar without leaving the view", async () => {
    await useProjectsStore.getState().rescan();
    useIdeStore.getState().setRoot(APP);
    useAetherStore.setState({ view: "terminal" });
    render(<ProjectSwitcher />);
    fireEvent.click(screen.getByRole("button", { name: "Project: aether-demo-app" }));
    fireEvent.click(screen.getByRole("menuitemradio", { name: "ferris-notes" }));
    expect(useIdeStore.getState().rootPath).toBe(`${DEV}/ferris-notes`);
    expect(useAetherStore.getState().view).toBe("terminal");
  });
});

describe("IdeSearch", () => {
  it("finds lines and jumps to them", async () => {
    const onOpen = vi.fn();
    render(<IdeSearch rootPath={APP} onOpen={onOpen} />);
    const input = screen.getByRole("textbox", { name: "Find in project" });
    fireEvent.change(input, { target: { value: "timer" } });
    const hit = await screen.findByRole("button", { name: /Focus timer/ });
    expect(hit.querySelector("mark")?.textContent).toBe("timer");
    fireEvent.click(hit);
    expect(onOpen).toHaveBeenCalledWith(`${APP}/src/App.tsx`, 9, expect.any(Number));
    fireEvent.click(screen.getByRole("button", { name: "Match case" }));
    fireEvent.change(input, { target: { value: "TIMER" } });
    expect(await screen.findByText("Nothing found")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Regular expression" }));
    fireEvent.change(input, { target: { value: "ti(" } });
    expect(await screen.findByRole("alert")).toHaveTextContent("regular expression");
  });
});
