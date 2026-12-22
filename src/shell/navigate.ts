import { useAetherStore } from "../lib/store";
import { AREAS, areaTarget, neighbourTab, type AreaId } from "../views/areas";
import { useShellStore } from "./shellStore";

/** Open an area of the dock where it was left (see `areaTarget`). */
export function openArea(id: AreaId): void {
  const area = AREAS.find((a) => a.id === id);
  if (!area) return;
  const { view, setView } = useAetherStore.getState();
  setView(areaTarget(area, view));
  useShellStore.getState().setLauncherOpen(false);
}

/** Go to the next or previous tab of the current area. */
export function stepTab(step: 1 | -1): void {
  const { view, setView } = useAetherStore.getState();
  const next = neighbourTab(view, step);
  if (next) setView(next);
}
