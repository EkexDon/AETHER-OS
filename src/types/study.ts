/** Study (flashcards) types, mirroring `engine/study.rs`. */

/** How a card was written. */
export type StudyCardKind = "basic" | "reverse" | "cloze";
/** Where a card is in its life. */
export type StudyPhase = "new" | "learning" | "review" | "relearning";
/** The four answer buttons. */
export type StudyRating = "again" | "hard" | "good" | "easy";

/** Seconds until the card would be due for each button. */
export type StudyIntervals = Record<StudyRating, number>;

export interface StudyCard {
  id: string;
  deck: string;
  front: string;
  back: string;
  kind: StudyCardKind;
  note_path: string;
  note_name: string;
  /** Zero-based line of the card in the note. */
  line: number;
  phase: StudyPhase;
  /** `YYYY-MM-DD`, when scheduled. */
  due_day: string | null;
  suspended: boolean;
  reps: number;
  lapses: number;
  intervals: StudyIntervals;
}

export interface StudyQueue {
  cards: StudyCard[];
  /** Learning cards that come back later today. */
  later: number;
}

export interface StudyDeck {
  name: string;
  total: number;
  new: number;
  learning: number;
  due: number;
  suspended: number;
}

export interface StudyDayCount {
  day: string;
  count: number;
}

export interface StudyOverview {
  decks: StudyDeck[];
  total_cards: number;
  new_today: number;
  learning: number;
  due: number;
  total_due: number;
  reviews_today: number;
  streak: number;
  forecast: StudyDayCount[];
  heatmap: StudyDayCount[];
}

export interface StudySettingsData {
  new_per_day: number;
  reviews_per_day: number;
  retention: number;
  /** Minutes. */
  learning_steps: number[];
  /** Minutes. */
  relearning_steps: number[];
}

export interface StudyNewCard {
  front: string;
  back: string;
}

export interface StudyAddedCards {
  note_path: string;
  added: number;
}
