/**
 * Fake one-shot completions for `cmd_intel_complete`. Features register a
 * responder keyed by a marker that appears in their system prompt, so the
 * browser preview returns something plausible per feature. Without a match
 * the text comes back tidied (trimmed, single spaces).
 */
export type MockCompletionResponder = (user: string, system: string) => string;

const responders = new Map<string, MockCompletionResponder>();

/** Answer prompts whose system text contains `marker` with `respond`. */
export function registerMockCompletion(marker: string, respond: MockCompletionResponder): void {
  responders.set(marker, respond);
}

/** Compose the fake answer for one request. */
export function mockComplete(system: string, user: string): string {
  for (const [marker, respond] of responders) {
    if (system.includes(marker)) return respond(user, system);
  }
  return user.replace(/[ \t]+/g, " ").trim();
}
