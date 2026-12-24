/** Agent memory commands (`src-tauri/src/commands/memory_commands.rs`). */
import type { ChatMessageRecord, Conversation, MemoryFact, Routine } from "../../types";
import { call } from "./core";

/** Persist a chat conversation. */
export const saveConversation = (messages: ChatMessageRecord[], contextNotes: string[]) =>
  call<Conversation>("cmd_save_conversation", { messages, contextNotes });
/** Most recent conversations, newest first (default limit 20). */
export const getRecentConversations = (limit?: number) =>
  call<Conversation[]>("cmd_get_recent_conversations", { limit });
/** Delete a conversation by id. */
export const deleteConversation = (id: string) => call<void>("cmd_delete_conversation", { id });
/** Remember something; returns all facts, the new one last. */
export const saveMemoryFact = (fact: string, category: string, until: string | null = null) =>
  call<MemoryFact[]>("cmd_save_memory_fact", { fact, category, until });
/** All remembered facts, oldest first. */
export const getMemoryFacts = () => call<MemoryFact[]>("cmd_get_memory_facts");
/** Say a fact in new words; returns how it was. */
export const updateMemoryFact = (id: string, fact: string) => call<MemoryFact>("cmd_update_memory_fact", { id, fact });
/** Forget a fact; returns it. */
export const deleteMemoryFact = (id: string) => call<MemoryFact>("cmd_delete_memory_fact", { id });

export const listRoutines = () => call<Routine[]>("cmd_list_routines");
/** Add a routine (empty id) or change one. */
export const saveRoutine = (routine: Routine) => call<Routine>("cmd_save_routine", { routine });
export const removeRoutine = (id: string) => call<Routine>("cmd_remove_routine", { id });
