import type { LucideIcon } from "lucide-react";
import { CalendarDays, CodeXml, Folder, Gauge, Globe, NotebookPen, Sun } from "lucide-react";
import { create } from "zustand";
import type { ViewMode } from "./modes";

export type AreaId = "today" | "notes" | "plan" | "code" | "files" | "web" | "system";

/** One entry of the dock: a place to work, made of a few views shown as tabs. */
export interface Area {
  id: AreaId;
  label: string;
  icon: LucideIcon;
  /** Shown in the tooltip: what this place is for. */
  description: string;
  /** e.g. `"mod+1"`. */
  shortcut: string;
  /** The tabs, the area's home first. */
  tabs: ViewMode[];
  /** Views used now and then; they live in the "More" menu. */
  more?: ViewMode[];
}

/** The dock, top to bottom: the order of a working day. */
export const AREAS: Area[] = [
  {
    id: "today",
    label: "Today",
    icon: Sun,
    description: "Your day: what is next and where you left off",
    shortcut: "mod+1",
    tabs: ["dashboard", "planner", "focus"],
  },
  {
    id: "notes",
    label: "Notes",
    icon: NotebookPen,
    description: "Write, link and learn",
    shortcut: "mod+2",
    tabs: ["editor", "study", "graph"],
    more: ["notes", "memory", "history", "export"],
  },
  {
    id: "plan",
    label: "Calendar",
    icon: CalendarDays,
    description: "Events, project boards and to-dos",
    shortcut: "mod+3",
    tabs: ["calendar", "tasks", "vaulttasks"],
  },
  {
    id: "code",
    label: "Code",
    icon: CodeXml,
    description: "Projects, editor, Git and terminal",
    shortcut: "mod+4",
    tabs: ["projects", "ide", "terminal"],
  },
  {
    id: "files",
    label: "Files",
    icon: Folder,
    description: "Your folders, photos, films and music",
    shortcut: "mod+5",
    tabs: ["files", "media", "reading"],
  },
  {
    id: "web",
    label: "Web",
    icon: Globe,
    description: "Browse and clip pages",
    shortcut: "mod+6",
    tabs: ["browser"],
  },
  {
    id: "system",
    label: "System",
    icon: Gauge,
    description: "Apps, tools and this computer",
    shortcut: "mod+7",
    tabs: ["apps", "tools", "monitor", "clipboard"],
    more: ["sync", "plugins"],
  },
];

/** The area a view belongs to; `undefined` for views opened from everywhere (search). */
export function areaOf(mode: ViewMode): Area | undefined {
  return AREAS.find((a) => a.tabs.includes(mode) || a.more?.includes(mode));
}

const LAST_TAB_KEY = "aether-area-tabs";

function loadLast(): Partial<Record<AreaId, ViewMode>> {
  try {
    const raw = JSON.parse(window.localStorage.getItem(LAST_TAB_KEY) ?? "{}") as Record<string, unknown>;
    const last: Partial<Record<AreaId, ViewMode>> = {};
    for (const area of AREAS) {
      const mode = raw[area.id] as ViewMode;
      if (areaOf(mode)?.id === area.id) last[area.id] = mode;
    }
    return last;
  } catch {
    return {};
  }
}

interface AreaState {
  /** The tab each area was left on. */
  last: Partial<Record<AreaId, ViewMode>>;
  remember: (mode: ViewMode) => void;
}

export const useAreaStore = create<AreaState>((set, get) => ({
  last: loadLast(),
  remember: (mode) => {
    const area = areaOf(mode);
    // Rare views are visits; the next one starts at a tab again.
    if (!area?.tabs.includes(mode) || get().last[area.id] === mode) return;
    const last = { ...get().last, [area.id]: mode };
    set({ last });
    try {
      window.localStorage.setItem(LAST_TAB_KEY, JSON.stringify(last));
    } catch {
      // storage unavailable — remembered for this session
    }
  },
}));

/**
 * The view an area opens with: where it was left, or its first tab when it
 * is already open (a second click leads back to the start). Today always
 * starts at the overview.
 */
export function areaTarget(area: Area, current: ViewMode): ViewMode {
  if (area.id === "today" || areaOf(current)?.id === area.id) return area.tabs[0];
  const last = useAreaStore.getState().last[area.id];
  return last && area.tabs.includes(last) ? last : area.tabs[0];
}

/** The tab next to the current one, wrapping around. */
export function neighbourTab(current: ViewMode, step: 1 | -1): ViewMode | null {
  const area = areaOf(current);
  if (!area || area.tabs.length < 2) return null;
  const at = area.tabs.indexOf(current);
  return area.tabs[at < 0 ? 0 : (at + step + area.tabs.length) % area.tabs.length];
}
