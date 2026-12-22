/**
 * A small calculator: reads an expression the way it is written on paper.
 * Nothing is evaluated as code.
 */

const FUNCTIONS: Record<string, (x: number) => number> = {
  sqrt: Math.sqrt,
  cbrt: Math.cbrt,
  sin: Math.sin,
  cos: Math.cos,
  tan: Math.tan,
  asin: Math.asin,
  acos: Math.acos,
  atan: Math.atan,
  ln: Math.log,
  log: Math.log10,
  log2: Math.log2,
  exp: Math.exp,
  abs: Math.abs,
  round: Math.round,
  floor: Math.floor,
  ceil: Math.ceil,
};
const CONSTANTS: Record<string, number> = { pi: Math.PI, π: Math.PI, e: Math.E, tau: 2 * Math.PI };

type Token = { type: "number"; value: number } | { type: "name"; value: string } | { type: "op"; value: string };

function tokens(text: string): Token[] | null {
  const out: Token[] = [];
  const pattern = /\s*(?:(0x[\da-f]+|0b[01]+|0o[0-7]+)|((?:\d+(?:[.,]\d*)?|[.,]\d+)(?:e[+-]?\d+)?)|([a-zπ][a-z0-9]*)|(\*\*|[-+*/^%()!×÷·−]))/iy;
  let at = 0;
  while (at < text.length) {
    if (!text.slice(at).trim()) break;
    pattern.lastIndex = at;
    const m = pattern.exec(text);
    if (!m) return null;
    at = pattern.lastIndex;
    if (m[1]) out.push({ type: "number", value: Number(m[1].toLowerCase()) });
    else if (m[2]) out.push({ type: "number", value: Number(m[2].replace(",", ".")) });
    else if (m[3]) out.push({ type: "name", value: m[3].toLowerCase() });
    else {
      const op = { "×": "*", "·": "*", "÷": "/", "−": "-", "**": "^" }[m[4]] ?? m[4];
      out.push({ type: "op", value: op });
    }
  }
  return out;
}

/** The value of an expression; `null` when it is not (yet) one. */
export function calculate(text: string): number | null {
  const list = tokens(text);
  if (!list || list.length === 0) return null;
  let at = 0;
  const isOp = (value: string) => list[at]?.type === "op" && list[at].value === value;
  const take = (value: string) => isOp(value) && (at++, true);
  const fail = (): never => {
    throw new Error("not an expression");
  };

  const sum = (): number => {
    let value = product();
    for (;;) {
      if (take("+")) value += percentOf(value);
      else if (take("-")) value -= percentOf(value);
      else return value;
    }
  };
  /** `200 + 10%` adds ten percent of 200, as people mean it. */
  const percentOf = (base: number): number => {
    const start = at;
    const value = product();
    const last = list[at - 1];
    const plain = at - start === 2 && last?.type === "op" && last.value === "%";
    return plain ? base * value : value;
  };
  const product = (): number => {
    let value = unary();
    for (;;) {
      if (take("*")) value *= unary();
      else if (take("/")) value /= unary();
      // `17 % 5` with something after it is the remainder.
      else if (isOp("%") && startsValue(at + 1)) {
        at++;
        value %= unary();
      }
      // `2pi`, `3(4+1)`
      else if (list[at]?.type === "name" || isOp("(")) value *= unary();
      else return value;
    }
  };
  const startsValue = (i: number) => {
    const t = list[i];
    return !!t && (t.type !== "op" || t.value === "(");
  };
  const unary = (): number => {
    if (take("-")) return -unary();
    if (take("+")) return unary();
    return power();
  };
  const power = (): number => {
    const base = postfix();
    return take("^") ? base ** unary() : base;
  };
  const postfix = (): number => {
    let value = primary();
    for (;;) {
      if (take("!")) value = factorial(value);
      else if (isOp("%") && !startsValue(at + 1)) {
        at++;
        value /= 100;
      } else return value;
    }
  };
  const primary = (): number => {
    const token = list[at++];
    if (!token) return fail();
    if (token.type === "number") return token.value;
    if (token.type === "name") {
      if (token.value in CONSTANTS) return CONSTANTS[token.value];
      const fn = Object.prototype.hasOwnProperty.call(FUNCTIONS, token.value) ? FUNCTIONS[token.value] : undefined;
      if (!fn) return fail();
      if (take("(")) {
        const value = sum();
        if (!take(")") && at < list.length) return fail();
        return fn(value);
      }
      return fn(unary());
    }
    if (token.value === "(") {
      const value = sum();
      // A missing bracket at the end is forgiven.
      if (!take(")") && at < list.length) return fail();
      return value;
    }
    return fail();
  };

  try {
    const value = sum();
    return at === list.length && !Number.isNaN(value) ? value : null;
  } catch {
    return null;
  }
}

function factorial(n: number): number {
  if (!Number.isInteger(n) || n < 0 || n > 170) return Number.NaN;
  let value = 1;
  for (let i = 2; i <= n; i++) value *= i;
  return value;
}

/** A result as people read it: no binary noise, spaces between thousands. */
export function formatNumber(value: number): string {
  if (!Number.isFinite(value)) return value > 0 ? "∞" : "−∞";
  const rounded = Number(value.toPrecision(12));
  if (rounded !== 0 && (Math.abs(rounded) >= 1e15 || Math.abs(rounded) < 1e-9)) return String(rounded);
  const [whole, part] = String(Math.abs(rounded)).split(".");
  const grouped = whole.length > 4 ? whole.replace(/\B(?=(\d{3})+$)/g, "\u202f") : whole;
  return `${rounded < 0 ? "−" : ""}${grouped}${part ? `.${part}` : ""}`;
}

/** Whether typed text is meant as a sum, not a search (`2+3`, not `2026-12`). */
export function looksLikeSum(text: string): boolean {
  const t = text.trim();
  if (t.length < 3 || /^\d{4}-\d{1,2}(-\d{1,2})?$/.test(t)) return false;
  return /\d/.test(t) && /[-+*/^%×÷!(]/.test(t.slice(1)) && calculate(t) !== null;
}
