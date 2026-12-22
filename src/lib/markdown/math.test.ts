import { describe, expect, it } from "vitest";
import { prepareMath } from "./math";

describe("prepareMath", () => {
  it.each([
    ["It costs $5 and $10.", "It costs \\$5 and \\$10."],
    ["$x^2$ and $5", "$x^2$ and \\$5"],
    ["So \\(a_1\\) holds.", "So $a_1$ holds."],
    ["\\[ \\frac{1}{2} \\]", "\n$$\n\\frac{1}{2}\n$$\n"],
    ["`$HOME` and $a$", "`$HOME` and $a$"],
    ["```sh\necho $HOME\n```\n$b$", "```sh\necho $HOME\n```\n$b$"],
    ["already \\$5", "already \\$5"],
    ["plain", "plain"],
  ])("%s", (from, to) => expect(prepareMath(from)).toBe(to));
});
