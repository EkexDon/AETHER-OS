import {
  deleteMemoryFact,
  getMemoryFacts,
  getRecentConversations,
  listRoutines,
  removeRoutine,
  saveMemoryFact,
  saveRoutine,
  searchQuery,
  updateMemoryFact,
} from "../../ipc";
import { decodeEntities } from "../../search/highlight";
import { useShellStore } from "../../../shell/shellStore";
import { dayOf } from "../eventTimes";
import { describeDays, routinesChanged } from "../routines";
import { conversationTitle } from "../summary";
import { short, type Runners } from "./common";

/** Category of standing instructions (`INSTRUCTION` in `memory_store.rs`). */
export const INSTRUCTION = "instruction";

const showAgentSettings = () => useShellStore.getState().openSettings("intel");

async function remember(fact: string, category: string, until: string | null) {
  const facts = await saveMemoryFact(fact, category, until);
  const saved = facts[facts.length - 1];
  return {
    data: `Kept with id=${saved.id}`,
    open: showAgentSettings,
    undo: async () => {
      await deleteMemoryFact(saved.id);
    },
  };
}

export const personTools: Runners<
  "search_chats" | "add_memory_fact" | "update_memory" | "add_instruction" | "set_routine" | "remove_routine"
> = {
  search_chats: async (action) => {
    const hits = await searchQuery(action.query, { kinds: ["conversation"], limit: 6 });
    const rows = hits.map((h) => {
      const text = decodeEntities(h.snippet_html.replace(/<\/?mark>/g, "")).replace(/\s+/g, " ").trim();
      return `- ${dayOf(new Date(h.updated_at * 1000))} “${conversationTitle(h.title)}”: ${text}`;
    });
    if (rows.length > 0) return { message: `Looked for “${action.query}” in earlier conversations`, data: rows.join("\n") };
    const recent = await getRecentConversations(10);
    return {
      message: `Found nothing about “${action.query}” in earlier conversations`,
      data: `Nothing matches. The latest conversations: ${recent.map((c) => conversationTitle(c.summary)).join("; ") || "none"}`,
    };
  },

  add_memory_fact: async (action) => ({
    message: `Remembered: ${short(action.fact, 120)}`,
    ...(await remember(action.fact, action.category ?? "general", action.until ?? null)),
  }),

  add_instruction: async (action) => ({
    message: `From now on: ${short(action.text, 120)}`,
    ...(await remember(action.text, INSTRUCTION, null)),
  }),

  update_memory: async (action) => {
    const text = action.text?.trim();
    if (!text) {
      const gone = await deleteMemoryFact(action.id);
      return {
        message: `Forgot: ${short(gone.fact, 120)}`,
        undo: async () => {
          await saveMemoryFact(gone.fact, gone.category, gone.until ?? null);
        },
      };
    }
    const before = await updateMemoryFact(action.id, text);
    return {
      message: `Remembered instead: ${short(text, 120)}`,
      open: showAgentSettings,
      undo: async () => {
        const now = (await getMemoryFacts()).find((f) => f.id === action.id);
        if (now?.fact !== text) throw new Error("This was changed since.");
        await updateMemoryFact(action.id, before.fact);
      },
    };
  },

  set_routine: async (action) => {
    const old = action.id ? (await listRoutines()).find((r) => r.id === action.id) : undefined;
    if (action.id && !old) throw new Error(`There is no routine with the id ${action.id}.`);
    const routine = await saveRoutine({
      id: old?.id ?? "",
      name: action.name,
      ask: action.ask,
      time: action.time,
      days: action.days ?? [],
      note: action.note ?? null,
      enabled: true,
      last_day: old?.last_day ?? null,
      result: old?.result ?? null,
    });
    routinesChanged();
    return {
      message: `${old ? "Changed" : "Set up"} “${routine.name}” · ${describeDays(routine.days)} at ${routine.time}`,
      data: `Saved with id=${routine.id}. It runs while the app is open, otherwise at the next start on the same day. The result appears on Today.`,
      open: showAgentSettings,
      undo: async () => {
        if (old) await saveRoutine(old);
        else await removeRoutine(routine.id);
        routinesChanged();
      },
    };
  },

  remove_routine: async (action) => {
    const gone = await removeRoutine(action.id);
    routinesChanged();
    return {
      message: `Removed the routine “${gone.name}”`,
      undo: async () => {
        await saveRoutine({ ...gone, id: "" });
        routinesChanged();
      },
    };
  },
};
