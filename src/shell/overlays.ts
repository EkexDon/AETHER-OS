import { useEffect, useState } from "react";

/** Everything that floats above the current view. */
const OVERLAYS = ".ui-modal-backdrop, .ui-popover, .status-panel:not([hidden]), .context-menu, .home-pins-drawer, .history-drawer";

/**
 * Whether a menu, dialog or panel is open anywhere. Native web pages are
 * drawn above the app's own content, so the browser has to step aside then.
 */
export function useOverlayOpen(): boolean {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const check = () => setOpen(document.querySelector(OVERLAYS) !== null);
    check();
    const observer = new MutationObserver(check);
    observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["hidden"] });
    return () => observer.disconnect();
  }, []);
  return open;
}
