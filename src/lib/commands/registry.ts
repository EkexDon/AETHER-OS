import { useSyncExternalStore } from "react";
import type { LucideIcon } from "lucide-react";
import {
  AppWindow,
  Columns2,
  Command as CommandIcon,
  Settings,
  Keyboard,
  SunMoon,
  Sun,
  Moon,
  Monitor,
  PanelLeft,
  Rows3,
  Bot,
  Zap,
  Scissors,
  FilePlus2,
  ArrowLeftToLine,
  ArrowRightToLine,
  CalendarPlus,
  ListPlus,
} from "lucide-react";
import { createCommandContext, type CommandContext } from "./context";
import { matchesShortcut, type KeyLike } from "../shortcuts";
import type { ViewMode } from "../../views/modes";
import { AREAS, neighbourTab } from "../../views/areas";
import { useSplitStore } from "../../shell/split";
import { canOpenWindow, openInWindow } from "../../shell/windows";
// Feature command imports go directly above your anchor:
import { clipboardCommands } from "../clipboard/commands";
// @anchor:command-import:clipboard
import { searchCommands } from "../search/commands";
// @anchor:command-import:search
import { historyCommands } from "../history/commands";
// @anchor:command-import:history
import { homeCommands } from "../home/commands";
// @anchor:command-import:home
import { vaultTasksCommands } from "../vaulttasks/commands";
// @anchor:command-import:vaulttasks
import { intelCommands } from "../intel/commands";
// @anchor:command-import:intel
import { pluginsCommands } from "../plugins/commands";
// @anchor:command-import:plugins
import { exportCommands } from "../export/commands";
// @anchor:command-import:export
import { syncCommands } from "../sync/commands";
// @anchor:command-import:sync
import { onboardingCommands } from "../onboarding/commands";
// @anchor:command-import:onboarding
import { filesCommands } from "../files/commands";
// @anchor:command-import:files
import { templatesCommands } from "../templates/commands";
import { writingCommands } from "../writing/commands";
// @anchor:command-import:templates
import { studyCommands } from "../study/commands";
// @anchor:command-import:study
import { plannerCommands } from "../planner/commands";
import { projectCommands } from "../projects/commands";
import { toolCommands } from "../tools/commands";
// @anchor:command-import:planner

export type { CommandContext } from "./context";

/**
 * One entry of the command palette / shortcuts overlay. Every primary action
 * in the app should be a command so it is discoverable and has a shortcut.
 */
export interface CommandContribution {
  /** `"<feature>.<verb>"`, globally unique. */
  id: string;
  title: string;
  /** Section label in the palette and shortcuts overlay. */
  group: string;
  icon?: LucideIcon;
  /** e.g. `mod+shift+n`; see `src/lib/shortcuts.ts`. */
  shortcut?: string;
  /** Extra search terms. */
  keywords?: string[];
  run: (ctx: CommandContext) => void | Promise<void>;
  /** `false` keeps it out of the palette, for keys whose target has a command of its own there. */
  palette?: false;
  /** Hide/disable the command unless this returns true. */
  when?: (ctx: CommandContext) => boolean;
}

/** Palette group names used by the built-in commands. */
export const COMMAND_GROUPS = {
  navigation: "Navigation",
  general: "General",
  capture: "Capture",
  appearance: "Appearance",
  agent: "AI Agent",
} as const;

const registry = new Map<string, CommandContribution>();
const listeners = new Set<() => void>();
let snapshot: CommandContribution[] = [];

function emit() {
  snapshot = Array.from(registry.values());
  listeners.forEach((l) => l());
}

/**
 * Register commands (replacing any with the same id). Returns a function that
 * removes exactly these registrations again.
 */
export function registerCommands(commands: CommandContribution[]): () => void {
  for (const c of commands) registry.set(c.id, c);
  emit();
  return () => {
    let changed = false;
    for (const c of commands) {
      if (registry.get(c.id) === c) {
        registry.delete(c.id);
        changed = true;
      }
    }
    if (changed) emit();
  };
}

/** Current commands, in registration order. */
export function getCommands(): CommandContribution[] {
  return snapshot;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** React hook: all registered commands (re-renders on registration changes). */
export function useCommands(): CommandContribution[] {
  return useSyncExternalStore(subscribe, getCommands, getCommands);
}

/** Is the command currently available in this context? */
export function isCommandEnabled(command: CommandContribution, ctx: CommandContext): boolean {
  try {
    return command.when ? command.when(ctx) : true;
  } catch {
    return false;
  }
}

/**
 * Run a command by id. Resolves `true` when a command ran, `false` when it
 * is unknown or disabled. Errors are surfaced as a toast and re-thrown.
 */
export async function runCommand(id: string, ctx: CommandContext = createCommandContext()): Promise<boolean> {
  const command = registry.get(id);
  if (!command || !isCommandEnabled(command, ctx)) return false;
  try {
    await command.run(ctx);
    return true;
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    ctx.toast.error(`${command.title} failed`, { description: message });
    throw e;
  }
}

/** The enabled command whose shortcut matches the keyboard event, if any. */
export function findCommandForEvent(
  event: KeyLike,
  ctx: CommandContext,
  commands: CommandContribution[] = snapshot
): CommandContribution | undefined {
  for (const c of commands) {
    if (!c.shortcut) continue;
    if (matchesShortcut(event, c.shortcut) && isCommandEnabled(c, ctx)) return c;
  }
  return undefined;
}

/** Group commands by `group`, preserving first-seen group order. */
export function groupCommands(commands: CommandContribution[]): { group: string; commands: CommandContribution[] }[] {
  const map = new Map<string, CommandContribution[]>();
  for (const c of commands) {
    const list = map.get(c.group);
    if (list) list.push(c);
    else map.set(c.group, [c]);
  }
  return Array.from(map, ([group, list]) => ({ group, commands: list }));
}

/** Minimal view shape needed to derive navigation commands. */
export interface NavigableView {
  mode: ViewMode;
  label: string;
  icon: LucideIcon;
  shortcut?: string;
}

/** One "Go to <view>" command per registered view. */
export function viewNavigationCommands(views: NavigableView[]): CommandContribution[] {
  return views.map((v) => ({
    id: `view.${v.mode}`,
    title: `Go to ${v.label}`,
    group: COMMAND_GROUPS.navigation,
    icon: v.icon,
    shortcut: v.shortcut,
    keywords: [v.label, v.mode, "open", "view", "workspace"],
    run: (ctx) => ctx.setView(v.mode),
  }));
}

/** One key per area of the dock; the palette lists the views themselves. */
const areaCommands: CommandContribution[] = AREAS.map((area) => ({
  id: `area.${area.id}`,
  title: area.label,
  group: COMMAND_GROUPS.navigation,
  icon: area.icon,
  shortcut: area.shortcut,
  palette: false,
  run: (ctx) => ctx.openArea(area.id),
}));

/** Built-in commands. Feature agents add `...yourCommands,` above their anchor. */
export const CORE_COMMANDS: CommandContribution[] = [
  {
    id: "app.commandPalette",
    title: "Command palette",
    group: COMMAND_GROUPS.general,
    icon: CommandIcon,
    shortcut: "mod+k",
    keywords: ["search", "launcher", "find", "run"],
    run: (ctx) => ctx.toggleLauncher(),
  },
  {
    id: "note.new",
    title: "New note",
    group: COMMAND_GROUPS.capture,
    icon: FilePlus2,
    shortcut: "mod+n",
    keywords: ["create", "page", "document", "neue notiz"],
    run: (ctx) => ctx.openNewNote(),
  },
  {
    id: "task.new",
    title: "New task",
    group: COMMAND_GROUPS.capture,
    icon: ListPlus,
    shortcut: "mod+shift+t",
    keywords: ["create", "todo", "add", "due", "neue aufgabe"],
    run: (ctx) => ctx.openCreate("task"),
  },
  {
    id: "calendar.newEvent",
    title: "New event",
    group: COMMAND_GROUPS.capture,
    icon: CalendarPlus,
    shortcut: "mod+alt+n",
    keywords: ["create", "appointment", "meeting", "neuer termin"],
    run: (ctx) => ctx.openCreate("event"),
  },
  {
    id: "capture.quick",
    title: "Quick capture to daily note",
    group: COMMAND_GROUPS.capture,
    icon: Zap,
    shortcut: "mod+shift+n",
    keywords: ["thought", "inbox", "daily", "jot"],
    run: (ctx) => ctx.openQuickCapture(),
  },
  {
    id: "capture.webClip",
    title: "Clip a web page",
    group: COMMAND_GROUPS.capture,
    icon: Scissors,
    shortcut: "mod+shift+c",
    keywords: ["url", "clipper", "save", "article", "bookmark"],
    run: (ctx) => ctx.openWebClipper(),
  },
  {
    id: "agent.toggle",
    title: "Toggle AI agent panel",
    group: COMMAND_GROUPS.agent,
    icon: Bot,
    shortcut: "mod+j",
    keywords: ["chat", "assistant", "ai", "ollama", "claude", "openrouter"],
    run: (ctx) => ctx.toggleAgentPanel(),
  },
  ...areaCommands,
  {
    id: "app.nextTab",
    title: "Next tab",
    group: COMMAND_GROUPS.navigation,
    icon: ArrowRightToLine,
    shortcut: "mod+alt+arrowright",
    palette: false,
    when: (ctx) => neighbourTab(ctx.view, 1) !== null,
    run: (ctx) => ctx.stepTab(1),
  },
  {
    id: "app.previousTab",
    title: "Previous tab",
    group: COMMAND_GROUPS.navigation,
    icon: ArrowLeftToLine,
    shortcut: "mod+alt+arrowleft",
    palette: false,
    when: (ctx) => neighbourTab(ctx.view, -1) !== null,
    run: (ctx) => ctx.stepTab(-1),
  },
  {
    id: "app.settings",
    title: "Open settings",
    group: COMMAND_GROUPS.general,
    icon: Settings,
    shortcut: "mod+,",
    keywords: ["preferences", "config", "vault", "api key", "einstellungen"],
    run: (ctx) => ctx.openSettings(),
  },
  {
    id: "app.shortcuts",
    title: "Keyboard shortcuts",
    group: COMMAND_GROUPS.general,
    icon: Keyboard,
    shortcut: "mod+/",
    keywords: ["help", "keys", "hotkeys", "cheatsheet", "tastenkürzel", "kurzbefehle"],
    run: (ctx) => ctx.openShortcuts(),
  },
  {
    id: "theme.toggle",
    title: "Toggle light / dark theme",
    group: COMMAND_GROUPS.appearance,
    icon: SunMoon,
    shortcut: "mod+shift+l",
    keywords: ["theme", "dark mode", "light mode", "appearance", "dunkel", "hell"],
    run: (ctx) => ctx.toggleTheme(),
  },
  {
    id: "theme.light",
    title: "Use light theme",
    group: COMMAND_GROUPS.appearance,
    icon: Sun,
    keywords: ["theme", "appearance"],
    run: (ctx) => ctx.setThemePreference("light"),
  },
  {
    id: "theme.dark",
    title: "Use dark theme",
    group: COMMAND_GROUPS.appearance,
    icon: Moon,
    keywords: ["theme", "appearance"],
    run: (ctx) => ctx.setThemePreference("dark"),
  },
  {
    id: "theme.system",
    title: "Match system theme",
    group: COMMAND_GROUPS.appearance,
    icon: Monitor,
    keywords: ["theme", "appearance", "auto", "os"],
    run: (ctx) => ctx.setThemePreference("system"),
  },
  {
    id: "appearance.toggleSidebar",
    title: "Show or hide the notes sidebar",
    group: COMMAND_GROUPS.appearance,
    icon: PanelLeft,
    shortcut: "mod+shift+s",
    keywords: ["sidebar", "tree", "folders", "collapse"],
    run: (ctx) => ctx.toggleSidebar(),
  },
  {
    id: "appearance.split",
    title: "Split view on or off",
    group: COMMAND_GROUPS.appearance,
    icon: Columns2,
    shortcut: "mod+shift+b",
    keywords: ["beside", "two", "half", "side by side", "tile"],
    run: () => useSplitStore.getState().toggle(),
  },
  {
    id: "appearance.window",
    title: "Open this view in its own window",
    group: COMMAND_GROUPS.appearance,
    icon: AppWindow,
    keywords: ["second", "screen", "monitor", "detach"],
    when: (ctx) => canOpenWindow(ctx.view),
    run: (ctx) => openInWindow(ctx.view),
  },
  {
    id: "appearance.toggleDensity",
    title: "Toggle compact density",
    group: COMMAND_GROUPS.appearance,
    icon: Rows3,
    keywords: ["compact", "comfortable", "spacing", "dense"],
    run: (ctx) => ctx.toggleDensity(),
  },
  ...clipboardCommands,
  // @anchor:command:clipboard
  ...searchCommands,
  // @anchor:command:search
  ...historyCommands,
  // @anchor:command:history
  ...homeCommands,
  // @anchor:command:home
  ...vaultTasksCommands,
  // @anchor:command:vaulttasks
  ...intelCommands,
  // @anchor:command:intel
  ...pluginsCommands,
  // @anchor:command:plugins
  ...exportCommands,
  // @anchor:command:export
  ...syncCommands,
  // @anchor:command:sync
  ...onboardingCommands,
  // @anchor:command:onboarding
  ...filesCommands,
  // @anchor:command:files
  ...templatesCommands,
  ...writingCommands,
  // @anchor:command:templates
  ...studyCommands,
  // @anchor:command:study
  ...plannerCommands,
  ...projectCommands,
  ...toolCommands,
  // @anchor:command:planner
];

registerCommands(CORE_COMMANDS);
