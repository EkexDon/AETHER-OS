import { useAetherStore } from "../store";
import { useThemeStore } from "../theme";
import { useAppearanceStore } from "../appearance";
import { useShellStore } from "../../shell/shellStore";
import { toast, type ToastApi } from "../../ui/Toast";
import type { ViewMode } from "../../views/modes";
import type { AreaId } from "../../views/areas";
import { openArea, stepTab } from "../../shell/navigate";

/**
 * Everything a command may need to do. Built fresh from the global stores
 * on every run, so commands never hold stale state.
 */
export interface CommandContext {
  /** The active view. */
  view: ViewMode;
  setView: (mode: ViewMode) => void;
  openSettings: (sectionId?: string) => void;
  toggleLauncher: () => void;
  closeLauncher: () => void;
  openQuickCapture: () => void;
  openWebClipper: () => void;
  openShortcuts: () => void;
  openNewNote: () => void;
  openCreate: (kind: "event" | "task") => void;
  openArea: (id: AreaId) => void;
  stepTab: (step: 1 | -1) => void;
  toggleTheme: () => void;
  setThemePreference: (preference: "system" | "light" | "dark") => void;
  toggleSidebar: () => void;
  toggleDensity: () => void;
  toggleAgentPanel: () => void;
  toast: ToastApi;
}

/** Build a context bound to the live stores. */
export function createCommandContext(): CommandContext {
  const aether = useAetherStore.getState();
  const shell = useShellStore.getState();
  return {
    view: aether.view,
    setView: (mode) => {
      useAetherStore.getState().setView(mode);
      useShellStore.getState().setLauncherOpen(false);
    },
    openSettings: (sectionId) => shell.openSettings(sectionId ?? null),
    toggleLauncher: () => useShellStore.getState().toggleLauncher(),
    closeLauncher: () => useShellStore.getState().setLauncherOpen(false),
    openQuickCapture: () => {
      useShellStore.getState().setLauncherOpen(false);
      useAetherStore.getState().setShowQuickCapture(true);
    },
    openWebClipper: () => useShellStore.getState().setWebClipperOpen(true),
    openShortcuts: () => useShellStore.getState().toggleShortcuts(),
    openNewNote: () => useShellStore.getState().setNewNoteOpen(true),
    openCreate: (kind) => useShellStore.getState().setCreating(kind),
    openArea,
    stepTab,
    toggleTheme: () => useThemeStore.getState().toggle(),
    setThemePreference: (preference) => useThemeStore.getState().setPreference(preference),
    toggleSidebar: () => useAppearanceStore.getState().toggleSidebar(),
    toggleDensity: () => {
      const a = useAppearanceStore.getState();
      a.setDensity(a.density === "compact" ? "comfortable" : "compact");
    },
    toggleAgentPanel: () => {
      const s = useAetherStore.getState();
      s.setChatOpen(!s.chatOpen);
    },
    toast,
  };
}
