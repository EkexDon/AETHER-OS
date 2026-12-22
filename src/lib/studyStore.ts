/** State of the Study workspace: overview, the running session and its dialogs. */
import { create } from "zustand";
import type { StudyCard, StudyOverview, StudyRating } from "../types/study";
import { getStudyOverview, getStudyQueue, rateStudyCard, suspendStudyCard, undoStudyRating } from "./ipc";

export type StudyScreen = "overview" | "session" | "browse";

export interface StudySession {
  /** `null` studies every deck. */
  deck: string | null;
  /** `null` while the first queue loads. */
  cards: StudyCard[] | null;
  later: number;
  revealed: boolean;
  reviewed: number;
  busy: boolean;
  error: string | null;
}

interface StudyState {
  screen: StudyScreen;
  browseDeck: string | null;
  overview: StudyOverview | null;
  error: string | null;
  session: StudySession | null;
  /** Note the generator dialog works on; `""` lets the user pick one. */
  generateFor: string | null;
  /** Preselected note of the add-card dialog; `""` is Flashcards.md. */
  addTo: string | null;
  /** Question and answer the add-card dialog starts with. */
  addDraft: { front: string; back: string };
  refresh: () => Promise<void>;
  showOverview: () => void;
  browse: (deck: string | null) => void;
  start: (deck: string | null) => Promise<void>;
  end: () => void;
  reveal: () => void;
  rate: (rating: StudyRating) => Promise<void>;
  undo: () => Promise<boolean>;
  suspend: () => Promise<void>;
  openGenerate: (notePath?: string | null) => void;
  openAdd: (notePath?: string | null, front?: string, back?: string) => void;
  closeDialogs: () => void;
}

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

export const useStudyStore = create<StudyState>((set, get) => {
  /** Bumped when a session starts or ends, so late answers are dropped. */
  let run = 0;

  const patch = (id: number, next: Partial<StudySession>) => {
    const session = get().session;
    if (id === run && session) set({ session: { ...session, ...next } });
  };

  /** Fetch the queue; `first` moves that card to the front. */
  const loadQueue = async (id: number, first?: string | null) => {
    const session = get().session;
    if (!session) return;
    const queue = await getStudyQueue(session.deck);
    const cards = [...queue.cards].sort((a, b) => Number(b.id === first) - Number(a.id === first));
    patch(id, { cards, later: queue.later, revealed: false, busy: false, error: null });
    void get().refresh();
  };

  /** Run one session action; a second one is ignored while it is pending. */
  const act = async (job: (id: number) => Promise<void>): Promise<void> => {
    const id = run;
    const session = get().session;
    if (!session || session.busy) return;
    patch(id, { busy: true, error: null });
    try {
      await job(id);
    } catch (e) {
      patch(id, { busy: false, error: message(e) });
    }
  };

  return {
    screen: "overview",
    browseDeck: null,
    overview: null,
    error: null,
    session: null,
    generateFor: null,
    addTo: null,
    addDraft: { front: "", back: "" },

    refresh: async () => {
      try {
        set({ overview: await getStudyOverview(), error: null });
      } catch (e) {
        set({ error: message(e) });
      }
    },
    showOverview: () => set({ screen: "overview" }),
    browse: (deck) => set({ screen: "browse", browseDeck: deck }),

    start: async (deck) => {
      const id = ++run;
      set({
        screen: "session",
        session: { deck, cards: null, later: 0, revealed: false, reviewed: 0, busy: false, error: null },
      });
      try {
        await loadQueue(id);
      } catch (e) {
        patch(id, { cards: [], error: message(e) });
      }
    },
    end: () => {
      run++;
      set({ screen: "overview", session: null });
      void get().refresh();
    },
    reveal: () => patch(run, { revealed: true }),

    rate: (rating) =>
      act(async (id) => {
        const { session } = get();
        const card = session?.cards?.[0];
        if (!session || !card) return patch(id, { busy: false });
        await rateStudyCard(card.id, rating);
        patch(id, { reviewed: session.reviewed + 1 });
        await loadQueue(id);
      }),

    undo: async () => {
      let undone = false;
      await act(async (id) => {
        const card = await undoStudyRating();
        if (!card) return patch(id, { busy: false });
        undone = true;
        patch(id, { reviewed: Math.max(0, (get().session?.reviewed ?? 0) - 1) });
        await loadQueue(id, card);
      });
      return undone;
    },

    suspend: () =>
      act(async (id) => {
        const card = get().session?.cards?.[0];
        if (!card) return patch(id, { busy: false });
        await suspendStudyCard(card.id, true);
        await loadQueue(id);
      }),

    openGenerate: (notePath) => set({ generateFor: notePath ?? "", addTo: null }),
    openAdd: (notePath, front = "", back = "") => set({ addTo: notePath ?? "", addDraft: { front, back }, generateFor: null }),
    closeDialogs: () => set({ generateFor: null, addTo: null }),
  };
});
