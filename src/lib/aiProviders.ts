/** What the interface knows about the three places an answer can come from. */
import type { AiProvider, SystemHealth } from "../types";
import { listClaudeModels, listCloudModels, listLocalModels, setClaudeKey, setOpenRouterKey } from "./ipc";

/** The providers that work with the person's own key. */
export type KeyProvider = Exclude<AiProvider, "ollama">;

export const PROVIDER_NAMES: Record<AiProvider, string> = {
  ollama: "Ollama",
  claude: "Claude",
  openrouter: "OpenRouter",
};

/** Who gets what a model reads; null when it stays on this computer. Ollama runs models called `…-cloud` on its own servers. */
export function sentTo(provider: AiProvider, model: string): string | null {
  if (provider !== "ollama") return PROVIDER_NAMES[provider];
  return /[-:]cloud$/i.test(model.trim()) ? "Ollama’s cloud" : null;
}

export interface KeyProviderInfo {
  /** What a key looks like. */
  placeholder: string;
  /** Where the person makes one. */
  keysUrl: string;
  /** Where questions and notes are sent. */
  host: string;
  saveKey: (key: string | null) => Promise<boolean>;
}

export const KEY_PROVIDERS: Record<KeyProvider, KeyProviderInfo> = {
  claude: {
    placeholder: "sk-ant-…",
    keysUrl: "https://platform.claude.com/keys/api-keys",
    host: "api.anthropic.com",
    saveKey: (key) => setClaudeKey(key),
  },
  openrouter: {
    placeholder: "sk-or-v1-…",
    keysUrl: "https://openrouter.ai/keys",
    host: "openrouter.ai",
    saveKey: (key) => setOpenRouterKey(key),
  },
};

const LIST_MODELS: Record<AiProvider, () => Promise<string[]>> = {
  ollama: () => listLocalModels(),
  claude: () => listClaudeModels(),
  openrouter: () => listCloudModels(),
};

/** The models of a provider: Claude's newest first, the others by name. */
export async function listProviderModels(provider: AiProvider): Promise<string[]> {
  const models = await LIST_MODELS[provider]();
  return provider === "openrouter" ? [...models].sort() : models;
}

/** Ollama runs, or the key is stored. */
export function providerReady(provider: AiProvider, health: SystemHealth | null): boolean {
  if (!health) return false;
  if (provider === "ollama") return health.ollama_online;
  return provider === "claude" ? health.claude_configured : health.openrouter_configured;
}

/** Why a provider cannot answer, in a few words. */
export function providerProblem(provider: AiProvider): string {
  return provider === "ollama" ? "Ollama is not running." : `No ${PROVIDER_NAMES[provider]} key yet.`;
}

/** `claude-opus-5-6` → `Claude Opus 5.6`; every other name stays as it is. */
export function modelLabel(model: string): string {
  const [, line, major, minor] = /^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?:-\d{8})?$/.exec(model) ?? [];
  if (!line) return model;
  return `Claude ${line[0].toUpperCase()}${line.slice(1)} ${major}${minor ? `.${minor}` : ""}`;
}
