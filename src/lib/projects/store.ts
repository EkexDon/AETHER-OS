/** Projects: which one is open, its exchange with the server, and getting new ones. */
import { create } from "zustand";
import type { ProjectTemplate } from "../../types";
import { toast } from "../../ui/Toast";
import { useIdeStore } from "../ideStore";
import {
  createProject,
  getProjectDirs,
  gitCancel,
  gitClone,
  gitFetch,
  gitPull,
  gitPush,
  gitStatus,
  onGitProgress,
  scanProjects,
} from "../ipc";
import { useAetherStore } from "../store";

export type SyncKind = "fetch" | "pull" | "rebase" | "push";

/** A running exchange with the server. */
export interface SyncJob {
  label: string;
  percent: number | null;
}

/** Job id of the clone dialog (one clone at a time). */
export const CLONE_JOB = "clone";

const LABELS: Record<SyncKind, string> = { fetch: "Checking", pull: "Pulling", rebase: "Pulling", push: "Pushing" };

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
const commits = (n: number) => `${n} commit${n === 1 ? "" : "s"}`;

interface ProjectsState {
  /** The project whose page is open; `null` shows the list. */
  page: string | null;
  dialog: "clone" | "new" | null;
  /** Running jobs by project path (or {@link CLONE_JOB}). */
  jobs: Record<string, SyncJob>;
  /** Bumped when a project changed on disk or on the server. */
  version: number;
  /** Ask the terminal for a new tab in this folder. */
  terminalRequest: { cwd: string; id: number } | null;

  setPage: (page: string | null) => void;
  setDialog: (dialog: ProjectsState["dialog"]) => void;
  /** Open a project's page and make it the current project everywhere. */
  openPage: (path: string) => void;
  openEditor: (path: string, panel?: "files" | "git") => void;
  openTerminal: (path: string) => void;
  /** Read all project folders again. */
  rescan: () => Promise<void>;
  sync: (path: string, kind: SyncKind) => Promise<boolean>;
  cancel: (id: string) => void;
  clone: (url: string, parent: string) => Promise<boolean>;
  create: (parent: string, name: string, template: ProjectTemplate) => Promise<boolean>;
}

let listening = false;

export const useProjectsStore = create<ProjectsState>((set, get) => {
  const track = async <T,>(id: string, label: string, work: () => Promise<T>): Promise<T> => {
    if (!listening) {
      listening = true;
      await onGitProgress(({ id: job, text, percent }) =>
        set((s) => (s.jobs[job] ? { jobs: { ...s.jobs, [job]: { label: text, percent } } } : s))
      ).catch(() => (listening = false));
    }
    set((s) => ({ jobs: { ...s.jobs, [id]: { label, percent: null } } }));
    try {
      return await work();
    } finally {
      set((s) => {
        const jobs = { ...s.jobs };
        delete jobs[id];
        return { jobs, version: s.version + 1 };
      });
    }
  };
  /** A new project appears in the list and opens. */
  const welcome = async (path: string) => {
    set({ dialog: null });
    await get().rescan().catch(() => undefined);
    get().openPage(path);
  };

  return {
    page: null,
    dialog: null,
    jobs: {},
    version: 0,
    terminalRequest: null,

    setPage: (page) => set({ page }),
    setDialog: (dialog) => set({ dialog }),
    openPage: (path) => {
      useIdeStore.getState().setRoot(path);
      set({ page: path });
      useAetherStore.getState().setView("projects");
    },
    openEditor: (path, panel = "files") => {
      const ide = useIdeStore.getState();
      ide.setRoot(path);
      ide.setPanel(panel);
      useAetherStore.getState().setView("ide");
    },
    openTerminal: (path) => {
      set((s) => ({ terminalRequest: { cwd: path, id: (s.terminalRequest?.id ?? 0) + 1 } }));
      useAetherStore.getState().setView("terminal");
    },

    rescan: async () => {
      const dirs = await getProjectDirs();
      useAetherStore.getState().setProjects(dirs.length > 0 ? await scanProjects(dirs) : []);
      set((s) => ({ version: s.version + 1 }));
    },

    sync: async (path, kind) => {
      if (get().jobs[path]) return false;
      const name = path.split(/[\\/]/).pop() ?? path;
      try {
        const before = await gitStatus(path);
        await track(path, LABELS[kind], () =>
          kind === "push" ? gitPush(path) : kind === "fetch" ? gitFetch(path) : gitPull(path, kind === "rebase")
        );
        const after = await gitStatus(path);
        if (kind === "push") toast.success(`Pushed ${before.ahead > 0 ? commits(before.ahead) : after.branch}`, { description: name });
        else if (kind !== "fetch") toast.success(before.behind > 0 ? `Pulled ${commits(before.behind)}` : "Up to date", { description: name });
        else toast.info(after.behind > 0 ? `${commits(after.behind)} waiting on the server` : "Nothing new on the server", { description: name });
        void get().rescan().catch(() => undefined);
        return true;
      } catch (e) {
        const reason = message(e);
        if (reason === "Stopped.") return false;
        toast.error(kind === "push" ? "Could not push" : kind === "fetch" ? "Could not check the server" : "Could not pull", {
          description: reason,
          action:
            kind === "pull" && reason.includes("with rebase")
              ? { label: "Pull with rebase", onClick: () => void get().sync(path, "rebase") }
              : kind === "push" && reason.includes("Pull first")
                ? { label: "Pull", onClick: () => void get().sync(path, "pull") }
                : undefined,
        });
        return false;
      }
    },
    cancel: (id) => void gitCancel(id).catch(() => undefined),

    clone: async (url, parent) => {
      const path = await track(CLONE_JOB, "Connecting", () => gitClone(url, parent, CLONE_JOB));
      await welcome(path);
      toast.success("Cloned", { description: path });
      return true;
    },
    create: async (parent, name, template) => {
      await welcome(await createProject(parent, name, template));
      return true;
    },
  };
});
