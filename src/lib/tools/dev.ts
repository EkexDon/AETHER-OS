/** Text tools for developers. Each takes text and gives text, or says what is wrong. */
export interface DevTool {
  id: string;
  label: string;
  placeholder: string;
  run: (input: string) => string | Promise<string>;
}

const bytes = (text: string) => new TextEncoder().encode(text);
const toBase64 = (data: Uint8Array) => btoa(Array.from(data, (b) => String.fromCharCode(b)).join(""));
const fail = (text: string): never => {
  throw new Error(text);
};

function readBase64(text: string): string {
  const clean = text.replace(/\s+/g, "").replace(/-/g, "+").replace(/_/g, "/");
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(Uint8Array.from(atob(clean), (c) => c.charCodeAt(0)));
  } catch {
    return fail("This is no Base64 text.");
  }
}

function readJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch (e) {
    return fail(e instanceof Error ? e.message : String(e));
  }
}

/** Decimal, `0x`, `0b` and `0o` side by side. */
function bases(text: string): string {
  const t = text.trim().toLowerCase().replace(/[\s_]/g, "");
  let value: bigint;
  try {
    value = BigInt(t);
  } catch {
    return fail("Write a whole number: 255, 0xff, 0b1010 or 0o17.");
  }
  const sign = value < 0n ? "-" : "";
  const abs = value < 0n ? -value : value;
  const bits = abs.toString(2);
  return [
    `Decimal      ${value}`,
    `Hexadecimal  ${sign}0x${abs.toString(16)}`,
    `Binary       ${sign}0b${bits.replace(/\B(?=(\d{4})+$)/g, "_")}`,
    `Octal        ${sign}0o${abs.toString(8)}`,
    `Bits         ${bits.length}`,
  ].join("\n");
}

/** Unix seconds or milliseconds to a date, or a date to Unix time. */
export function readTime(text: string, now = new Date()): string {
  const t = text.trim();
  const date = !t || t === "now" ? now : /^-?\d{1,11}$/.test(t) ? new Date(Number(t) * 1000) : /^-?\d{12,16}$/.test(t) ? new Date(Number(t)) : new Date(t);
  if (Number.isNaN(date.getTime())) return fail("Write a Unix time or a date such as 2026-12-24 18:00.");
  return [
    `Local         ${date.toLocaleString("en-GB", { dateStyle: "full", timeStyle: "medium" })}`,
    `UTC           ${date.toISOString()}`,
    `Unix          ${Math.floor(date.getTime() / 1000)}`,
    `Milliseconds  ${date.getTime()}`,
  ].join("\n");
}

const hash = async (name: string, text: string) =>
  Array.from(new Uint8Array(await crypto.subtle.digest(name, bytes(text))), (b) => b.toString(16).padStart(2, "0")).join("");

export const DEV_TOOLS: DevTool[] = [
  { id: "json", label: "Format JSON", placeholder: '{"paste":["any","JSON"]}', run: (t) => (t.trim() ? JSON.stringify(readJson(t), null, 2) : "") },
  { id: "json-min", label: "Minify JSON", placeholder: '{ "paste": "any JSON" }', run: (t) => (t.trim() ? JSON.stringify(readJson(t)) : "") },
  { id: "b64", label: "To Base64", placeholder: "Text", run: (t) => toBase64(bytes(t)) },
  { id: "unb64", label: "From Base64", placeholder: "SGVsbG8=", run: (t) => (t.trim() ? readBase64(t) : "") },
  { id: "url", label: "Encode for a URL", placeholder: "Text with spaces & signs", run: (t) => encodeURIComponent(t) },
  {
    id: "unurl",
    label: "Decode from a URL",
    placeholder: "Text%20with%20signs",
    run: (t) => {
      try {
        return decodeURIComponent(t.replace(/\+/g, " "));
      } catch {
        return fail("There is a broken % sequence in it.");
      }
    },
  },
  {
    id: "jwt",
    label: "Read a JWT",
    placeholder: "eyJhbGciOi…",
    run: (t) => {
      if (!t.trim()) return "";
      const [head, body] = t.trim().split(".");
      if (!head || !body) return fail("A JWT has three parts with dots between them.");
      return [head, body].map((part) => JSON.stringify(readJson(readBase64(part)), null, 2)).join("\n\n");
    },
  },
  {
    id: "hash",
    label: "SHA hashes",
    placeholder: "Text",
    run: async (t) => {
      const names = ["SHA-1", "SHA-256", "SHA-512"];
      return (await Promise.all(names.map(async (n) => `${n}\n${await hash(n, t)}`))).join("\n\n");
    },
  },
  { id: "bases", label: "Number bases", placeholder: "255, 0xff or 0b1111", run: (t) => (t.trim() ? bases(t) : "") },
  { id: "time", label: "Unix time", placeholder: "1798000000 or 2026-12-24 18:00", run: (t) => readTime(t) },
  {
    id: "uuid",
    label: "New UUIDs",
    placeholder: "How many?",
    run: (t) => Array.from({ length: Math.min(100, Math.max(1, Number.parseInt(t, 10) || 5)) }, () => crypto.randomUUID()).join("\n"),
  },
  {
    id: "count",
    label: "Count text",
    placeholder: "Paste a text",
    run: (t) =>
      [
        `Characters  ${[...t].length}`,
        `Words       ${t.split(/\s+/).filter(Boolean).length}`,
        `Lines       ${t ? t.split("\n").length : 0}`,
        `Bytes       ${bytes(t).length}`,
        `Reading     ${Math.max(1, Math.round(t.split(/\s+/).filter(Boolean).length / 220))} min`,
      ].join("\n"),
  },
];
