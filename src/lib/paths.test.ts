import { afterEach, describe, expect, it, vi } from "vitest";
import { fileManagerName, isAbsolutePath, isWindowsPlatform, shortenHome, toSlashes } from "./paths";
import { runCommandFor } from "./projects/run";
import { pathToUri, uriToPath } from "./lsp";
import { normalizeScope, ruleMatches } from "./intel/risk";

const asWindows = () => vi.stubGlobal("navigator", { userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Edg/143.0" });
afterEach(() => vi.unstubAllGlobals());

describe("paths", () => {
  it("writes every path with slashes", () => {
    expect(["C:\\Users\\Ada\\a.md", "\\\\?\\C:\\x", "\\\\nas\\share\\x", "/home/ada"].map(toSlashes)).toEqual([
      "C:/Users/Ada/a.md",
      "C:/x",
      "//nas/share/x",
      "/home/ada",
    ]);
  });

  it("knows absolute paths and home folders of every system", () => {
    expect(["/a", "C:\\a", "d:/a", "\\\\nas\\a", "a/b", "C:a", ""].map(isAbsolutePath)).toEqual([true, true, true, true, false, false, false]);
    expect(["/Users/ada/x", "/home/ada", "C:/Users/Ada/code/x", "D:/Projects/x"].map(shortenHome)).toEqual(["~/x", "~", "~/code/x", "D:/Projects/x"]);
  });

  it("names the file manager", () => {
    asWindows();
    expect([isWindowsPlatform(), fileManagerName()]).toEqual([true, "Explorer"]);
  });
});

describe("on Windows", () => {
  it("runs files with what PowerShell understands", () => {
    asWindows();
    expect(runCommandFor("main.py", [])).toBe("python main.py");
    expect(runCommandFor("lab 1/it's.py", [])).toBe("python 'lab 1/it''s.py'");
    expect(runCommandFor("a.c", [])).toBe("gcc -Wall a.c -o ./a.exe; if ($?) { & ./a.exe }");
    expect(runCommandFor("a.rs", [])).toBe("rustc a.rs -o ./a.exe; if ($?) { & ./a.exe }");
    expect(runCommandFor("main.c", ["Makefile"])).toBe("make; if ($?) { & ./main.exe }");
    expect(runCommandFor("a.ts", [])).toBe("npx.cmd tsx a.ts");
    expect(runCommandFor("a.js", [], { dev: "vite" })).toBe("npm.cmd run dev");
    expect(runCommandFor("src/main.rs", ["Cargo.toml"])).toBe("cargo run");
  });

  it("speaks to language servers with drive letters", () => {
    expect(pathToUri("C:/my code/a.ts")).toBe("file:///C%3A/my%20code/a.ts");
    expect(uriToPath("file:///c%3A/my%20code/a.ts")).toBe("C:/my code/a.ts");
    expect(uriToPath("file:///home/ada/a.ts")).toBe("/home/ada/a.ts");
  });

  it("lets a rule for a folder cover what is below it", () => {
    const rule = { kind: "run_command" as const, scope: normalizeScope("C:\\code\\app\\") };
    expect(rule.scope).toBe("C:/code/app");
    const run = (cwd: string) => ({ action: "run_command" as const, command: "x", cwd });
    expect([run("C:\\code\\app\\src"), run("C:/code/app"), run("C:/code/app2")].map((a) => ruleMatches(rule as never, a as never))).toEqual([true, true, false]);
  });
});
