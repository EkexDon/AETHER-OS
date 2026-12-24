/**
 * Mock handlers for `commands/ai_commands.rs`: indexing (≈1.5 s), ranked
 * fake semantic search, keys and models. The fake agent is in `./agent`.
 */
import type { IndexingResult, SystemHealth } from "../../types";
import { firstSentence } from "./markdown";
import {
  argNumber,
  argOptString,
  argString,
  registerReset,
  sleep,
  type MockHandlerMap,
} from "./runtime";
import { mockVault } from "./vaultStore";

/** How long `cmd_index_vault` pretends to embed the vault. */
export const INDEX_DURATION_MS = 1500;

/** Models reported by the fake local Ollama. */
export const MOCK_LOCAL_MODELS = ["qwen2.5:7b", "llama3.2:1b", "gemma2:2b"];
const MOCK_CLOUD_MODELS = [
  "anthropic/claude-3.5-sonnet",
  "openai/gpt-4o-mini",
  "google/gemini-2.0-flash-001",
  "meta-llama/llama-3.1-70b-instruct",
  "mistralai/mistral-small",
];
const MOCK_CLAUDE_MODELS = ["claude-opus-5-6", "claude-sonnet-5-6", "claude-haiku-5-5", "claude-fable-5-2"];
const MISSING_KEY = "OpenRouter API key is missing. Set it in Settings → AI Providers.";
const MISSING_CLAUDE_KEY = "No Claude API key yet. Add it in Settings → Models.";

/** Embedding model until the user picks another one. */
export const DEFAULT_MOCK_EMBEDDING_MODEL = "nomic-embed-text";

interface AiState {
  openRouterKey: string | null;
  claudeKey: string | null;
  embeddingModel: string;
}

const seedState = (): AiState => ({ openRouterKey: null, claudeKey: null, embeddingModel: DEFAULT_MOCK_EMBEDDING_MODEL });

let state: AiState = seedState();
registerReset(() => {
  state = seedState();
});

/** Same rule as `engine::onboarding::validate_model_name`. */
function validModelName(raw: string): string {
  const name = raw.trim();
  if (!/^[A-Za-z0-9][A-Za-z0-9._:/-]{0,199}$/.test(name) || name.includes("..") || name.includes("//")) {
    throw new Error(`invalid input: "${name}" is not a valid Ollama model name`);
  }
  return name;
}

/** Is a question written in German? */
export const GERMAN_HINT = /\b(und|ich|der|die|das|ist|wie|was|bitte|nicht|mit|meine?|heute|zusammen|fasse|welche|warum|kannst)\b/i;

export interface ContextNote {
  name: string;
  path: string;
  content: string;
}

/** Compose a plausible Markdown answer grounded in the given notes. */
export function composeAnswer(
  prompt: string,
  context: ContextNote[],
  model: string
): string {
  const german = GERMAN_HINT.test(prompt);
  const top = context.slice(0, 3);
  const parts: string[] = [];

  if (top.length === 0) {
    parts.push(
      german
        ? `Dazu habe ich in deinen Notizen nichts Passendes gefunden. Allgemein gilt: Zerlege die Frage in kleine Schritte und halte das Ergebnis in einer Notiz fest.`
        : `I couldn't find anything about that in your notes. In general: break the question into small steps and capture the outcome in a note.`
    );
  } else {
    parts.push(
      german
        ? `**Kurz gesagt:** ${firstSentence(top[0].content) || `Die wichtigsten Infos stehen in [[${top[0].name}]].`}`
        : `**Short answer:** ${firstSentence(top[0].content) || `The key details are in [[${top[0].name}]].`}`
    );
    parts.push(german ? "Das steht in deinen Notizen:" : "Here's what your notes say:");
    parts.push(
      top
        .map((n) => `- **[[${n.name}]]** — ${firstSentence(n.content) || (german ? "enthält relevante Details." : "has relevant details.")}`)
        .join("\n")
    );
    const openTasks = top
      .flatMap((n) => n.content.split("\n").filter((l) => /^\s*- \[ \]/.test(l)).map((l) => l.replace(/^\s*- \[ \]\s*/, "")))
      .slice(0, 3);
    if (openTasks.length > 0) {
      parts.push(`### ${german ? "Offene Punkte" : "Open items"}\n${openTasks.map((t, i) => `${i + 1}. ${t}`).join("\n")}`);
    }
  }

  if (/\b(code|rust|typescript|function|funktion|beispiel|example)\b/i.test(prompt)) {
    parts.push(
      "```ts\n// Keep pure logic outside components so it is easy to test\nexport function summarize(notes: string[]): string {\n  return notes.map((n) => n.split(\"\\n\")[0]).join(\"; \");\n}\n```"
    );
  }

  parts.push(german ? `_Antwort von ${model} (Mock-Modus)._` : `_Answered by ${model} (mock mode)._`);

  return parts.join("\n\n");
}

export function contextFor(prompt: string, paths: string[] | null): ContextNote[] {
  const matches = mockVault.search(prompt, 5, paths ?? undefined).filter((m) => m.score > 0.32);
  return matches.map((m) => ({
    path: m.id,
    content: m.text,
    name: m.id.slice(m.id.lastIndexOf("/") + 1).replace(/\.md$/i, ""),
  }));
}

function health(): SystemHealth {
  return {
    ollama_online: true,
    openrouter_configured: state.openRouterKey !== null,
    claude_configured: state.claudeKey !== null,
    vault_connected: mockVault.root !== null,
  };
}

/** A cloud provider answers only with its key. */
export function requireKey(provider: string | null): void {
  if (provider === "openrouter" && state.openRouterKey === null) throw new Error(MISSING_KEY);
  if (provider === "claude" && state.claudeKey === null) throw new Error(MISSING_CLAUDE_KEY);
}

export const aiHandlers: MockHandlerMap = {
  cmd_index_vault: async (): Promise<IndexingResult> => {
    const notes = mockVault.list();
    await sleep(INDEX_DURATION_MS);
    const skipped = notes.filter((n) => mockVault.read(n.path).trim().length < 10).length;
    return { total: notes.length, indexed: notes.length - skipped, skipped };
  },
  cmd_semantic_search: (args) =>
    mockVault.search(argString(args, "query"), Math.min(argNumber(args, "limit"), 100)),
  cmd_set_openrouter_key: (args) => {
    const key = argOptString(args, "key");
    state.openRouterKey = key && key.trim() ? key.trim() : null;
    return state.openRouterKey !== null;
  },
  cmd_list_cloud_models: () => {
    if (state.openRouterKey === null) throw new Error(MISSING_KEY);
    return MOCK_CLOUD_MODELS;
  },
  cmd_set_claude_key: (args) => {
    const key = argOptString(args, "key")?.trim() || null;
    // Same rules as `engine::claude_ai::check_key_form`.
    if (key?.startsWith("sk-or-")) throw new Error("This is an OpenRouter key. Claude needs a key from the Claude Console (it starts with sk-ant-).");
    state.claudeKey = key;
    return key !== null;
  },
  cmd_list_claude_models: () => {
    requireKey("claude");
    return MOCK_CLAUDE_MODELS;
  },
  cmd_list_local_models: () => MOCK_LOCAL_MODELS,
  cmd_get_embedding_model: () => state.embeddingModel,
  cmd_set_embedding_model: (args) => {
    // Like the real backend, a new model invalidates the (fake) vector index.
    state.embeddingModel = validModelName(argString(args, "model"));
    return state.embeddingModel;
  },
  cmd_get_health: () => health(),
};
