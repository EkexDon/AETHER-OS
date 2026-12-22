/** AI card generation: the prompt and a tolerant parser for the answer. */
import type { StudyNewCard } from "../../types/study";

/** Notes longer than this are cut before they are sent to the model. */
export const MAX_NOTE_CHARS = 12_000;
/** Upper bound for the cards taken from one answer. */
export const MAX_GENERATED = 40;

export const GENERATE_SYSTEM_PROMPT = [
  "You are the flashcard generator of a note-taking app.",
  "Write clear, atomic question and answer cards about the note you are given, in the note's language.",
  "One fact per card. Questions must make sense without seeing the note. Do not invent facts.",
  'Reply with only a JSON array: [{"front": "question", "back": "answer"}]',
].join("\n");

/** The user message, cut at a character (not code unit) boundary. */
export function generatePrompt(noteName: string, content: string): { user: string; truncated: boolean } {
  const chars = [...content];
  const truncated = chars.length > MAX_NOTE_CHARS;
  const body = truncated ? chars.slice(0, MAX_NOTE_CHARS).join("") : content;
  return { user: `Note: ${noteName}\n\n${body}`, truncated };
}

const FRONT_KEYS = ["front", "question", "q"];
const BACK_KEYS = ["back", "answer", "a"];

function pick(record: Record<string, unknown>, keys: string[]): string {
  for (const [key, value] of Object.entries(record)) {
    if (keys.includes(key.toLowerCase()) && (typeof value === "string" || typeof value === "number")) {
      return String(value).trim();
    }
  }
  return "";
}

function fromValue(value: unknown): StudyNewCard[] {
  if (Array.isArray(value)) return value.flatMap(fromValue);
  if (!value || typeof value !== "object") return [];
  const record = value as Record<string, unknown>;
  const front = pick(record, FRONT_KEYS);
  const back = pick(record, BACK_KEYS);
  if (front && back) return [{ front, back }];
  return Object.values(record).filter(Array.isArray).flatMap(fromValue);
}

function tryJson(text: string): StudyNewCard[] {
  try {
    return fromValue(JSON.parse(text.replace(/,\s*([\]}])/g, "$1")));
  } catch {
    return [];
  }
}

/** Every complete `{…}` object, so a cut-off array still yields its cards. */
function looseObjects(text: string): StudyNewCard[] {
  return (text.match(/\{[^{}]*\}/g) ?? []).flatMap(tryJson);
}

/** `Q: … / A: …` blocks or `question :: answer` lines. */
function fromLines(text: string): StudyNewCard[] {
  const cards: StudyNewCard[] = [];
  let front = "";
  let back: string[] = [];
  const flush = () => {
    if (front && back.join("").trim()) cards.push({ front, back: back.join("\n").trim() });
    front = "";
    back = [];
  };
  for (const raw of text.split("\n")) {
    const line = raw.replace(/\*\*/g, "").trim();
    const q = /^(?:[-*]\s+|\d+[.)]\s+)?(?:Q|Question|Frage|Front)\s*\d*\s*[:.]\s*(.+)$/i.exec(line);
    const a = /^(?:[-*]\s+)?(?:A|Answer|Antwort|Back)\s*[:.]\s*(.*)$/i.exec(line);
    const inline = /^(?:[-*]\s+|\d+[.)]\s+)?(.+?)\s+::\s+(.+)$/.exec(line);
    if (q) {
      flush();
      front = q[1].trim();
    } else if (a && front) {
      back = [a[1]];
    } else if (inline) {
      flush();
      cards.push({ front: inline[1], back: inline[2] });
    } else if (!line) {
      flush();
    } else if (back.length) {
      back.push(line);
    }
  }
  flush();
  return cards;
}

/** Turn a model answer into cards: JSON (also fenced or wrapped in prose), else text patterns. */
export function parseGenerated(answer: string): StudyNewCard[] {
  const text = answer.replace(/<think>[\s\S]*?<\/think>/gi, "").trim();
  const array = text.slice(text.indexOf("["), text.lastIndexOf("]") + 1);
  let cards = tryJson(text.replace(/^```\w*\s*|\s*```$/g, ""));
  if (!cards.length && array) cards = tryJson(array);
  if (!cards.length) cards = looseObjects(text);
  if (!cards.length) cards = fromLines(text);
  const seen = new Set<string>();
  return cards
    .filter((c) => {
      const key = c.front.toLowerCase();
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(0, MAX_GENERATED);
}
