/** Views in windows of their own, for a second screen. */
import { isTauriRuntime } from "../lib/ipc";
import type { ViewMode } from "../views/modes";

/** Views that work on their own and share no unsaved text with the main window. */
export const WINDOW_VIEWS: ViewMode[] = ["calendar", "terminal", "files", "media", "tools", "monitor"];

/** Event with a view name: a window asks the main one to go there. */
export const NAVIGATE_EVENT = "aether://navigate";

/** The view this window was opened for, `null` in the main window. */
export function windowView(search = window.location.search): ViewMode | null {
  const view = new URLSearchParams(search).get("window");
  return WINDOW_VIEWS.find((v) => v === view) ?? null;
}

export const canOpenWindow = (view: ViewMode): boolean => isTauriRuntime() && WINDOW_VIEWS.includes(view);

/** Open a view in its own window, or bring that window to the front. */
export async function openInWindow(view: ViewMode): Promise<void> {
  // Loaded late: the command registry imports this file, and the views import the registry.
  const [{ WebviewWindow }, { getView }] = await Promise.all([import("@tauri-apps/api/webviewWindow"), import("../views/registry")]);
  const label = `pane-${view}`;
  const there = await WebviewWindow.getByLabel(label);
  if (there) return there.setFocus();
  const created = new WebviewWindow(label, {
    url: `index.html?window=${view}`,
    title: getView(view)?.label ?? "AETHER",
    width: 940,
    height: 680,
    minWidth: 420,
    minHeight: 320,
    center: true,
  });
  await new Promise<void>((resolve, reject) => {
    void created.once("tauri://created", () => resolve());
    void created.once<string>("tauri://error", (e) => reject(new Error(String(e.payload))));
  });
}
