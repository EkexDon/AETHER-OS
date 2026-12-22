/** Which shell command runs a file of a project. */
import { isWindowsPlatform } from "../paths";

const RUNNABLE = /(^|\/)(makefile|[^/]+\.(py|js|mjs|cjs|jsx|ts|tsx|rs|c|cpp|cc|cxx|java|go|sh))$/i;

/** Whether the editor offers "Run" for this file. */
export const canRun = (path: string): boolean => RUNNABLE.test(path);

/** Quote for the shell of the system (PowerShell on Windows), only where needed. */
const quote = (text: string) => (/^[\w./-]+$/.test(text) ? text : `'${text.replace(/'/g, isWindowsPlatform() ? "''" : "'\\''")}'`);

/** Run `program` once `build` worked. Windows PowerShell has no `&&`. */
const then = (build: string, program: string) => (isWindowsPlatform() ? `${build}; if ($?) { & ${program} }` : `${build} && ${program}`);

/**
 * The command for `file` (relative to the project folder). `top` names what
 * lies in the project folder; `scripts` are the ones of its package.json.
 */
export function runCommandFor(file: string, top: string[], scripts: Record<string, string> = {}): string | null {
  if (!canRun(file)) return null;
  const has = (name: string) => top.includes(name);
  const path = quote(file.startsWith("-") ? `./${file}` : file);
  const name = file.split("/").pop() ?? file;
  if (name.toLowerCase() === "makefile") return "make";
  const extension = name.slice(name.lastIndexOf(".") + 1).toLowerCase();
  const windows = isWindowsPlatform();
  const program = quote(`./${file.slice(0, -extension.length - 1)}${windows ? ".exe" : ""}`);
  // The usual settings of PowerShell block npm's own script, but not `npm.cmd`.
  const npm = windows ? "npm.cmd" : "npm";
  const npx = windows ? "npx.cmd" : "npx";
  const script = ["dev", "start"].find((s) => s in scripts);
  switch (extension) {
    case "py":
      return `${windows ? "python" : "python3"} ${path}`;
    case "js":
    case "mjs":
    case "cjs":
      return script ? `${npm} run ${script}` : `node ${path}`;
    case "jsx":
    case "ts":
    case "tsx":
      return script ? `${npm} run ${script}` : `${npx} tsx ${path}`;
    case "rs":
      return has("Cargo.toml") ? "cargo run" : then(`rustc ${path} -o ${program}`, program);
    case "c":
    case "cpp":
    case "cc":
    case "cxx": {
      if (has("Makefile")) return file === "main.c" || file === "main.cpp" ? then("make", windows ? "./main.exe" : "./main") : "make";
      const compiler = extension === "c" ? (windows ? "gcc" : "cc") : windows ? "g++" : "c++";
      return then(`${compiler} -Wall ${path} -o ${program}`, program);
    }
    case "java":
      return `java ${path}`;
    case "go":
      return has("go.mod") ? "go run ." : `go run ${path}`;
    default:
      return `bash ${path}`;
  }
}
