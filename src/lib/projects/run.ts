/** Which shell command runs a file of a project. */

const RUNNABLE = /(^|\/)(makefile|[^/]+\.(py|js|mjs|cjs|jsx|ts|tsx|rs|c|cpp|cc|cxx|java|go|sh))$/i;

/** Whether the editor offers "Run" for this file. */
export const canRun = (path: string): boolean => RUNNABLE.test(path);

/** Quote for a POSIX shell, only where needed. */
const quote = (text: string) => (/^[\w./-]+$/.test(text) ? text : `'${text.replace(/'/g, "'\\''")}'`);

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
  const program = quote(`./${file.slice(0, -extension.length - 1)}`);
  const script = ["dev", "start"].find((s) => s in scripts);
  switch (extension) {
    case "py":
      return `python3 ${path}`;
    case "js":
    case "mjs":
    case "cjs":
      return script ? `npm run ${script}` : `node ${path}`;
    case "jsx":
    case "ts":
    case "tsx":
      return script ? `npm run ${script}` : `npx tsx ${path}`;
    case "rs":
      return has("Cargo.toml") ? "cargo run" : `rustc ${path} -o ${program} && ${program}`;
    case "c":
    case "cpp":
    case "cc":
    case "cxx": {
      if (has("Makefile")) return file === "main.c" || file === "main.cpp" ? "make && ./main" : "make";
      return `${extension === "c" ? "cc" : "c++"} -Wall ${path} -o ${program} && ${program}`;
    }
    case "java":
      return `java ${path}`;
    case "go":
      return has("go.mod") ? "go run ." : `go run ${path}`;
    default:
      return `bash ${path}`;
  }
}
