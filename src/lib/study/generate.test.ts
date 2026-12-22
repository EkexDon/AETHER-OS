import { describe, expect, it } from "vitest";
import { generatePrompt, MAX_NOTE_CHARS, parseGenerated } from "./generate";

const one = [{ front: "Q?", back: "A" }];

describe("parseGenerated", () => {
  it("reads plain, fenced, wrapped and renamed JSON", () => {
    const json = '[{"front":"Q?","back":"A"}]';
    expect(parseGenerated(json)).toEqual(one);
    expect(parseGenerated(`\`\`\`json\n${json}\n\`\`\``)).toEqual(one);
    expect(parseGenerated(`<think>[1]</think>Sure! ${json} Enjoy.`)).toEqual(one);
    expect(parseGenerated('{"cards":[{"question":"Q?","answer":"A"},]}')).toEqual(one);
  });

  it("salvages a cut-off array and text formats", () => {
    expect(parseGenerated('[{"front":"Q?","back":"A"},{"front":"half')).toEqual(one);
    expect(parseGenerated("1. **Q:** Q?\n**A:** A")).toEqual(one);
    expect(parseGenerated("- Q? :: A")).toEqual(one);
  });

  it("drops duplicates, empties and chatter", () => {
    expect(parseGenerated('[{"front":"Q?","back":"A"},{"front":"q?","back":"B"},{"front":"","back":"C"}]')).toEqual(one);
    expect(parseGenerated("I cannot help with that.")).toEqual([]);
    expect(parseGenerated("")).toEqual([]);
  });
});

describe("generatePrompt", () => {
  it("cuts long notes without splitting emoji", () => {
    const { user, truncated } = generatePrompt("N", "🎉".repeat(MAX_NOTE_CHARS + 1));
    expect(truncated).toBe(true);
    expect(user.endsWith("🎉")).toBe(true);
  });
});
