/** Remove what models wrap around an answer despite being told not to. */

const PREAMBLE =
  /^(?:(?:sure|certainly|of course|okay|ok|absolutely|gerne|natürlich|klar)\b[^\n]{0,100}[:!]|(?:here(?:'s| is| are)|below is|hier (?:ist|sind|kommt))\b[^\n]{0,100}:)[ \t]*\n+/i;
const FENCE = /^(`{3,}|~{3,})[ \t]*(?:markdown|md|text)?[ \t]*\n([\s\S]*?)\n\1$/i;

/** `input` is what was sent: text that already was fenced keeps its fence. */
export function cleanAnswer(raw: string, input = ""): string {
  let text = raw.replace(/\r\n?/g, "\n").replace(/<think>[\s\S]*?<\/think>/g, "").trim();
  const preamble = PREAMBLE.exec(text);
  if (preamble && !input.startsWith(preamble[0].trim()) && text.length > preamble[0].length) {
    text = text.slice(preamble[0].length).trim();
  }
  const fence = FENCE.exec(text);
  if (fence && !/^\s*(```|~~~)/.test(input)) text = fence[2].replace(/^\n+|\s+$/g, "");
  return text;
}
