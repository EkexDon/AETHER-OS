/**
 * Every workspace (view) the shell can show. Feature agents add their mode
 * as a new union member directly above their anchor and register the view
 * in `src/views/registry.tsx`.
 */
export type ViewMode =
  | "dashboard"
  | "editor"
  | "search"
  | "graph"
  | "notes"
  | "memory"
  | "ide"
  | "projects"
  | "terminal"
  | "calendar"
  | "tasks"
  | "monitor"
  | "browser"
  | "clipboard"
  // @anchor:mode:clipboard
  // @anchor:mode:search
  | "history"
  // @anchor:mode:history
  | "focus"
  // @anchor:mode:home
  | "vaulttasks"
  // @anchor:mode:vaulttasks
  // @anchor:mode:intel
  | "plugins"
  // @anchor:mode:plugins
  | "export"
  // @anchor:mode:export
  | "sync"
  // @anchor:mode:sync
  // @anchor:mode:onboarding
  // @anchor:mode:files
  // @anchor:mode:templates
  | "study"
  // @anchor:mode:study
  | "planner"
  | "files"
  | "media"
  | "reading"
  | "apps"
  | "tools"
  // @anchor:mode:planner
  ;

/** The view the app opens with. */
export const DEFAULT_VIEW: ViewMode = "dashboard";
