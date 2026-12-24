/**
 * Mock handlers for `commands/ai_commands.rs`: indexing (≈1.5 s), ranked
 * fake semantic search, and a fake LLM that streams a plausible Markdown
 * answer word by word over `llm-stream-chunk` (~30 ms per chunk). Some
 * answers carry an ```action block so the agent-action UI can be exercised.
 */
import type { AgentReply, AgentStep, IndexingResult, SystemHealth } from "../../types";
import { firstSentence } from "./markdown";
import {
  argNumber,
  argOptString,
  argString,
  argStringArray,
  mockEvents,
  registerReset,
  sleep,
  type MockHandlerMap,
} from "./runtime";
import { mockVault } from "./vaultStore";
import { MOCK_PROJECTS_ROOT } from "./fixtures/workspace";

/** Event name used by the real backend for streamed tokens. */
export const STREAM_EVENT = "llm-stream-chunk";
/** Delay between streamed chunks. */
export const STREAM_CHUNK_MS = 30;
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
  turns: number;
  embeddingModel: string;
}

const seedState = (): AiState => ({ openRouterKey: null, claudeKey: null, turns: 0, embeddingModel: DEFAULT_MOCK_EMBEDDING_MODEL });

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

/** Split text into stream chunks: one word plus its trailing whitespace. */
export function chunkText(text: string): string[] {
  return text.match(/\s*\S+\s*/g) ?? [];
}

let streaming: { cancelled: boolean } | null = null;

/** Emit `text` over `llm-stream-chunk` until done or `cmd_agent_cancel`. */
export async function streamText(text: string, contextNotes: string[] = [], chunkMs = STREAM_CHUNK_MS): Promise<AgentReply> {
  const stream = { cancelled: false };
  streaming = stream;
  let sent = "";
  try {
    for (const chunk of chunkText(text)) {
      await sleep(chunkMs);
      if (stream.cancelled) break;
      sent += chunk;
      mockEvents.emit(STREAM_EVENT, chunk);
    }
  } finally {
    if (streaming === stream) streaming = null;
  }
  return { text: sent, context_notes: contextNotes, cancelled: stream.cancelled };
}

/** The answer after a tool step: the results, in prose. */
export function composeFollowUp(prompt: string, steps: AgentStep[]): string {
  const german = GERMAN_HINT.test(prompt);
  const results = steps[steps.length - 1]?.results ?? "";
  const rows = results
    .split("\n")
    .filter((line) => line.startsWith("- "))
    .map((line) => line.replace(/^- (\[(board|note)\] )?((task_id|id)=\S+ )?/, "- "));
  if (rows.length > 0) return `${german ? "Das habe ich gefunden:" : "Here is what I found:"}\n\n${rows.slice(0, 8).join("\n")}`;
  if (/^run_command /m.test(results)) {
    return german ? "Der Befehl ist durchgelaufen. Die Ausgabe steht unten." : "The command has finished. Its output is below.";
  }
  if (/→ Failed/.test(results)) return german ? "Das hat leider nicht geklappt." : "That did not work, sorry.";
  return german ? "Dazu habe ich nichts gefunden." : "I found nothing about that.";
}

const GERMAN_HINT = /\b(und|ich|der|die|das|ist|wie|was|bitte|nicht|mit|meine?|heute|zusammen|fasse|welche|warum|kannst)\b/i;

interface ContextNote {
  name: string;
  path: string;
  content: string;
}

type ActionKind = "append_daily" | "add_memory_fact" | "create_note" | "run_command" | "delete_note" | "move_note" | null;

/** Decide whether this answer carries an agent action. Explicit intents
 *  always do (including the ones that need approval: running a command,
 *  deleting or moving a note); otherwise every third turn appends to the
 *  daily note. */
export function pickAction(prompt: string, turn: number): ActionKind {
  const p = prompt.toLowerCase();
  if (/\b(run|execute|führe|starte)\b/.test(p) && (/`[^`]+`/.test(prompt) || /\b(command|befehl|tests?|build)\b/.test(p))) {
    return "run_command";
  }
  if (/\b(delete|remove|trash|lösche|entferne)\b.*\b(note|notiz)\b/.test(p)) return "delete_note";
  if (/\b(move|verschiebe)\b.*\b(note|notiz)\b/.test(p)) return "move_note";
  if (/\b(remember|merk|merke|vergiss nicht)\b/.test(p)) return "add_memory_fact";
  if (/\b(create|new|neue|erstelle)\b.*\b(note|notiz)\b/.test(p)) return "create_note";
  if (/\b(daily|today|heute|todo|log)\b/.test(p)) return "append_daily";
  return turn % 3 === 0 ? "append_daily" : null;
}

function actionBlock(kind: Exclude<ActionKind, null>, prompt: string, german: boolean): string {
  const short = prompt.replace(/\s+/g, " ").trim().slice(0, 90);
  switch (kind) {
    case "add_memory_fact": {
      const fact = short.replace(/^(please\s+)?(remember|merk dir|merke dir|merke)( that| dass)?\s*/i, "");
      const action = { action: "add_memory_fact", fact: fact || short, category: "general" };
      return `${german ? "Das merke ich mir." : "I'll remember that for you."}\n\n\`\`\`action\n${JSON.stringify(action)}\n\`\`\``;
    }
    case "create_note": {
      const title = short.replace(/^.*?\b(note|notiz)\b\s*(about|über|zu)?\s*/i, "").slice(0, 60) || "AETHER idea";
      const action = {
        action: "create_note",
        title: `00-Inbox/${title.replace(/[/:]/g, "-")}`,
        content: `# ${title}\n\nCreated by AETHER from the chat.\n\n- [ ] Flesh this out\n`,
      };
      return `${german ? "Ich lege dafür eine neue Notiz an." : "I'll create a new note for this."}\n\n\`\`\`action\n${JSON.stringify(action)}\n\`\`\``;
    }
    case "run_command": {
      const command = /`([^`]+)`/.exec(prompt)?.[1]?.trim() || "npm test";
      const action = { action: "run_command", command, cwd: `${MOCK_PROJECTS_ROOT}/aether-demo-app` };
      return `${german ? "Ich führe den Befehl im Projekt aus — bitte bestätige ihn." : "I'll run that in the project — please approve it first."}\n\n\`\`\`action\n${JSON.stringify(action)}\n\`\`\``;
    }
    case "delete_note": {
      const action = { action: "delete_note", path: "00-Inbox/Quick Capture.md" };
      return `${german ? "Ich verschiebe die Notiz in den Papierkorb, sobald du zustimmst." : "I'll move that note to the trash once you approve."}\n\n\`\`\`action\n${JSON.stringify(action)}\n\`\`\``;
    }
    case "move_note": {
      const action = { action: "move_note", from: "00-Inbox/Reading List.md", to: "03-Resources/" };
      return `${german ? "Ich verschiebe die Notiz nach 03-Resources." : "I'll move the note to 03-Resources."}\n\n\`\`\`action\n${JSON.stringify(action)}\n\`\`\``;
    }
    case "append_daily": {
      const action = { action: "append_daily", content: `Asked AETHER: "${short}"` };
      return `${german ? "Ich notiere das in deiner Tagesnotiz." : "I'll log this in today's daily note."}\n\n\`\`\`action\n${JSON.stringify(action)}\n\`\`\``;
    }
  }
}

/** Compose a plausible Markdown answer grounded in the given notes. */
export function composeAnswer(
  prompt: string,
  context: ContextNote[],
  turn: number,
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

  const kind = pickAction(prompt, turn);
  if (kind) parts.push(actionBlock(kind, prompt, german));
  return parts.join("\n\n");
}

function contextFor(prompt: string, paths: string[] | null): ContextNote[] {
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
  cmd_agent_query: async (args) => {
    const prompt = argString(args, "prompt");
    const model = argString(args, "model");
    const context = contextFor(prompt, null);
    state.turns += 1;
    await streamText(composeAnswer(prompt, context, state.turns, model), context.map((c) => c.path));
    return context.map((c) => c.path);
  },
  cmd_agent_query_with_notes: async (args) => {
    const prompt = argString(args, "prompt");
    const model = argString(args, "model");
    const notePaths = argStringArray(args, "notePaths");
    const provider = argOptString(args, "provider");
    requireKey(provider);
    state.turns += 1;
    const context = contextFor(prompt, notePaths);
    return streamText(composeAnswer(prompt, context, state.turns, model), context.map((c) => c.path));
  },
  cmd_agent_cancel: () => {
    const running = streaming !== null;
    if (streaming) streaming.cancelled = true;
    return running;
  },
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
