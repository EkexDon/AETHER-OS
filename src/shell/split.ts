import { create } from "zustand";
import { useAetherStore } from "../lib/store";
import type { ViewMode } from "../views/modes";

const KEY = "aether-split";
const MIN = 0.25;

interface SplitState {
  /** The view next to the current one; `"choose"` asks which, `null` is no split. */
  beside: ViewMode | "choose" | null;
  /** Counts up whenever the right half should draw attention. */
  pulse: number;
  /** Share of the left half. */
  ratio: number;
  /** Show a view next to the current one. */
  open: (view: ViewMode | "choose") => void;
  close: () => void;
  toggle: () => void;
  /** Left becomes right and the other way round. */
  swap: () => void;
  setRatio: (ratio: number) => void;
}

function loadRatio(): number {
  try {
    const raw = Number(window.localStorage.getItem(KEY));
    return raw >= MIN && raw <= 1 - MIN ? raw : 0.5;
  } catch {
    return 0.5;
  }
}

/** Two views at once. The left one is `useAetherStore.view`. */
export const useSplitStore = create<SplitState>((set, get) => ({
  beside: null,
  pulse: 0,
  ratio: loadRatio(),
  open: (view) => set({ beside: view === useAetherStore.getState().view ? "choose" : view }),
  close: () => set({ beside: null }),
  toggle: () => (get().beside === null ? get().open("choose") : get().close()),
  swap: () => {
    const { beside } = get();
    if (!beside || beside === "choose") return;
    set({ beside: useAetherStore.getState().view });
    useAetherStore.getState().setView(beside);
  },
  setRatio: (value) => {
    const ratio = Math.min(1 - MIN, Math.max(MIN, value));
    set({ ratio });
    try {
      window.localStorage.setItem(KEY, String(ratio));
    } catch {
      // storage unavailable — holds for this session
    }
  },
}));

// Going to the view on the right stays where one is: it is already there, so
// it only lights up. Nothing is ever shown twice.
useAetherStore.subscribe((now, before) => {
  const { beside, pulse } = useSplitStore.getState();
  if (now.view === before.view || beside !== now.view) return;
  useAetherStore.setState({ view: before.view });
  useSplitStore.setState({ pulse: pulse + 1 });
});

/** Whether a view is on screen, in either half. */
export const isViewShown = (view: ViewMode): boolean => useAetherStore.getState().view === view || useSplitStore.getState().beside === view;
