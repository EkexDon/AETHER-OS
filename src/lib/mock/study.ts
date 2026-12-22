/**
 * Mock handlers for `commands/study_commands.rs`: a self-contained in-memory
 * card store with three decks over demo notes, a simplified scheduler, and a
 * canned AI answer for the card generator. Added cards are appended to the
 * mock vault like the desktop app does.
 */
import type { StudyCard, StudyNewCard, StudyRating, StudySettingsData } from "../../types/study";
import { registerMockCompletion } from "./completion";
import { addDays, argString, localDate, registerReset, type MockArgs, type MockHandlerMap } from "./runtime";
import { mockVault } from "./vaultStore";

const DEFAULTS: StudySettingsData = {
  new_per_day: 15,
  reviews_per_day: 150,
  retention: 0.9,
  learning_steps: [1, 10],
  relearning_steps: [10],
};

type Seed = [deck: string, note: string, front: string, back: string, dueIn: number | null];

const SEEDS: Seed[] = [
  ["rust", "03-Resources/Rust Ownership.md", "What does the borrow checker prevent?", "Data races and use-after-free at compile time.", 0],
  ["rust", "03-Resources/Rust Ownership.md", "When is a value dropped?", "When its owner goes out of scope.", 0],
  ["rust", "03-Resources/Rust Ownership.md", "How many mutable references can exist at once?", "Exactly **one**, with no shared references.", null],
  ["rust", "03-Resources/Rust Ownership.md", "What does `longest` return?", "```rust\nfn longest<'a>(a: &'a str, b: &'a str) -> &'a str\n```\nThe longer of both strings.", null],
  ["local-ai", "03-Resources/Ollama Setup Tutorial.md", "What port does Ollama listen on?", "11434", 0],
  ["local-ai", "03-Resources/Ollama Setup Tutorial.md", "Which model does AETHER-OS use for embeddings?", "nomic-embed-text", 2],
  ["local-ai", "03-Resources/Vector Search Basics.md", "Cosine similarity", "dot(a, b) / (|a| · |b|)", null],
  ["local-ai", "01-Projects/Masterarbeit Literatur.md", "Was ist RAG?", "Ein Sprachmodell bekommt zur Frage passende Dokumente als Kontext.", null],
  ["Zettelkasten Methode", "03-Resources/Zettelkasten Methode.md", "Was ist ein Zettel?", "Eine atomare Notiz mit genau einem Gedanken.", 1],
  ["Zettelkasten Methode", "03-Resources/Zettelkasten Methode.md", "Why link notes?", "Links turn a pile of notes into a network of ideas. See [[Welcome]].", null],
];

interface Stored {
  card: StudyCard;
  /** Days from today; `null` = new. */
  dueIn: number | null;
  /** Timestamp of a pending learning step. */
  learnAt: number | null;
  step: number;
}

let cards: Stored[] = [];
let settings = { ...DEFAULTS };
/** Snapshots for undo, newest last. */
let history: Stored[] = [];
/** Ratings per days-ago. */
let past = new Map<number, number>();

const today = (offset = 0) => localDate(addDays(new Date(), offset));

function makeCard(id: string, deck: string, rel: string, front: string, back: string, line: number): StudyCard {
  const note_path = `${mockVault.root}/${rel}`;
  return {
    id,
    deck,
    front,
    back,
    kind: "basic",
    note_path,
    note_name: rel.split("/").pop()!.replace(/\.md$/, ""),
    line,
    phase: "new",
    due_day: null,
    suspended: false,
    reps: 0,
    lapses: 0,
    intervals: { again: 60, hard: 330, good: 600, easy: 16 * 86_400 },
  };
}

function seed() {
  settings = { ...DEFAULTS };
  history = [];
  past = new Map([1, 2, 3, 4, 6, 8, 9, 13, 15, 16, 22, 30, 31, 45, 60].map((d) => [d, 3 + (d % 11)]));
  cards = SEEDS.map(([deck, rel, front, back, dueIn], i) => {
    const card = makeCard(`mock-${i}`, deck, rel, front, back, 0);
    const content = mockVault.hasFile(card.note_path) ? mockVault.read(card.note_path) : "";
    card.line = Math.max(0, content.split("\n").findIndex((l) => l.includes(front)));
    if (dueIn !== null) {
      card.phase = "review";
      card.reps = 3;
      card.due_day = today(dueIn);
      card.intervals = { again: 600, hard: 3 * 86_400, good: 8 * 86_400, easy: 21 * 86_400 };
    }
    return { card, dueIn, learnAt: null, step: 0 };
  });
}
seed();
registerReset(seed);

function requireVault() {
  if (!mockVault.root) throw new Error("vault error: no vault path configured — choose one in Settings");
}

function find(id: string): Stored {
  const stored = cards.find((s) => s.card.id === id);
  if (!stored) throw new Error("invalid input: this card is no longer in your notes");
  return stored;
}

const isLearning = (s: Stored) => s.card.phase === "learning" || s.card.phase === "relearning";
const newDone = () => history.filter((s) => s.card.phase === "new").length;

/** Learning first, then reviews, then new cards, then pending learning cards. */
function queue(deck: unknown): StudyCard[] {
  const open = cards.filter((s) => !s.card.suspended && (typeof deck !== "string" || s.card.deck === deck));
  const now = Date.now();
  const learning = open.filter(isLearning).sort((a, b) => a.learnAt! - b.learnAt!);
  const reviews = open.filter((s) => s.card.phase === "review" && s.dueIn! <= 0);
  const fresh = open.filter((s) => s.card.phase === "new").slice(0, Math.max(0, settings.new_per_day - newDone()));
  return [
    ...learning.filter((s) => s.learnAt! <= now),
    ...reviews.slice(0, settings.reviews_per_day),
    ...fresh,
    ...learning.filter((s) => s.learnAt! > now),
  ].map((s) => s.card);
}

function overview() {
  requireVault();
  const active = cards.filter((s) => !s.card.suspended);
  const names = [...new Set(cards.map((s) => s.card.deck))].sort();
  const decks = names.map((name) => {
    const all = cards.filter((s) => s.card.deck === name);
    const mine = active.filter((s) => s.card.deck === name);
    return {
      name,
      total: all.length,
      suspended: all.length - mine.length,
      new: mine.filter((s) => s.card.phase === "new").length,
      learning: mine.filter(isLearning).length,
      due: mine.filter((s) => s.card.phase === "review" && s.dueIn! <= 0).length,
    };
  });
  const sum = (key: "new" | "learning" | "due") => decks.reduce((n, d) => n + d[key], 0);
  const newToday = Math.min(sum("new"), Math.max(0, settings.new_per_day - newDone()));
  const count = (ago: number) => (ago === 0 ? history.length : (past.get(ago) ?? 0));
  let streak = 0;
  for (let ago = history.length ? 0 : 1; count(ago) > 0; ago++) streak++;
  return {
    decks,
    total_cards: cards.length,
    new_today: newToday,
    learning: sum("learning"),
    due: sum("due"),
    total_due: newToday + sum("learning") + sum("due"),
    reviews_today: history.length,
    streak,
    forecast: Array.from({ length: 7 }, (_, i) => ({
      day: today(i),
      count: active.filter((s) => (s.dueIn !== null ? Math.max(0, s.dueIn) === i : i === 0 && isLearning(s))).length,
    })),
    heatmap: Array.from({ length: 84 }, (_, i) => ({ day: today(i - 83), count: count(83 - i) })),
  };
}

function rate(id: string, rating: StudyRating) {
  const stored = find(id);
  history.push({ ...stored, card: { ...stored.card } });
  const { card } = stored;
  card.reps++;
  const steps = card.phase === "review" || card.phase === "relearning" ? settings.relearning_steps : settings.learning_steps;
  const graduates =
    rating === "easy" || (card.phase === "review" && rating !== "again") || (rating === "good" && stored.step + 1 >= steps.length);
  if (graduates) {
    const days = Math.max(1, Math.round(card.intervals[rating] / 86_400));
    Object.assign(stored, { dueIn: days, learnAt: null, step: 0 });
    Object.assign(card, { phase: "review", due_day: today(days), intervals: { again: 600, hard: days * 86_400, good: days * 2 * 86_400, easy: days * 4 * 86_400 } });
  } else {
    if (card.phase === "review") card.lapses++;
    stored.step = rating === "again" ? 0 : rating === "good" ? stored.step + 1 : stored.step;
    stored.dueIn = null;
    stored.learnAt = Date.now() + card.intervals[rating] * 1000;
    card.phase = card.phase === "review" || card.phase === "relearning" ? "relearning" : "learning";
    card.due_day = today();
  }
  return card;
}

function add(notePath: unknown, entries: StudyNewCard[]) {
  requireVault();
  const usable = entries.filter((c) => c.front.trim() && c.back.trim());
  if (!usable.length || usable.length !== entries.length) throw new Error("invalid input: a card needs a question and an answer");
  const fallback = `${mockVault.root}/Flashcards.md`;
  const path = typeof notePath === "string" ? notePath : fallback;
  if (typeof notePath === "string" && !mockVault.hasFile(path)) throw new Error(`invalid input: note not found: ${path}`);
  let content = mockVault.hasFile(path) ? mockVault.read(path).replace(/\n+$/, "") : "# Flashcards\n\n#flashcards";
  if (typeof notePath === "string" && !/^## Flashcards$/m.test(content)) content += "\n\n## Flashcards";
  const rel = path.slice(mockVault.root!.length + 1);
  for (const { front, back } of usable) {
    const block = front.includes("\n") || back.includes("\n") ? `${front}\n?\n${back}` : `${front} :: ${back}`;
    const line = content.split("\n").length + 1;
    content += `\n\n${block}`;
    const name = rel.split("/").pop()!.replace(/\.md$/, "");
    cards.push({ card: makeCard(`mock-${cards.length}`, name, rel, front, back, line), dueIn: null, learnAt: null, step: 0 });
  }
  mockVault.write(path, `${content}\n`);
  return { note_path: path, added: usable.length };
}

registerMockCompletion("flashcard generator", (user) => {
  const title = /^Note: (.*)$/m.exec(user)?.[1] ?? "this note";
  return JSON.stringify([
    { front: `What is the main idea of "${title}"?`, back: "The note's central point, stated in one sentence." },
    { front: `Which next step does "${title}" suggest?`, back: "Review it and link it to related notes." },
    { front: `Why is "${title}" worth remembering?`, back: "It connects to work you return to often." },
  ]);
});

export const studyHandlers: MockHandlerMap = {
  cmd_study_overview: () => overview(),
  cmd_study_queue: (args: MockArgs) => {
    requireVault();
    return { cards: queue(args.deck), later: 0 };
  },
  cmd_study_browse: (args) => {
    requireVault();
    return cards.map((s) => s.card).filter((c) => typeof args.deck !== "string" || c.deck === args.deck);
  },
  cmd_study_rate: (args) => rate(argString(args, "id"), argString(args, "rating") as StudyRating),
  cmd_study_undo: () => {
    const before = history.pop();
    if (!before) return null;
    const stored = find(before.card.id);
    Object.assign(stored, before, { card: { ...before.card, suspended: stored.card.suspended } });
    return before.card.id;
  },
  cmd_study_suspend: (args) => {
    find(argString(args, "id")).card.suspended = args.suspended === true;
    return null;
  },
  cmd_study_get_settings: () => ({ ...settings }),
  cmd_study_set_settings: (args) => {
    const next = args.settings as StudySettingsData;
    if (!(next.retention >= 0.8 && next.retention <= 0.97)) throw new Error("invalid input: retention must be between 80 % and 97 %");
    settings = { ...next };
    return { ...settings };
  },
  cmd_study_add_card: (args) => add(args.notePath, [{ front: argString(args, "front"), back: argString(args, "back") }]),
  cmd_study_add_cards: (args) => add(args.notePath, args.cards as StudyNewCard[]),
};
