import { describe, expect, it } from "vitest";
import expected from "./__fixtures__/render.expected.md?raw";
import source from "./__fixtures__/render.md?raw";
import { formatDate, renderTemplate } from "./render";

describe("renderTemplate", () => {
  it("matches the golden fixture shared with the Rust renderer", () => {
    const out = renderTemplate(source, { title: "Büro 🎉", now: new Date(2027, 0, 1, 9, 5) });
    expect(out.text).toBe(expected);
    expect(out.text.slice(out.cursor! - 1, out.cursor! + 1)).toBe("><");
  });

  it("uses ISO weeks across year boundaries", () => {
    expect(formatDate(new Date(2027, 0, 3), "GGGG-WW")).toBe("2026-53");
    expect(formatDate(new Date(2024, 11, 30), "GGGG-WW")).toBe("2025-01");
  });

  it("reports no cursor when there is none", () => {
    expect(renderTemplate("plain", { title: "x", now: new Date() })).toEqual({ text: "plain", cursor: null });
  });
});
