/**
 * Data behind Today: today's agenda (kept in the global
 * `calendarEvents`, shared with the Calendar view), the tasks of all boards,
 * recent AI conversations, focus statistics, the last "Index vault for AI" run
 * (persisted as `aether-home-last-index`) and the pins drawer flag.
 *
 * Every source loads independently: one failing backend call marks only its
 * own block as errored, the rest of Home still renders.
 */
import { create } from "zustand";
import type {
  Conversation,
  FocusStats,
  IndexingResult,
  TaskItem,
  TaskItemPatch,
  TaskProject,
  VaultPrefs,
} from "../types";
import {
  focusStats,
  getProjectDirs,
  getRecentConversations,
  getVaultNotes,
  getVaultPrefs,
  getVaultStats,
  indexVault,
  listCalendarEvents,
  listTaskProjects,
  listTasks,
  scanProjects,
  updateTask,
} from "./ipc";
import { useAetherStore } from "./store";
import { toast } from "../ui/Toast";

/** localStorage key of the last successful indexing run. */
export const LAST_INDEX_KEY = "aether-home-last-index";
/** Days of focus history Home shows. */
export const HOME_FOCUS_DAYS = 7;
/** Independently loaded Home data sources. */
export type HomeSource = "events" | "tasks" | "conversations" | "focus" | "projects";

/** The last indexing run shown in the Vault block. */
export interface LastIndexRun {
  /** ms since the epoch. */
  at: number;
  result: IndexingResult;
}

function loadLastIndex(): LastIndexRun | null {
  try {
    const raw = window.localStorage.getItem(LAST_INDEX_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<LastIndexRun>;
    const r = parsed.result;
    if (
      typeof parsed.at === "number" &&
      Number.isFinite(parsed.at) &&
      r &&
      typeof r.total === "number" &&
      typeof r.indexed === "number" &&
      typeof r.skipped === "number"
    ) {
      return { at: parsed.at, result: { total: r.total, indexed: r.indexed, skipped: r.skipped } };
    }
  } catch {
    // unreadable entry — treat as never indexed
  }
  return null;
}

function saveLastIndex(run: LastIndexRun): void {
  try {
    window.localStorage.setItem(LAST_INDEX_KEY, JSON.stringify(run));
  } catch {
    // storage unavailable — the time still shows for this session
  }
}

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

interface HomeState {
  boardTasks: TaskItem[];
  taskProjects: TaskProject[];
  /** Folder and name of daily notes; `null` until loaded. */
  vaultPrefs: VaultPrefs | null;
  conversations: Conversation[];
  focusStats: FocusStats | null;
  /** Per-source error message of the last load. */
  errors: Partial<Record<HomeSource, string>>;
  /** Sources currently loading. */
  loading: Partial<Record<HomeSource, boolean>>;
  /** Whether `refresh()` completed at least once. */
  loaded: boolean;
  lastIndex: LastIndexRun | null;
  pinsDrawerOpen: boolean;

  /** Reload every block (optional sources fail silently). */
  refresh: () => Promise<void>;
  refreshEvents: () => Promise<void>;
  refreshTasks: () => Promise<void>;
  refreshConversations: () => Promise<void>;
  refreshFocus: () => Promise<void>;
  /** Scan the configured project folders when the projects list is empty. */
  ensureProjects: () => Promise<void>;
  /** Re-read vault notes and stats into the global store. */
  refreshVault: () => Promise<void>;
  /** "Index vault for AI" with toast feedback; records the run. */
  runIndex: () => Promise<void>;
  /** Change a board task (optimistic, rolled back on error; rejects with the reason). */
  updateBoardTask: (id: string, patch: TaskItemPatch) => Promise<TaskItem>;
  setPinsDrawerOpen: (open: boolean) => void;
  togglePinsDrawer: () => void;
}

export const useHomeStore = create<HomeState>((set, get) => {
  const track = async (source: HomeSource, load: () => Promise<void>) => {
    set((s) => ({ loading: { ...s.loading, [source]: true } }));
    try {
      await load();
      set((s) => ({ errors: { ...s.errors, [source]: undefined } }));
    } catch (e) {
      set((s) => ({ errors: { ...s.errors, [source]: message(e) } }));
    } finally {
      set((s) => ({ loading: { ...s.loading, [source]: false } }));
    }
  };

  return {
    boardTasks: [],
    taskProjects: [],
    vaultPrefs: null,
    conversations: [],
    focusStats: null,
    errors: {},
    loading: {},
    loaded: false,
    lastIndex: loadLastIndex(),
    pinsDrawerOpen: false,

    refresh: async () => {
      const s = get();
      await Promise.all([
        s.refreshEvents(),
        s.refreshTasks(),
        s.refreshConversations(),
        s.refreshFocus(),
        s.ensureProjects(),
        // Missing preferences mean the defaults.
        getVaultPrefs().then((vaultPrefs) => set({ vaultPrefs })).catch(() => undefined),
      ]);
      set({ loaded: true });
    },

    refreshEvents: () =>
      track("events", async () => {
        // Shared with the Calendar view and the event editor.
        useAetherStore.getState().setCalendarEvents(await listCalendarEvents());
      }),

    refreshTasks: () =>
      track("tasks", async () => {
        const [projects, tasks] = await Promise.all([listTaskProjects(), listTasks(null)]);
        set({ taskProjects: projects, boardTasks: tasks });
        // The task editor modal reads projects from the global store.
        useAetherStore.getState().setTaskProjects(projects);
      }),

    refreshConversations: () =>
      track("conversations", async () => {
        const conversations = await getRecentConversations(12);
        set({ conversations });
      }),

    refreshFocus: () =>
      track("focus", async () => {
        const stats = await focusStats(HOME_FOCUS_DAYS);
        set({ focusStats: stats });
      }),

    ensureProjects: () =>
      track("projects", async () => {
        const aether = useAetherStore.getState();
        if (aether.projects.length > 0) return;
        const dirs = await getProjectDirs();
        if (dirs.length === 0) return;
        const found = await scanProjects(dirs);
        // Another view may have scanned meanwhile; keep the non-empty list.
        if (useAetherStore.getState().projects.length === 0) useAetherStore.getState().setProjects(found);
      }),

    refreshVault: async () => {
      const [notes, stats] = await Promise.all([getVaultNotes(), getVaultStats()]);
      const aether = useAetherStore.getState();
      aether.setVaultNotes(notes);
      aether.setVaultStats(stats);
    },

    runIndex: async () => {
      const aether = useAetherStore.getState();
      if (aether.indexing) return;
      aether.setIndexing(true);
      try {
        const result = await indexVault();
        const run = { at: Date.now(), result };
        saveLastIndex(run);
        set({ lastIndex: run });
        toast.success("Vault indexed", {
          description: `${result.indexed} of ${result.total} notes embedded${result.skipped ? `, ${result.skipped} unchanged` : ""}.`,
        });
      } catch (e) {
        toast.error("Indexing failed", { description: message(e) });
      } finally {
        useAetherStore.getState().setIndexing(false);
      }
    },

    updateBoardTask: async (id, patch) => {
      const task = get().boardTasks.find((t) => t.id === id);
      if (!task) throw new Error("This task no longer exists.");
      const replace = (next: TaskItem) => set((s) => ({ boardTasks: s.boardTasks.map((t) => (t.id === id ? next : t)) }));
      replace({ ...task, ...patch });
      try {
        const updated = await updateTask(id, patch);
        replace(updated);
        // The board view keeps the tasks of one project.
        const aether = useAetherStore.getState();
        if (aether.tasks.some((t) => t.id === id)) aether.upsertTaskItem(updated);
        return updated;
      } catch (e) {
        replace(task);
        throw e;
      }
    },

    setPinsDrawerOpen: (pinsDrawerOpen) => set({ pinsDrawerOpen }),
    togglePinsDrawer: () => set((s) => ({ pinsDrawerOpen: !s.pinsDrawerOpen })),
  };
});
