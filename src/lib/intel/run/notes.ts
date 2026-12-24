import {
  addStudyCards,
  agentClipUrl,
  executeAgentAction,
  filesRestore,
  getNoteContent,
  getVaultPrefs,
  intelDeleteNote,
  intelMoveNote,
  listTemplates,
  readTemplate,
} from "../../ipc";
import { buildClipNote, clipNoteName, htmlToMarkdown } from "../../clipper";
import { applyRemap } from "../../files/actions";
import { isDailyNote } from "../../home/daily";
import { useAetherStore } from "../../store";
import { renderTemplate } from "../../templates/render";
import { currentPage } from "../../webPage";
import { readNote, searchNotes } from "../lookups";
import { reloadOpenNote, waitForCleanNote } from "../noteEdits";
import { addNote, changeNote, nameOf, notePath, openNote, plural, refreshNotes, replaceOnce, short, withoutRemotePictures, type Runners } from "./common";

const MAX_PAGE_CHARS = 14_000;

async function fetchPage(url: string) {
  const result = await agentClipUrl(url);
  if (result.kind !== "clipped_page") throw new Error("The page could not be read.");
  return result.path;
}

export const noteTools: Runners<
  | "search_notes"
  | "read_note"
  | "read_page"
  | "create_note"
  | "append_note"
  | "append_daily"
  | "edit_note"
  | "rewrite_note"
  | "move_note"
  | "delete_note"
  | "new_from_template"
  | "make_flashcards"
  | "clip_url"
> = {
  search_notes: (action) => searchNotes(action, useAetherStore.getState().vaultPath),
  read_note: (action) => readNote(action, useAetherStore.getState().vaultPath),

  read_page: async ({ url }) => {
    const address = url?.trim() || currentPage()?.url;
    if (!address) throw new Error("No page is open in the browser. Ask for the address.");
    const page = await fetchPage(address);
    const text = htmlToMarkdown(page.content_html);
    const rest = text.length > MAX_PAGE_CHARS ? `\n… ${text.length - MAX_PAGE_CHARS} more characters` : "";
    return {
      message: `Read “${short(page.title || address, 60)}”`,
      data: `${page.title}\n${page.url}\n\n${text.slice(0, MAX_PAGE_CHARS)}${rest}`,
      foreign: true,
    };
  },

  create_note: async ({ title, content }) => {
    const { path, undo } = await addNote(title, content);
    return { message: `Created the note “${nameOf(path)}”`, data: `Created ${path}`, undo, open: () => openNote(path) };
  },

  append_note: async (action) => {
    const path = await notePath(action.path);
    const undo = await changeNote(path, (text) => `${text}${text && !text.endsWith("\n") ? "\n" : ""}${action.content}\n`);
    return { message: `Added to “${nameOf(path)}”`, undo, open: () => openNote(path) };
  },

  append_daily: async (action) => {
    const store = useAetherStore.getState();
    const prefs = await getVaultPrefs().catch(() => null);
    const isToday = (path: string) => isDailyNote(path, new Date(), prefs);
    const existing = store.vaultNotes.find((n) => isToday(n.path))?.path ?? null;
    if (existing) await waitForCleanNote(existing);
    const before = existing ? await getNoteContent(existing) : null;
    await executeAgentAction({ ...action, content: withoutRemotePictures(action.content) });
    await refreshNotes();
    if (existing) await reloadOpenNote(existing);
    const path = existing ?? useAetherStore.getState().vaultNotes.find((n) => isToday(n.path))?.path;
    if (!path) return { message: "Added to today’s note" };
    const after = await getNoteContent(path);
    return {
      message: "Added to today’s note",
      open: () => openNote(path),
      undo:
        before === null
          ? undefined
          : async () => {
              await changeNote(path, (now) => {
                if (now !== after) throw new Error("Today’s note was changed since.");
                return before;
              });
            },
    };
  },

  edit_note: async (action) => {
    const path = await notePath(action.path);
    const undo = await changeNote(path, (text) => replaceOnce(text, action.find, action.replace));
    return { message: `Changed “${nameOf(path)}”`, undo, open: () => openNote(path) };
  },

  rewrite_note: async (action) => {
    const path = await notePath(action.path);
    if (!action.content.trim()) throw new Error("The new text is empty. To remove a note use delete_note.");
    const undo = await changeNote(path, () => (action.content.endsWith("\n") ? action.content : `${action.content}\n`));
    return { message: `Rewrote “${nameOf(path)}”`, undo, open: () => openNote(path) };
  },

  move_note: async (action) => {
    const move = async (from: string, to: string) => {
      // Links are rewritten on disk, also in the note that is open right now.
      const selected = useAetherStore.getState().selectedNotePath;
      if (selected) await waitForCleanNote(selected);
      const moved = await intelMoveNote(from, to);
      applyRemap((path) => (path === moved.from ? moved.to : path));
      await refreshNotes();
      if (selected && useAetherStore.getState().selectedNotePath === selected) await reloadOpenNote(selected);
      return moved;
    };
    const moved = await move(await notePath(action.from), action.to);
    const links = moved.updated_links > 0 ? `, ${plural(moved.updated_links, "link")} updated` : "";
    return {
      message: `Moved “${nameOf(moved.from)}” to ${action.to}${links}`,
      data: `Moved to ${moved.to}${links}`,
      open: () => openNote(moved.to),
      undo: async () => {
        await move(moved.to, moved.from);
      },
    };
  },

  delete_note: async (action) => {
    const path = await notePath(action.path);
    await waitForCleanNote(path);
    const trashed = await intelDeleteNote(path);
    const store = useAetherStore.getState();
    if (store.openNoteTabs.includes(path)) store.closeNoteTab(path);
    await refreshNotes();
    return {
      message: `Moved “${nameOf(path)}” to the trash`,
      undo: async () => {
        await filesRestore(trashed.trash_path.split(/[\\/]/).pop() ?? "");
        await refreshNotes();
      },
    };
  },

  new_from_template: async (action) => {
    const templates = await listTemplates();
    const names = templates.map((t) => t.name).join(", ");
    if (!action.template) return { message: "Looked at the templates", data: names || "There are no templates yet." };
    const wanted = action.template.trim().toLowerCase();
    const template =
      templates.find((t) => t.name.toLowerCase() === wanted) ?? templates.find((t) => t.name.toLowerCase().includes(wanted));
    if (!template) throw new Error(`There is no template "${action.template}". Templates: ${names || "none"}.`);
    const title = action.title?.trim() || template.name;
    const { text } = renderTemplate(await readTemplate(template.path), { title: nameOf(title), now: new Date() });
    const { path, undo } = await addNote(title, text, true);
    return {
      message: `Created “${nameOf(path)}” from the template ${template.name}`,
      data: `Created ${path} with this text:\n${text}`,
      undo,
      open: () => openNote(path),
    };
  },

  make_flashcards: async (action) => {
    const path = await notePath(action.path);
    const cards = action.cards.map((c) => ({ front: c.front.trim(), back: c.back.trim() })).filter((c) => c.front && c.back);
    if (cards.length === 0) throw new Error("There is no card with a front and a back.");
    let added = 0;
    const undo = await changeNote(path, async () => {
      added = (await addStudyCards(path, cards)).added;
      return getNoteContent(path);
    });
    return {
      message: `Added ${plural(added, "flashcard")} to “${nameOf(path)}”`,
      undo,
      open: () => useAetherStore.getState().setView("study"),
    };
  },

  clip_url: async ({ url }) => {
    const page = await fetchPage(url);
    const now = new Date();
    const { path, undo } = await addNote(`clips/${clipNoteName(page.title, now)}`, buildClipNote(page, now), true);
    return { message: `Saved the page as “${nameOf(path)}”`, data: `Saved as ${path}`, undo, open: () => openNote(path) };
  },
};
