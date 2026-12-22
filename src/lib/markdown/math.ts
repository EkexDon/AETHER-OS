/** Formulas in rendered Markdown (answers, previews, project pages). */
import { mathSpanEnd } from "../editor/obsidianSyntax";

/** Fenced blocks and inline code, which stay as they are. */
const CODE = /(^(?:```|~~~)[\s\S]*?^(?:```|~~~)[^\n]*$|`[^`\n]+`)/m;

/**
 * Prepare a text for `remark-math`: models write `\(x\)` and `\[x\]`, which
 * become `$x$` and `$$x$$`; dollar signs that are money are escaped. Code
 * stays as it is.
 */
export function prepareMath(text: string): string {
  if (!/[$\\]/.test(text)) return text;
  return text
    .split(CODE)
    .map((part, i) => (i % 2 === 1 ? part : prepareText(part)))
    .join("");
}

function prepareText(text: string): string {
  const src = text
    .replace(/\\\[([\s\S]+?)\\\]/g, (_, tex: string) => ["", "$$", tex.trim(), "$$", ""].join("\n"))
    .replace(/\\\(([^\n]+?)\\\)/g, (_, tex: string) => "$" + tex.trim() + "$");
  let out = "";
  let i = 0;
  while (i < src.length) {
    if (src[i] === "\\") {
      out += src.slice(i, i + 2);
      i += 2;
      continue;
    }
    const end = src[i] === "$" ? mathSpanEnd(src, i) : -1;
    if (end !== -1) {
      out += src.slice(i, end);
      i = end;
      continue;
    }
    out += src[i] === "$" ? "\\$" : src[i];
    i++;
  }
  return out;
}
