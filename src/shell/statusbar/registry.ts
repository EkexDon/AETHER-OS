import { useSyncExternalStore, type ComponentType } from "react";
import { VaultStatusItem, IndexingStatusItem, ProvidersStatusItem } from "./items";
// Feature status item imports go directly above your anchor:
import { ClipboardStatusItem } from "../../components/clipboard/ClipboardStatusItem";
// @anchor:status-import:clipboard
// @anchor:status-import:search
import { HistoryStatusItem } from "../../components/history/HistoryStatusItem";
// @anchor:status-import:history
import { FocusStatusItem, PinsStatusItem } from "../../components/home/statusItems";
// @anchor:status-import:home
import { VaultTasksStatusItem } from "../../components/vaulttasks/VaultTasksStatusItem";
// @anchor:status-import:vaulttasks
import { RelatedStatusItem } from "../../components/intel/RelatedStatusItem";
// @anchor:status-import:intel
import { PluginStatusItems } from "../../components/plugins/PluginStatusItems";
// @anchor:status-import:plugins
// @anchor:status-import:export
import { SyncStatusItem } from "../../components/sync/SyncStatusItem";
// @anchor:status-import:sync
import { OllamaStatusItem } from "../../components/onboarding/OllamaStatusItem";
import { UpdateStatusItem } from "../../components/onboarding/UpdateStatusItem";
// @anchor:status-import:onboarding
// @anchor:status-import:files
// @anchor:status-import:templates
import { StudyStatusItem } from "../../components/study/StudyStatusItem";
// @anchor:status-import:study
import { PlayerChip } from "../../components/finder/Player";
import { TimerChip } from "../../components/tools/ToolsView";
// @anchor:status-import:planner

/**
 * A piece of background state: a row of the status menu, or — for what is
 * going on right now — a chip in the toolbar. Keep items tiny: an icon, a
 * short text or number, and a tooltip. Clicking may open a view.
 */
export interface StatusItem {
  /** `"<feature>"` or `"<feature>.<name>"`, unique. */
  id: string;
  /** What the row is about; toolbar items have none. */
  label?: string;
  /** Sort key within its place; lower comes first. */
  order: number;
  component: ComponentType;
  /** Where it shows (default `menu`). */
  placement?: "menu" | "toolbar";
}

const items = new Map<string, StatusItem>();
const listeners = new Set<() => void>();
let snapshot: StatusItem[] = [];

function emit() {
  snapshot = Array.from(items.values()).sort((a, b) => a.order - b.order);
  listeners.forEach((l) => l());
}

/** Add (or replace by id) a status item. Returns an unregister function. */
export function registerStatusItem(item: StatusItem): () => void {
  items.set(item.id, item);
  emit();
  return () => {
    if (items.get(item.id) === item) {
      items.delete(item.id);
      emit();
    }
  };
}

/** All items sorted by `order`. */
export function getStatusItems(): StatusItem[] {
  return snapshot;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** React hook: status items of one place, sorted. */
export function useStatusItems(placement: "menu" | "toolbar" = "menu"): StatusItem[] {
  const all = useSyncExternalStore(subscribe, getStatusItems, getStatusItems);
  return all.filter((i) => (i.placement ?? "menu") === placement);
}

// ── Built-in items ──────────────────────────────────────────────
// Orders: 100s notes folder, 200s AI, 300+ features. Feature agents add a
// `registerStatusItem({ ... });` line directly above their anchor.
// Items must render something visible (or null); invisible, always-mounted
// hosts belong in `src/shell/FeatureHosts.tsx`.
registerStatusItem({ id: "core.update", order: 10, component: UpdateStatusItem, placement: "toolbar" });
registerStatusItem({ id: "core.vault", label: "Notes folder", order: 100, component: VaultStatusItem });
registerStatusItem({ id: "core.indexing", label: "Search index", order: 110, component: IndexingStatusItem });
registerStatusItem({ id: "core.providers", label: "AI models", order: 200, component: ProvidersStatusItem });
registerStatusItem({ id: "clipboard", label: "Clipboard", order: 300, component: ClipboardStatusItem });
// @anchor:status:clipboard
// @anchor:status:search
registerStatusItem({ id: "history", label: "Note versions", order: 320, component: HistoryStatusItem });
// @anchor:status:history
registerStatusItem({ id: "home.focus", order: 300, component: FocusStatusItem, placement: "toolbar" });
registerStatusItem({ id: "home.pins", label: "Pins", order: 310, component: PinsStatusItem });
// @anchor:status:home
registerStatusItem({ id: "vaulttasks.due", label: "To-dos", order: 330, component: VaultTasksStatusItem });
// @anchor:status:vaulttasks
registerStatusItem({ id: "intel.related", order: 340, component: RelatedStatusItem, placement: "toolbar" });
// @anchor:status:intel
registerStatusItem({ id: "plugins", label: "Plugins", order: 400, component: PluginStatusItems });
// @anchor:status:plugins
// @anchor:status:export
registerStatusItem({ id: "sync", label: "Sync", order: 350, component: SyncStatusItem });
// @anchor:status:sync
registerStatusItem({ id: "onboarding.ollama", label: "Local AI", order: 210, component: OllamaStatusItem });
// @anchor:status:onboarding
// @anchor:status:files
// @anchor:status:templates
registerStatusItem({ id: "study", label: "Flashcards", order: 345, component: StudyStatusItem });
// @anchor:status:study
registerStatusItem({ id: "tools.timer", order: 210, component: TimerChip, placement: "toolbar" });
registerStatusItem({ id: "media.player", order: 200, component: PlayerChip, placement: "toolbar" });
// @anchor:status:planner
