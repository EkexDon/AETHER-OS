/** Study commands (`src-tauri/src/commands/study_commands.rs`). */
import type {
  StudyAddedCards,
  StudyCard,
  StudyNewCard,
  StudyOverview,
  StudyQueue,
  StudyRating,
  StudySettingsData,
} from "../../types/study";
import { call } from "./core";

/** Decks, today's counts, streak, forecast and heatmap. */
export const getStudyOverview = () => call<StudyOverview>("cmd_study_overview");

/** Cards to study now; the first one is next. */
export const getStudyQueue = (deck: string | null) => call<StudyQueue>("cmd_study_queue", { deck });

/** All cards of a deck (or of every deck). */
export const browseStudyCards = (deck: string | null) => call<StudyCard[]>("cmd_study_browse", { deck });

/** Record an answer. */
export const rateStudyCard = (id: string, rating: StudyRating) => call<unknown>("cmd_study_rate", { id, rating });

/** Undo today's last answer; resolves with the card id, or null. */
export const undoStudyRating = () => call<string | null>("cmd_study_undo");

export const suspendStudyCard = (id: string, suspended: boolean) =>
  call<void>("cmd_study_suspend", { id, suspended });

export const getStudySettings = () => call<StudySettingsData>("cmd_study_get_settings");

export const setStudySettings = (settings: StudySettingsData) =>
  call<StudySettingsData>("cmd_study_set_settings", { settings });

/** Append one card to a note, or to `Flashcards.md` when `notePath` is null. */
export const addStudyCard = (notePath: string | null, front: string, back: string) =>
  call<StudyAddedCards>("cmd_study_add_card", { notePath, front, back });

/** Append several cards in one write. */
export const addStudyCards = (notePath: string | null, cards: StudyNewCard[]) =>
  call<StudyAddedCards>("cmd_study_add_cards", { notePath, cards });
