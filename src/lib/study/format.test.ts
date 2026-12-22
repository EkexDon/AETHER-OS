import { describe, expect, it } from "vitest";
import { formatInterval, heatLevel, heatOffset, plainLine, splitCardText } from "./format";

describe("study formatting", () => {
  it("labels intervals", () => {
    expect([30, 60, 600, 7200, 4 * 86_400, 76 * 86_400, 438 * 86_400].map(formatInterval)).toEqual([
      "<1m",
      "1m",
      "10m",
      "2h",
      "4d",
      "2.5mo",
      "1.2y",
    ]);
  });

  it("scales the heatmap and aligns weekdays", () => {
    expect([0, 1, 5, 10].map((n) => heatLevel(n, 10))).toEqual([0, 1, 2, 4]);
    expect(heatOffset([{ day: "2026-03-11", count: 0 }])).toBe(2);
  });

  it("flattens markdown", () => {
    expect(plainLine("**a** [[Note|b]]\n![[x.png]]")).toBe("a b [image]");
  });
});

describe("splitCardText", () => {
  it("splits a definition and leaves plain text as the question", () => {
    expect(splitCardText("Heap sort - O(n log n)")).toEqual({ front: "Heap sort", back: "O(n log n)" });
    expect(splitCardText("Stack: last in, first out")).toEqual({ front: "Stack", back: "last in, first out" });
    expect(splitCardText("What is a heap?\nA tree")).toEqual({ front: "What is a heap?", back: "A tree" });
    expect(splitCardText("quicksort")).toEqual({ front: "quicksort", back: "" });
  });
});
