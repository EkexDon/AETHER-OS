import { create } from "zustand";
import { useAetherStore } from "../lib/store";

/**
 * State of the application shell's overlays (settings, command palette,
 * web clipper, shortcuts overlay, new-note dialog). Quick Capture keeps its
 * flag in `useAetherStore` because the component reads it from there.
 */
interface ShellState {
  settingsOpen: boolean;
  /** Section to show when the settings modal opens. */
  settingsSection: string | null;
  launcherOpen: boolean;
  webClipperOpen: boolean;
  /** Page the web clipper starts with. */
  clipperUrl: string | null;
  shortcutsOpen: boolean;
  newNoteOpen: boolean;
  /** The create dialog that is open, if any. */
  creating: "event" | "task" | null;
  /** A page the browser should open in a new tab. */
  webRequest: string | null;
  /** Open a page in the app's own browser. */
  openWeb: (url: string) => void;
  takeWebRequest: () => string | null;
  openSettings: (section?: string | null) => void;
  closeSettings: () => void;
  setSettingsSection: (section: string) => void;
  setLauncherOpen: (open: boolean) => void;
  toggleLauncher: () => void;
  setWebClipperOpen: (open: boolean, url?: string | null) => void;
  setShortcutsOpen: (open: boolean) => void;
  toggleShortcuts: () => void;
  setNewNoteOpen: (open: boolean) => void;
  setCreating: (kind: "event" | "task" | null) => void;
}

export const useShellStore = create<ShellState>((set, get) => ({
  settingsOpen: false,
  settingsSection: null,
  launcherOpen: false,
  webClipperOpen: false,
  clipperUrl: null,
  shortcutsOpen: false,
  newNoteOpen: false,
  creating: null,
  webRequest: null,
  openWeb: (webRequest) => {
    set({ webRequest, launcherOpen: false });
    useAetherStore.getState().setView("browser");
  },
  takeWebRequest: () => {
    const { webRequest } = get();
    if (webRequest !== null) set({ webRequest: null });
    return webRequest;
  },
  openSettings: (section = null) => set({ settingsOpen: true, settingsSection: section, launcherOpen: false }),
  closeSettings: () => set({ settingsOpen: false }),
  setSettingsSection: (settingsSection) => set({ settingsSection }),
  setLauncherOpen: (launcherOpen) => set({ launcherOpen }),
  toggleLauncher: () => set((s) => ({ launcherOpen: !s.launcherOpen })),
  setWebClipperOpen: (webClipperOpen, clipperUrl = null) => set({ webClipperOpen, clipperUrl, launcherOpen: false }),
  setShortcutsOpen: (shortcutsOpen) => set({ shortcutsOpen, launcherOpen: false }),
  toggleShortcuts: () => set((s) => ({ shortcutsOpen: !s.shortcutsOpen, launcherOpen: false })),
  setNewNoteOpen: (newNoteOpen) => set({ newNoteOpen, launcherOpen: false }),
  setCreating: (creating) => set({ creating, launcherOpen: false }),
}));
