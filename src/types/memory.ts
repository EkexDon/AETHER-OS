/** Agent memory types — mirror `engine/memory_store.rs`. */

/** One chat message as persisted in a conversation. */
export interface ChatMessageRecord {
  role: string;
  content: string;
}

/** A saved chat conversation. */
export interface Conversation {
  id: string;
  /** Seconds since the Unix epoch. */
  timestamp: number;
  messages: ChatMessageRecord[];
  context_notes: string[];
  summary: string;
}

/** A long-term fact the agent remembers about the user. */
export interface MemoryFact {
  id: string;
  fact: string;
  /** `instruction` for standing instructions. */
  category: string;
  /** Seconds since the Unix epoch. */
  created_at: number;
  /** Last day (`YYYY-MM-DD`) it holds. */
  until?: string | null;
}

/** What came of the last run of a routine. */
export interface RoutineResult {
  /** RFC 3339. */
  at: string;
  text: string;
  failed: boolean;
  seen: boolean;
}

/** Something the agent does by itself at a set time (`engine/routines.rs`). */
export interface Routine {
  /** Empty for a new one. */
  id: string;
  name: string;
  /** What to do, in words. */
  ask: string;
  /** `HH:MM`, local time. */
  time: string;
  /** 1 = Monday … 7 = Sunday; empty = every day. */
  days: number[];
  /** The result is also appended to this note. */
  note: string | null;
  enabled: boolean;
  /** Day it ran last. */
  last_day: string | null;
  result: RoutineResult | null;
}
