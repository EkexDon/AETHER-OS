import { useEffect } from "react";
import { initAppearance } from "../lib/appearance";
import { useAetherStore } from "../lib/store";
import { initTheme } from "../lib/theme";
import type { ViewMode } from "../views/modes";
import { ConfirmHost, ToastProvider, toast } from "../ui";
import { PlayerHost } from "../components/finder/Player";
import { QuickLook } from "../components/finder/QuickLook";
import { ViewHost } from "./ViewHost";
import { useSky } from "./sky";
import { NAVIGATE_EVENT } from "./windows";

initTheme();
initAppearance();

/** A window that holds one view; other places open in the main window. */
export function PaneWindow({ view }: { view: ViewMode }) {
  useSky();
  useEffect(() => {
    useAetherStore.setState({ view });
    return useAetherStore.subscribe((now) => {
      if (now.view === view) return;
      const target = now.view;
      useAetherStore.setState({ view });
      void (async () => {
        const { emitTo } = await import("@tauri-apps/api/event");
        await emitTo("main", NAVIGATE_EVENT, target);
      })().catch((e: unknown) => toast.error("Could not reach the main window", { description: String(e) }));
    });
  }, [view]);
  return (
    <ToastProvider>
      <div className="app-root is-pane">
        <main className="main-content" data-view={view}>
          <ViewHost view={view} />
        </main>
        <QuickLook />
        <PlayerHost />
        <ConfirmHost />
      </div>
    </ToastProvider>
  );
}
