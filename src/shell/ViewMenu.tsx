import { useState, type MouseEvent, type ReactNode } from "react";
import { AppWindow, ArrowRight, Columns2 } from "lucide-react";
import { ContextMenu, type MenuItem, type MenuState } from "../components/files/ContextMenu";
import { useAetherStore } from "../lib/store";
import { getView } from "../views/registry";
import type { ViewMode } from "../views/modes";
import { toast } from "../ui";
import { useSplitStore } from "./split";
import { canOpenWindow, openInWindow } from "./windows";

/** The right-click menu of a dock icon or tab: here, beside, or a window. */
export function useViewMenu(): { menu: ReactNode; openMenu: (e: MouseEvent, mode: ViewMode) => void } {
  const [state, setState] = useState<MenuState | null>(null);
  const openMenu = (e: MouseEvent, mode: ViewMode) => {
    e.preventDefault();
    const items: MenuItem[] = [{ label: "Open", icon: <ArrowRight size={14} />, onSelect: () => useAetherStore.getState().setView(mode) }];
    if (mode !== useAetherStore.getState().view) {
      items.push({ label: "Open beside", icon: <Columns2 size={14} />, onSelect: () => useSplitStore.getState().open(mode) });
    }
    if (canOpenWindow(mode)) {
      items.push({
        label: "Open in its own window",
        icon: <AppWindow size={14} />,
        onSelect: () => void openInWindow(mode).catch((err: unknown) => toast.error("Could not open the window", { description: String(err) })),
      });
    }
    setState({ x: e.clientX, y: e.clientY, label: getView(mode)?.label ?? mode, items, opener: e.currentTarget as HTMLElement });
  };
  return { menu: state && <ContextMenu menu={state} onClose={() => setState(null)} />, openMenu };
}
