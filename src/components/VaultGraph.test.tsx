import { describe, expect, it } from "vitest";
import { neighbourMap } from "./VaultGraph";

describe("graph links", () => {
  it("lists both directions, once, without self links", () => {
    const map = neighbourMap([
      { source: "a", target: "b" },
      { source: "b", target: "a" },
      { source: "c", target: "c" },
    ]);
    expect([...map.get("a")!]).toEqual(["b"]);
    expect([...map.get("b")!]).toEqual(["a"]);
    expect(map.has("c")).toBe(false);
  });
});
