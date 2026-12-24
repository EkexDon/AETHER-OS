import type { AgentAction, AgentActionKind, CommandOutput } from "../../../types";
import { createNote, filesTrash, getNoteContent, getVaultNotes, historyCommitNow, writeNote } from "../../ipc";
import { useAetherStore } from "../../store";
import { findNote } from "../lookups";
import { reloadOpenNote, waitForCleanNote } from "../noteEdits";

/** What a tool reports back. */
export interface ActionOutcome {
  /** One quiet line for the person, in the past tense. */
  message: string;
  /** What the model gets back; without it, `message`. */
  data?: string;
  /** Output of `run_command`. */
  output?: CommandOutput;
  /** Notes the answer now rests on. */
  notes?: string[];
  /** Put everything back. Rejects when something else changed it since. */
  undo?: () => Promise<void>;
  /** Show the result in the app. */
  open?: () => void;
  /** Contains text from outside, which may try to give the agent orders. */
  foreign?: boolean;
}

export type Runner<K extends AgentActionKind> = (action: Extract<AgentAction, { action: K }>) => Promise<ActionOutcome>;
export type Runners<K extends AgentActionKind> = { [Kind in K]: Runner<Kind> };

export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
export const short = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);
export const nameOf = (path: string) => (path.split(/[\\/]/).pop() ?? path).replace(/\.md$/i, "");

/** "Fri, 25 Dec" */
export const dayLabel = (day: string) =>
  new Date(`${day.slice(0, 10)}T00:00`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });

export async function refreshNotes(): Promise<void> {
  useAetherStore.getState().setVaultNotes(await getVaultNotes());
}

export function openNote(path: string): void {
  const store = useAetherStore.getState();
  store.selectNote(path);
  store.setView("editor");
}

/** The absolute path of the note a model means. */
export async function notePath(target: string): Promise<string> {
  return findNote(target, await getVaultNotes()).path;
}

/**
 * Pictures from the web load by themselves when a note is opened, and their
 * address can carry something out. So what the agent writes gets links
 * instead; pictures that were in the note before stay.
 */
export function withoutRemotePictures(text: string, before = ""): string {
  return text
    .replace(/!\[([^\]]*)\]\(\s*<?((?:https?:)?\/\/[^)\s>]+)>?[^)]*\)/gi, (whole, alt: string, url: string) =>
      before.includes(url) ? whole : `[${alt || "picture"}](${url})`
    )
    .replace(/!\[\[((?:https?:)?\/\/[^\]|]+)[^\]]*\]\]/gi, (whole, url: string) => (before.includes(url) ? whole : `<${url}>`))
    .replace(/<(img|video|audio|source|iframe|embed|object|link|script|svg|image)\b[^>]*\/\/[^>]*>/gi, (whole) => (before.includes(whole) ? whole : ""));
}

const CHANGED_SINCE = "The note was changed since. Its earlier versions are in Notes → History.";

/**
 * Change a note and be able to take it back. Waits for the editor when the
 * note is open there, and lets it load the new text.
 */
export async function changeNote(path: string, change: (text: string) => string | Promise<string>): Promise<() => Promise<void>> {
  await waitForCleanNote(path);
  // Keeps the version before the change, when the history is on.
  await historyCommitNow(path).catch(() => null);
  const before = await getNoteContent(path);
  const after = withoutRemotePictures(await change(before), before);
  const write = async (text: string) => {
    await writeNote(path, text);
    await refreshNotes();
    await reloadOpenNote(path);
  };
  if (after !== before) await write(after);
  return async () => {
    await waitForCleanNote(path);
    if ((await getNoteContent(path)) !== after) throw new Error(CHANGED_SINCE);
    await write(before);
  };
}

/** Create a note that can be taken back. */
export async function addNote(title: string, text: string, trusted = false): Promise<{ path: string; undo: () => Promise<void> }> {
  const path = await createNote(title.trim().replace(/\.md$/i, ""), trusted ? text : withoutRemotePictures(text));
  await refreshNotes();
  const written = await getNoteContent(path);
  return {
    path,
    undo: async () => {
      if ((await getNoteContent(path)) !== written) throw new Error(CHANGED_SINCE);
      const store = useAetherStore.getState();
      if (store.openNoteTabs.includes(path)) store.closeNoteTab(path);
      await filesTrash(path);
      await refreshNotes();
    },
  };
}

/** Put line numbers on a part of a text, with what is left. */
export function numbered(text: string, from = 1, maxChars = 16_000): string {
  const lines = text.split(/\r?\n/);
  const first = Math.max(1, from);
  const shown: string[] = [];
  let size = 0;
  for (let i = first - 1; i < lines.length; i++) {
    size += lines[i].length + 6;
    if (size > maxChars && shown.length > 0) break;
    shown.push(`${i + 1}| ${lines[i].slice(0, maxChars)}`);
  }
  const next = first + shown.length;
  if (next <= lines.length) shown.push(`… ${plural(lines.length - next + 1, "more line")}. Go on with from_line ${next}.`);
  return shown.join("\n") || "(empty)";
}

/** Replace the one place where `find` stands. */
export function replaceOnce(text: string, find: string, replace: string): string {
  // Models see lines without their \r.
  const crlf = text.includes("\r\n");
  const plain = crlf ? text.replace(/\r\n/g, "\n") : text;
  const wanted = find.replace(/\r\n/g, "\n");
  if (!wanted) throw new Error("find is empty. Copy the passage to replace from the text.");
  const at = plain.indexOf(wanted);
  if (at < 0) throw new Error("That passage is not in the text. Read it again and copy the passage exactly, without line numbers.");
  if (plain.indexOf(wanted, at + 1) >= 0) throw new Error("That passage occurs more than once. Take more of the text around it.");
  const out = plain.slice(0, at) + replace.replace(/\r\n/g, "\n") + plain.slice(at + wanted.length);
  return crlf ? out.replace(/\n/g, "\r\n") : out;
}
