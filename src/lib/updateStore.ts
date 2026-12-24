/**
 * A new version on its way into the app: download, then restart. Lives in a
 * store because the download goes on while the settings are closed.
 */
import { create } from "zustand";
import type { QuitRequest } from "../types";
import { confirmAction } from "../ui/Confirm";
import { toast } from "../ui/Toast";
import { downloadUpdate, installUpdate, isMockRuntime, onUpdateProgress } from "./ipc";

export type UpdatePhase = "idle" | "downloading" | "ready" | "installing";

interface UpdateState {
  phase: UpdatePhase;
  /** Percent of the download, `null` while its size is unknown. */
  percent: number | null;
  /** The downloaded version. */
  version: string | null;
  error: string | null;
  /** Fetch the newest version; afterwards "Restart" is offered. */
  download: () => Promise<void>;
  /** Install the downloaded version and start it. */
  install: () => Promise<void>;
}

const text = (e: unknown) => (e instanceof Error ? e.message : String(e));
const count = (n: number, one: string, many: string) => (n === 1 ? `1 ${one}` : `${n} ${many}`);

/** What a restart would end, as a question. */
export function restartQuestion({ terminals, unsaved = 0 }: QuitRequest): { title: string; description: string } {
  if (unsaved > 0) {
    return {
      title: `${count(unsaved, "file is", "files are")} not saved — restart anyway?`,
      description: "What you changed in the code editor since the last save is lost.",
    };
  }
  return {
    title: `${count(terminals, "terminal session is", "terminal sessions are")} running — restart anyway?`,
    description: "Commands still running inside stop immediately.",
  };
}

export const useUpdateStore = create<UpdateState>((set, get) => ({
  phase: "idle",
  percent: null,
  version: null,
  error: null,

  download: async () => {
    if (get().phase !== "idle") return;
    set({ phase: "downloading", percent: null, error: null });
    const stop = await onUpdateProgress(({ received, total }) =>
      set({ percent: total > 0 ? Math.min(100, Math.floor((received / total) * 100)) : null })
    ).catch(() => () => undefined);
    try {
      const version = await downloadUpdate();
      set({ phase: "ready", version, percent: 100 });
      toast.success(`AETHER-OS ${version} is ready`, {
        description: "Restart when it suits you.",
        duration: 0,
        action: { label: "Restart now", onClick: () => void get().install() },
      });
    } catch (e) {
      set({ phase: "idle", percent: null, error: text(e) });
      toast.error("Could not download the update", { description: text(e) });
    } finally {
      stop();
    }
  },

  install: async () => {
    if (get().phase !== "ready") return;
    set({ phase: "installing", error: null });
    try {
      const open = await installUpdate(false);
      if (open) {
        const go = await confirmAction({ ...restartQuestion(open), action: "Restart", danger: true });
        if (!go) {
          set({ phase: "ready" });
          return;
        }
        await installUpdate(true);
      }
      if (isMockRuntime()) {
        set({ phase: "ready" });
        toast.info("The desktop app restarts here", { description: "The browser preview keeps running." });
      }
    } catch (e) {
      // The file may be gone or changed: start over with the download.
      set({ phase: "idle", version: null, percent: null, error: text(e) });
      toast.error("Could not install the update", { description: text(e) });
    }
  },
}));
