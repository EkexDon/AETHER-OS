import { describe, expect, it } from "vitest";
import { modelLabel, providerReady } from "./aiProviders";

describe("AI providers", () => {
  it("names Claude models the way people know them", () => {
    expect(modelLabel("claude-opus-5-6")).toBe("Claude Opus 5.6");
    expect(modelLabel("claude-fable-5")).toBe("Claude Fable 5");
    expect(modelLabel("claude-opus-4-5-20251101")).toBe("Claude Opus 4.5");
    expect(modelLabel("claude-sonnet-4-20250514")).toBe("Claude Sonnet 4");
    for (const other of ["anthropic/claude-sonnet-4", "gemma2:2b", "claude-3-5-sonnet-20241022"]) expect(modelLabel(other)).toBe(other);
  });

  it("knows who can answer", () => {
    const health = { ollama_online: false, claude_configured: true, openrouter_configured: false, vault_connected: true };
    expect(providerReady("claude", health)).toBe(true);
    expect(providerReady("ollama", health)).toBe(false);
    expect(providerReady("openrouter", health)).toBe(false);
    expect(providerReady("claude", null)).toBe(false);
  });
});
