import type { ComponentType, LazyExoticComponent } from "react";
import type { LucideIcon } from "lucide-react";
import { Bot, FolderOpen, Info, Palette, SquarePen } from "lucide-react";
import { VaultSettings } from "./sections/VaultSettings";
import { AiProviderSettings } from "./sections/AiProviderSettings";
import { EditorSettings } from "./sections/EditorSettings";
import { AppearanceSettings } from "./sections/AppearanceSettings";
import { AboutSettings } from "./sections/AboutSettings";
// Feature settings imports go directly above your anchor:
import { ClipboardList as ClipboardSettingsIcon } from "lucide-react";
import { ClipboardSettingsSection } from "../components/clipboard/ClipboardSettingsSection";
// @anchor:settings-import:clipboard
import { ScanSearch as SearchSettingsIcon } from "lucide-react";
import { SearchSettings } from "../components/search/SearchSettings";
// @anchor:settings-import:search
import { History as HistoryIcon } from "lucide-react";
import { HistorySettings } from "../components/history/HistorySettings";
// @anchor:settings-import:history
import { homeSettingsSection } from "../components/home/settingsSection";
// @anchor:settings-import:home
// @anchor:settings-import:vaulttasks
import { Sparkles as IntelSettingsIcon } from "lucide-react";
import { IntelSettings } from "../components/intel/IntelSettings";
// @anchor:settings-import:intel
// @anchor:settings-import:plugins
// @anchor:settings-import:export
import { RefreshCw as SyncSettingsIcon } from "lucide-react";
import { SyncSettingsSection } from "../components/sync/SyncSettingsSection";
// @anchor:settings-import:sync
import { Keyboard as KeyboardIcon, ShieldCheck, SlidersHorizontal } from "lucide-react";
import { GeneralSettings } from "./sections/GeneralSettings";
import { ShortcutsSettings } from "./sections/ShortcutsSettings";
import { DataPrivacySettings } from "./sections/DataPrivacySettings";
// @anchor:settings-import:onboarding
// @anchor:settings-import:files
import { LayoutTemplate as TemplatesSettingsIcon } from "lucide-react";
import { TemplatesSettings } from "../components/templates/TemplatesSettings";
// @anchor:settings-import:templates
import { GraduationCap as StudySettingsIcon } from "lucide-react";
import { StudySettings } from "../components/study/StudySettings";
// @anchor:settings-import:study
// @anchor:settings-import:planner

/**
 * One page in the Settings modal. Build its content with the helpers in
 * `src/settings/layout.tsx` (`SettingsPage`, `SettingsGroup`, `SettingsRow`).
 */
export interface SettingsSection {
  /** `"<feature>"`, unique; also used by `openSettings("<id>")`. */
  id: string;
  title: string;
  icon: LucideIcon;
  /** Sort key in the section list (General 5 first, built-ins 10–50, About last). */
  order: number;
  component: ComponentType | LazyExoticComponent<ComponentType>;
  /** Extra words for the settings filter. */
  keywords?: string[];
}

export const SETTINGS_SECTIONS: SettingsSection[] = [
  { id: "vault", title: "Notes folder", icon: FolderOpen, order: 10, component: VaultSettings, keywords: ["folder", "path", "obsidian", "nopes", "daily note", "file name pattern", "reveal"] },
  {
    id: "ai",
    title: "Models",
    icon: Bot,
    order: 20,
    component: AiProviderSettings,
    keywords: ["ollama", "claude", "anthropic", "openrouter", "api key", "model", "provider", "download", "embedding", "search by meaning", "offline", "cloud"],
  },
  { id: "editor", title: "Editor", icon: SquarePen, order: 30, component: EditorSettings, keywords: ["cursor", "vs code", "external", "font", "text size", "line width", "zed", "devin", "windsurf"] },
  {
    id: "appearance",
    title: "Appearance",
    icon: Palette,
    order: 40,
    component: AppearanceSettings,
    keywords: ["theme", "dark", "light", "accent", "color", "density", "compact", "spacing"],
  },
  { id: "clipboard", title: "Clipboard", icon: ClipboardSettingsIcon, order: 45, component: ClipboardSettingsSection, keywords: ["paste", "history", "privacy", "retention", "secrets"] },
  // @anchor:settings:clipboard
  { id: "search", title: "Search", icon: SearchSettingsIcon, order: 55, component: SearchSettings, keywords: ["launcher", "shortcut", "global", "index", "files", "apps", "spotlight"] },
  // @anchor:settings:search
  { id: "history", title: "History", icon: HistoryIcon, order: 55, component: HistorySettings, keywords: ["versions", "git", "snapshot", "restore", "time machine"] },
  // @anchor:settings:history
  homeSettingsSection,
  // @anchor:settings:home
  // @anchor:settings:vaulttasks
  { id: "intel", title: "Agent", icon: IntelSettingsIcon, order: 25, component: IntelSettings, keywords: ["compaction", "summary", "tokens", "related", "tags", "approval", "audit", "agent activity", "run command"] },
  // @anchor:settings:intel
  // @anchor:settings:plugins
  // @anchor:settings:export
  { id: "sync", title: "Sync & Backup", icon: SyncSettingsIcon, order: 60, component: SyncSettingsSection, keywords: ["backup", "restore", "encryption", "passphrase", "icloud", "dropbox", "syncthing", "devices"] },
  // @anchor:settings:sync
  { id: "general", title: "General", icon: SlidersHorizontal, order: 5, component: GeneralSettings, keywords: ["start", "startup", "open on start", "setup", "wizard", "agent panel", "quit", "terminal", "what's new"] },
  { id: "shortcuts", title: "Shortcuts", icon: KeyboardIcon, order: 70, component: ShortcutsSettings, keywords: ["keys", "keyboard", "hotkeys", "cheat sheet"] },
  { id: "privacy", title: "Data & Privacy", icon: ShieldCheck, order: 80, component: DataPrivacySettings, keywords: ["data", "crash", "log", "reset", "telemetry", "backup"] },
  // @anchor:settings:onboarding
  // @anchor:settings:files
  { id: "templates", title: "Templates", icon: TemplatesSettingsIcon, order: 35, component: TemplatesSettings, keywords: ["template", "daily note", "starter", "variables"] },
  // @anchor:settings:templates
  { id: "study", title: "Flashcards", icon: StudySettingsIcon, order: 56, component: StudySettings, keywords: ["flashcards", "cards", "spaced repetition", "retention", "anki"] },
  // @anchor:settings:study
  // @anchor:settings:planner
  { id: "about", title: "About & Updates", icon: Info, order: 1000, component: AboutSettings, keywords: ["version", "license", "github", "release", "changelog", "what's new", "check for updates", "tutorial"] },
];

/**
 * How the settings list is grouped, and the color each group wears (an area
 * of the dock). Sections missing here end up in the last group.
 */
export const SETTINGS_GROUPS: { label: string; tint: string; ids: string[] }[] = [
  { label: "AETHER", tint: "system", ids: ["general", "appearance", "shortcuts", "search"] },
  { label: "Notes", tint: "notes", ids: ["vault", "editor", "templates", "history", "study"] },
  { label: "Agent", tint: "code", ids: ["ai", "intel"] },
  { label: "Work", tint: "today", ids: ["home", "clipboard"] },
  { label: "Your data", tint: "web", ids: ["sync", "privacy", "about"] },
];

/** The sections in list order, group by group. */
export function groupedSettingsSections(sections: SettingsSection[] = getSettingsSections()) {
  const known = new Set(SETTINGS_GROUPS.flatMap((g) => g.ids));
  return SETTINGS_GROUPS.map((group, i) => ({
    ...group,
    sections: [
      ...group.ids.flatMap((id) => sections.find((s) => s.id === id) ?? []),
      ...(i === SETTINGS_GROUPS.length - 1 ? sections.filter((s) => !known.has(s.id)) : []),
    ],
  })).filter((group) => group.sections.length > 0);
}

/** Sections sorted by `order` (stable for equal orders). */
export function getSettingsSections(sections: SettingsSection[] = SETTINGS_SECTIONS): SettingsSection[] {
  return sections
    .map((s, i) => ({ s, i }))
    .sort((a, b) => a.s.order - b.s.order || a.i - b.i)
    .map(({ s }) => s);
}

/** Resolve the section to show: the requested id if it exists, else the first (General). */
export function resolveSettingsSection(
  id: string | null | undefined,
  sections: SettingsSection[] = getSettingsSections()
): SettingsSection | undefined {
  // Updates live on the About page.
  const wanted = id === "updates" ? "about" : id;
  return sections.find((s) => s.id === wanted) ?? sections[0];
}
