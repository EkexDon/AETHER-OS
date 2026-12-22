import { lazy, type ComponentType, type LazyExoticComponent } from "react";
import type { LucideIcon } from "lucide-react";
import {
  Sun,
  NotebookPen,
  Search,
  Waypoints,
  Sparkles,
  Brain,
  CodeXml,
  FolderGit2,
  SquareTerminal,
  CalendarDays,
  SquareKanban,
  Activity,
  Globe,
} from "lucide-react";
import { TodayView } from "../components/today/TodayView";
import { NoteEditor } from "../components/NoteEditor";
import { AetherNotes } from "../components/AetherNotes";
import { MemoryPanel } from "../components/MemoryPanel";
import { ProjectsView } from "../components/projects/ProjectsView";
import { TaskBoard } from "../components/TaskBoard";
import { SystemMonitor } from "../components/SystemMonitor";
import { Browser } from "../components/Browser";
import { registerCommands, viewNavigationCommands } from "../lib/commands/registry";
import type { ViewMode } from "./modes";
// Feature view imports go directly above your anchor:
import { ClipboardList as ClipboardViewIcon } from "lucide-react";
const ClipboardView = lazy(() => import("../components/clipboard/ClipboardView").then((m) => ({ default: m.ClipboardView })));
// @anchor:view-import:clipboard
import { UniversalSearch } from "../components/search/UniversalSearch";
// @anchor:view-import:search
import { History as HistoryIcon } from "lucide-react";
const HistoryView = lazy(() => import("../components/history/HistoryView").then((m) => ({ default: m.HistoryView })));
// @anchor:view-import:history
import { Timer as FocusViewIcon } from "lucide-react";
import { FocusView } from "../components/today/FocusView";
// @anchor:view-import:home
import { ListChecks } from "lucide-react";
const VaultTasksView = lazy(() => import("../components/vaulttasks/VaultTasksView").then((m) => ({ default: m.VaultTasksView })));
// @anchor:view-import:vaulttasks
// @anchor:view-import:intel
import { Blocks as PluginsIcon } from "lucide-react";
const PluginsView = lazy(() => import("../components/plugins/PluginsView").then((m) => ({ default: m.PluginsView })));
// @anchor:view-import:plugins
import { exportView } from "../components/export/view";
// @anchor:view-import:export
import { ShieldCheck as SyncViewIcon } from "lucide-react";
const SyncView = lazy(() => import("../components/sync/SyncView").then((m) => ({ default: m.SyncView })));
// @anchor:view-import:sync
// @anchor:view-import:onboarding
// @anchor:view-import:files
// @anchor:view-import:templates
import { GraduationCap as StudyViewIcon } from "lucide-react";
const StudyView = lazy(() => import("../components/study/StudyView").then((m) => ({ default: m.StudyView })));
// @anchor:view-import:study
import { CalendarClock as PlannerViewIcon } from "lucide-react";
const PlannerView = lazy(() => import("../components/planner/PlannerView").then((m) => ({ default: m.PlannerView })));
import { Folder as FilesViewIcon, Images as MediaViewIcon, BookOpen as ReadingViewIcon, LayoutGrid as AppsViewIcon, Calculator as ToolsViewIcon } from "lucide-react";
const AppsView = lazy(() => import("../components/tools/AppsView").then((m) => ({ default: m.AppsView })));
const ToolsView = lazy(() => import("../components/tools/ToolsView").then((m) => ({ default: m.ToolsView })));
const FilesView = lazy(() => import("../components/finder/FilesView").then((m) => ({ default: m.FilesView })));
const ReadingView = lazy(() => import("../components/finder/ReadingView").then((m) => ({ default: m.ReadingView })));
const MediaView = lazy(() => import("../components/finder/MediaView").then((m) => ({ default: m.MediaView })));
// @anchor:view-import:planner

/** A workspace the shell can navigate to. */
export interface ViewDefinition {
  /** String literal; add yours to `ViewMode` in `src/views/modes.ts`. */
  mode: ViewMode;
  label: string;
  icon: LucideIcon;
  /** e.g. `"mod+1"`. */
  shortcut?: string;
  component: LazyExoticComponent<ComponentType> | ComponentType;
  /** Render hidden instead of unmounting once opened (terminal). */
  keepAlive?: boolean;
  /** Shows the note tree on the left. */
  vaultSidebar?: boolean;
  /** One line shown in the palette / tooltips. */
  description?: string;
}

// Heavy views are split into their own chunks and fetched on first open.
const IdeView = lazy(() => import("../components/IdeView").then((m) => ({ default: m.IdeView })));
const CalendarView = lazy(() => import("../components/Calendar").then((m) => ({ default: m.Calendar })));
const GraphView = lazy(() => import("../components/VaultGraph").then((m) => ({ default: m.VaultGraph })));
const TerminalView = lazy(() => import("../components/Terminal").then((m) => ({ default: m.Terminal })));

/** All views; `areas.ts` says where each one lives. */
export const VIEWS: ViewDefinition[] = [
  {
    mode: "dashboard",
    label: "Today",
    icon: Sun,
    component: TodayView,
    description: "Your day at a glance",
  },
  {
    mode: "editor",
    label: "Notes",
    icon: NotebookPen,
    component: NoteEditor,
    vaultSidebar: true,
    description: "Write and link Markdown notes",
  },
  {
    mode: "search",
    label: "Search",
    icon: Search,
    component: UniversalSearch,
    description: "Search notes, files, apps, events, tasks and memory",
  },
  {
    mode: "graph",
    label: "Graph",
    icon: Waypoints,
    component: GraphView,
    description: "Knowledge graph of wikilinks",
  },
  {
    mode: "notes",
    label: "Saved answers",
    icon: Sparkles,
    component: AetherNotes,
    description: "Good answers of the agent, kept",
  },
  {
    mode: "memory",
    label: "Memory",
    icon: Brain,
    component: MemoryPanel,
    description: "What the agent knows about you",
  },
  {
    mode: "ide",
    label: "Editor",
    icon: CodeXml,
    component: IdeView,
    keepAlive: true,
    description: "Edit code with Git and language support",
  },
  {
    mode: "projects",
    label: "Projects",
    icon: FolderGit2,
    component: ProjectsView,
    description: "Git projects on this machine",
  },
  {
    mode: "terminal",
    label: "Terminal",
    icon: SquareTerminal,
    component: TerminalView,
    keepAlive: true,
    description: "Multi-tab shell",
  },
  { mode: "planner", label: "Planner", icon: PlannerViewIcon, component: PlannerView, description: "Tasks and calendar of the day side by side" },
  {
    mode: "calendar",
    label: "Calendar",
    icon: CalendarDays,
    component: CalendarView,
    description: "Events, reminders, ICS import",
  },
  {
    mode: "tasks",
    label: "Boards",
    icon: SquareKanban,
    component: TaskBoard,
    description: "Projects and issue boards",
  },
  {
    mode: "monitor",
    label: "Activity",
    icon: Activity,
    component: SystemMonitor,
    description: "CPU, memory, disks, network",
  },
  {
    mode: "browser",
    label: "Browser",
    icon: Globe,
    component: Browser,
    description: "Embedded web browser",
  },
  { mode: "clipboard", label: "Clipboard", icon: ClipboardViewIcon, component: ClipboardView, description: "Clipboard history — search, pin and re-copy" },
  // @anchor:view:clipboard
  // @anchor:view:search
  { mode: "history", label: "History", icon: HistoryIcon, component: HistoryView, description: "Every version of every note" },
  // @anchor:view:history
  { mode: "focus", label: "Focus", icon: FocusViewIcon, component: FocusView, description: "One thing at a time, with a timer" },
  // @anchor:view:home
  { mode: "vaulttasks", label: "To-dos", icon: ListChecks, shortcut: "mod+alt+c", component: VaultTasksView, description: "Checkbox tasks from every note" },
  // @anchor:view:vaulttasks
  // @anchor:view:intel
  { mode: "plugins", label: "Plugins", icon: PluginsIcon, component: PluginsView, description: "Add features, and choose what they may do" },
  // @anchor:view:plugins
  exportView,
  // @anchor:view:export
  { mode: "sync", label: "Sync & Backup", icon: SyncViewIcon, component: SyncView, description: "Back up your notes and keep devices in step" },
  // @anchor:view:sync
  // @anchor:view:onboarding
  // @anchor:view:files
  // @anchor:view:templates
  { mode: "study", label: "Study", icon: StudyViewIcon, component: StudyView, description: "Flashcards from your notes with spaced repetition" },
  // @anchor:view:study
  { mode: "files", label: "Files", icon: FilesViewIcon, component: FilesView, description: "Your folders and drives" },
  { mode: "apps", label: "Apps", icon: AppsViewIcon, component: AppsView, description: "Everything installed on this computer" },
  { mode: "tools", label: "Tools", icon: ToolsViewIcon, component: ToolsView, description: "Calculator, timer, units and developer tools" },
  { mode: "reading", label: "Reading", icon: ReadingViewIcon, component: ReadingView, description: "A document that stays open while you write" },
  { mode: "media", label: "Media", icon: MediaViewIcon, component: MediaView, description: "Photos, films, music and PDFs" },
  // @anchor:view:planner
];

/** Look up a view by mode. */
export function getView(mode: ViewMode): ViewDefinition | undefined {
  return VIEWS.find((v) => v.mode === mode);
}

registerCommands(viewNavigationCommands(VIEWS));
