/**
 * What the person sees right now, so "this note" means something. Shown as
 * chips above the input, where each can be taken out of the conversation.
 */
import { useIdeStore } from "../ideStore";
import { useAetherStore } from "../store";
import { activeNoteEditor } from "../writing/editorBridge";
import { currentPage } from "../webPage";
import { nameOf } from "./run/common";

export type ScreenKind = "selection" | "note" | "file" | "page";

export interface ScreenItem {
  kind: ScreenKind;
  /** For the chip. */
  label: string;
  /** For the model. */
  text: string;
}

const MAX_SELECTION = 6_000;
const MAX_NOTE = 5_000;

function noteItems(): ScreenItem[] {
  const open = activeNoteEditor();
  const path = open?.path ?? useAetherStore.getState().selectedNotePath;
  if (!path) return [];
  const items: ScreenItem[] = [];
  const name = nameOf(path);
  if (open) {
    const { from, to } = open.editor.state.selection;
    const selected = open.editor.state.doc.textBetween(from, to, "\n").trim();
    if (selected) {
      const words = selected.split(/\s+/).length;
      items.push({
        kind: "selection",
        label: words === 1 ? `“${selected.slice(0, 24)}”` : `${words} selected words`,
        text: `Selected in the note “${name}”:\n"""\n${selected.slice(0, MAX_SELECTION)}\n"""`,
      });
    }
    const text = open.markdown();
    const whole = text.length <= MAX_NOTE;
    const how = whole ? "shown whole" : `the first ${MAX_NOTE} of ${text.length} characters, the rest with read_note`;
    items.push({ kind: "note", label: name, text: `Open note: ${path} (${how})\n"""\n${text.slice(0, MAX_NOTE)}\n"""` });
  } else items.push({ kind: "note", label: name, text: `Open note: ${path}` });
  return items;
}

/** What the current view shows. */
export function screenItems(): ScreenItem[] {
  switch (useAetherStore.getState().view) {
    case "editor":
      return noteItems();
    case "ide":
    case "terminal":
    case "projects": {
      const { activePath, rootPath } = useIdeStore.getState();
      if (activePath) return [{ kind: "file", label: activePath.split(/[\\/]/).pop() ?? activePath, text: `Open file: ${activePath}\nIn the project: ${rootPath}` }];
      return rootPath ? [{ kind: "file", label: nameOf(rootPath), text: `Open project: ${rootPath}` }] : [];
    }
    case "browser": {
      const page = currentPage();
      return page ? [{ kind: "page", label: page.title || page.url, text: `Open web page: ${page.title}\n${page.url}` }] : [];
    }
    default:
      return [];
  }
}

const VIEW_NAMES: Partial<Record<string, string>> = {
  dashboard: "Today",
  planner: "the planner",
  focus: "the focus timer",
  editor: "their notes",
  calendar: "the calendar",
  tasks: "the task boards",
  vaulttasks: "the to-dos of their notes",
  study: "their flashcards",
  projects: "their projects",
  ide: "the code editor",
  terminal: "the terminal",
  files: "their files",
  browser: "the browser",
};

/** The same in words for the model, without what the person took out. */
export function describeScreen(items: ScreenItem[]): string {
  const view = VIEW_NAMES[useAetherStore.getState().view];
  return [view ? `They are looking at ${view}.` : "", ...items.map((i) => i.text)].filter(Boolean).join("\n\n");
}
