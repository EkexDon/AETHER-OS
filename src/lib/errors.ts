/**
 * Display prefixes of every `AetherError` variant (`engine/error.rs`); a
 * parity test fails when Rust gains a category that is missing here.
 */
export const ERROR_CATEGORIES = [
  "invalid input",
  "vault error",
  "I/O error",
  "database error",
  "network error",
  "sync error",
  "crypto error",
  "AI engine error",
  "vector engine error",
] as const;

const CATEGORY_PREFIX = new RegExp(
  `^(?:${ERROR_CATEGORIES.map((c) => c.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&")).join("|")}): `,
  "i"
);

/**
 * Remove the Rust error category prefix and capitalise
 * (`crypto error: wrong passphrase` → `Wrong passphrase`). Knows every
 * `AetherError` category ({@link ERROR_CATEGORIES}). A doubled prefix
 * (`invalid input: invalid input: x`) is stripped once per layer.
 */
export function humanizeError(message: string): string {
  let stripped = message.trim();
  for (let i = 0; i < 3 && CATEGORY_PREFIX.test(stripped); i++) stripped = stripped.replace(CATEGORY_PREFIX, "").trim();
  if (!stripped) return message;
  // The app calls the vault what it is: the folder with the notes.
  const text = stripped.replace(/\b(the|your|this) vault\b(?! index)/gi, "$1 notes folder").replace(/\bno vault\b/gi, "No notes folder");
  return text.charAt(0).toUpperCase() + text.slice(1);
}
