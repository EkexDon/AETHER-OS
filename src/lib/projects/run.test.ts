import { describe, expect, it } from "vitest";
import { canRun, runCommandFor } from "./run";

describe("runCommandFor", () => {
  it("picks the usual command of the language", () => {
    expect(runCommandFor("main.py", [])).toBe("python3 main.py");
    expect(runCommandFor("src/main.rs", ["Cargo.toml"])).toBe("cargo run");
    expect(runCommandFor("main.c", ["Makefile"])).toBe("make && ./main");
    expect(runCommandFor("ex1.c", [])).toBe("cc -Wall ex1.c -o ./ex1 && ./ex1");
    expect(runCommandFor("src/index.ts", [], { dev: "vite" })).toBe("npm run dev");
  });
  it("quotes awkward names and leaves other files alone", () => {
    expect(runCommandFor("my ex's.py", [])).toBe("python3 'my ex'\\''s.py'");
    expect(canRun("README.md")).toBe(false);
    expect(runCommandFor("index.html", [])).toBeNull();
  });
});
