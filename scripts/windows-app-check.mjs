// Starts the real app on Windows and uses it: folders, notes, projects, the
// terminal, the Start menu, sound and power, every view, and the agent with a
// stand-in for Ollama. Run by
// `.github/workflows/windows-app.yml`; needs `playwright-core`.
//
//   node scripts/windows-app-check.mjs src-tauri/target/debug/aether-core.exe shots
import { execSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";

// `node scripts/windows-app-check.mjs --config` prints the setting for
// `tauri build --config` that opens the app's web view to this script. It
// calls itself 0.0.1, so there is a newer release to update to.
if (process.argv[2] === "--config") {
  const { windows } = JSON.parse(readFileSync("src-tauri/tauri.conf.json", "utf8")).app;
  const additionalBrowserArgs = "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection --remote-debugging-port=9222";
  console.log(JSON.stringify({ version: "0.0.1", app: { windows: windows.map((w) => ({ ...w, additionalBrowserArgs })) } }));
  process.exit(0);
}

const [exe, shots] = process.argv.slice(2);
const home = process.env.USERPROFILE;
const data = join(process.env.APPDATA, "com.ekin.aetheros");
const notes = join(home, "Documents", "AETHER Notes");
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
let failed = 0;
const check = (name, ok, detail = "") => {
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${detail === "" ? "" : ` · ${typeof detail === "string" ? detail : JSON.stringify(detail)}`}`);
};

const { chromium } = await import("playwright-core");
mkdirSync(shots, { recursive: true });

// ── no terminal beside the app ──
// The file itself says whether Windows opens a terminal for it: 2 is a program
// with windows, 3 one that lives in a terminal (and closes together with it).
const file = readFileSync(exe);
const kind = file.readUInt16LE(file.readUInt32LE(0x3c) + 24 + 68);
check("a program with a window, not a terminal one", kind === 2, `subsystem ${kind}`);
// Then watch the screen: no helper (git, a language server, …) may flash one up.
const terminals = [];
const watcher = spawn("powershell", ["-NoProfile", "-EncodedCommand", Buffer.from(`Add-Type @"
using System; using System.Collections.Generic; using System.Runtime.InteropServices; using System.Text; using System.Threading;
public static class Terminals {
  delegate bool Each(IntPtr window, IntPtr data);
  [DllImport("user32.dll")] static extern bool EnumWindows(Each each, IntPtr data);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr window);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr window, StringBuilder text, int size);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr window, StringBuilder text, int size);
  public static void Watch() {
    var seen = new HashSet<IntPtr>();
    for (bool first = true; ; first = false) {
      EnumWindows((window, data) => {
        var name = new StringBuilder(256);
        GetClassName(window, name, 256);
        var kind = name.ToString();
        if ((kind == "ConsoleWindowClass" || kind == "CASCADIA_HOSTING_WINDOW_CLASS") && IsWindowVisible(window) && seen.Add(window) && !first) {
          GetWindowText(window, name, 256);
          Console.WriteLine("terminal: " + name);
        }
        return true;
      }, IntPtr.Zero);
      if (first) Console.WriteLine("watching");
      Thread.Sleep(10);
    }
  }
}
"@
[Terminals]::Watch()`, "utf16le").toString("base64")]);
let watching = false;
watcher.stdout.on("data", (text) => {
  for (const line of String(text).split(/\r?\n/)) {
    if (line === "watching") watching = true;
    if (line.startsWith("terminal: ")) terminals.push(line.slice(10));
  }
});
watcher.stderr.on("data", (text) => console.log(String(text).slice(0, 400)));
for (let i = 0; i < 60 && !watching; i++) await wait(500);
// Would it notice one? Open a real one for a second.
spawn("cmd", ["/c", "start", "cmd", "/c", "ping -n 2 127.0.0.1 >nul"]);
for (let i = 0; i < 20 && !terminals.length; i++) await wait(500);
check("the check sees a terminal that opens", terminals.length === 1, terminals);
terminals.length = 0;
// Only a click in a system dialog switches file access on; say yes beforehand.
mkdirSync(join(data, "files"), { recursive: true });
writeFileSync(join(data, "files", "settings.json"), JSON.stringify({ enabled: true, places: [] }));

// ── a stand-in for Ollama ──
// Answers like a small local model that writes its tool calls into the text, and
// like Ollama it knows only the model it has.
const action = (tool, input) => `\n\`\`\`action\n${JSON.stringify({ action: tool, ...input })}\n\`\`\``;
const heard = [];
function reply(messages) {
  // Only what the person wrote, not what is on the screen around it.
  const last = messages.at(-1).content.split("# The user says\n").at(-1);
  heard.push(last);
  if (/Result of read_note:/.test(last)) return `I write it down.${action("create_note", { title: "Agent/Summary", content: `# Summary\n\n${/# Lecture 1/.test(last) ? "It is about lecture 1." : "nothing read"}` })}`;
  if (/Result of run_command:/.test(last)) return /42 from the agent/.test(last) ? "The command worked." : "The command said nothing.";
  if (/lecture/i.test(last)) return `I read the lecture.${action("read_note", { path: "Lecture 1" })}`;
  if (/command/i.test(last)) return `I run it.${action("run_command", { command: "echo 42 from the agent" })}`;
  return "Hello.";
}
createServer((request, response) => {
  let body = "";
  request.on("data", (chunk) => (body += chunk));
  request.on("end", () => {
    if (request.url === "/api/tags") return response.end(JSON.stringify({ models: [{ name: "stand-in:7b" }] }));
    if (request.url !== "/api/chat") return response.writeHead(404).end("{}");
    const { model, messages } = JSON.parse(body);
    if (model !== "stand-in:7b") return response.writeHead(404).end(JSON.stringify({ error: `model '${model}' not found` }));
    for (const word of reply(messages).match(/\s*\S+/g)) response.write(`${JSON.stringify({ message: { role: "assistant", content: word } })}\n`);
    response.end(`${JSON.stringify({ message: { role: "assistant", content: "" }, done: true })}\n`);
  });
}).listen(11434, "127.0.0.1");

// The debugging port is part of this build (`--config` above).
const app = spawn(exe, [], { stdio: "inherit" });
let browser;
let page;
let reason = "";
for (let i = 0; i < 60 && !page && app.exitCode === null; i++) {
  await wait(1000);
  browser = await chromium.connectOverCDP("http://127.0.0.1:9222").catch((e) => void (reason = e.message.split("\n")[0]));
  page = browser?.contexts().flatMap((c) => c.pages())[0];
  // The port opens a moment before the window has its page.
  if (browser && !page) await browser.close().catch(() => undefined);
}
if (!page) {
  const running = execSync("tasklist", { encoding: "utf8" }).split("\n").filter((l) => /aether|webview/i.test(l));
  console.log(`exit code: ${app.exitCode}\n${reason}\n${running.join("\n")}`);
  const picture = join(process.cwd(), shots, "desktop.png").replaceAll("\\", "\\\\");
  execSync(`powershell -NoProfile -Command "Add-Type -A System.Windows.Forms,System.Drawing; $b=New-Object Drawing.Bitmap 1024,768; [Drawing.Graphics]::FromImage($b).CopyFromScreen(0,0,0,0,$b.Size); $b.Save('${picture}')"`);
  throw new Error("the app did not start");
}
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
const call = (cmd, args) =>
  page.evaluate(([c, a]) => window.__TAURI_INTERNALS__.invoke(c, a).then((value) => ({ value }), (e) => ({ error: typeof e === "string" ? e : JSON.stringify(e) })), [cmd, args]);
const shot = (name) => page.screenshot({ path: join(shots, `${name}.png`) });

process.on("unhandledRejection", (e) => {
  console.log(`FAIL the check itself · ${e?.stack ?? e}`);
  app.kill();
  watcher.kill();
  process.exit(1);
});

await wait(4000);
await shot("01-first-start");
const wizard = await page.evaluate(() => document.body.innerText.slice(0, 200));
check("first start", wizard.length > 20, wizard.replace(/\s+/g, " ").slice(0, 80));

// ── folders and notes ──
const suggested = (await call("cmd_onboarding_suggest_vault_path")).value;
check("suggested notes folder", /^[A-Z]:\/.*\/AETHER Notes/.test(suggested), suggested);
const vault = await call("cmd_onboarding_create_vault", { path: suggested });
check("notes folder created", !vault.error && existsSync(notes), vault.error ?? vault.value.path);
check("notes folder set", !(await call("cmd_set_vault_path", { path: suggested })).error);
const note = await call("cmd_create_note", { relPath: "Uni/Lecture 1.md", content: "# Lecture 1\n\nSee [[Welcome]].\n" });
check("note created", existsSync(join(notes, "Uni", "Lecture 1.md")), note);
check("paths have slashes", !String(note.value).includes("\\"), note.value);

// ── files ──
const places = (await call("cmd_fm_places")).value ?? [];
check("places with drives", places.some((p) => p.icon === "volume" && /C:/.test(p.name)), places.map((p) => `${p.name}=${p.path}`));
const listing = await call("cmd_fm_list", { path: places.find((p) => p.name === "Documents")?.path ?? home, hidden: false });
check("a folder opens", listing.value?.entries.some((e) => e.name === "AETHER Notes"), listing.error ?? listing.value.entries.map((e) => e.name));
check("system folders stay closed", Boolean((await call("cmd_fm_list", { path: "C:/Windows", hidden: false })).error));

// ── projects and code ──
const code = join(home, "Code");
mkdirSync(code, { recursive: true });
check("code folder", !(await call("cmd_add_project_dir", { dir: code })).error);
const project = await call("cmd_create_project", { parent: code, name: "Wetter App", template: "python" });
check("project created", !project.error, project);
const found = await call("cmd_scan_projects", { directories: (await call("cmd_get_project_dirs")).value });
check("project found", found.value?.length === 1, found.error ?? found.value?.map((p) => p.path) ?? "nothing");

// ── helpers of the app: git, gh, a command of the agent, a language server ──
const folder = found.value?.[0]?.path;
const told = await call("cmd_intel_run_command", { command: "echo hello from the agent", cwd: folder });
check("a command of the agent", /hello from the agent/.test(told.value?.stdout), told);
const history = await call("cmd_git_log", { path: folder, limit: 5 });
check("git", !history.error, history.error ?? `${history.value.length} commits`);
const fetched = await call("cmd_git_fetch", { path: folder });
const github = await call("cmd_github_overview", { path: folder });
const server = await call("cmd_lsp_start", { rootPath: folder, language: "typescript" });
console.log(`     fetch: ${JSON.stringify(fetched).slice(0, 120)}\n     gh: ${JSON.stringify(github).slice(0, 120)}\n     language server: ${JSON.stringify(server).slice(0, 160)}`);
await wait(3000);
await call("cmd_lsp_stop_all", {});
check("no terminal flashed up for them", terminals.length === 0, terminals);

// ── what Windows itself does ──
const apps = (await call("cmd_search_apps", { force: true })).value ?? (await call("cmd_search_apps")).value;
check("Start menu", apps?.length > 3, `${apps?.length} apps: ${apps?.slice(0, 8).map((a) => a.name).join(", ")}`);
let icons = 0;
for (const a of (apps ?? []).slice(0, 12)) if ((await call("cmd_app_icon", { path: a.path })).value?.startsWith("data:image/png")) icons++;
check("app icons", icons > 0, `${icons} of ${Math.min(12, apps?.length ?? 0)}`);
check("only known apps start", Boolean((await call("cmd_launch_app", { path: "shell:AppsFolder\\nothing" })).error));
const controls = await call("cmd_controls_state");
check("controls", controls.value?.screenshot && controls.value.awake === false, controls);
await call("cmd_controls_set_awake", { on: true });
check("stay awake", (await call("cmd_controls_state")).value.awake === true);
await call("cmd_controls_set_awake", { on: false });

// ── the window with all of it ──
const seen = await call("cmd_onboarding_set_state", { onboarding: { completed_at: new Date().toISOString(), version_seen: "9.9.9", skipped_steps: [] } });
check("first start marked as done", !seen.error, seen.error ?? "");
await page.reload();
await wait(5000);
for (const name of ["Skip setup", "Skip", "Do this later", "Set up later", "Later", "Start", "Get started", "Close"]) {
  const button = page.getByRole("button", { name, exact: true }).first();
  if (await button.isVisible().catch(() => false)) {
    console.log(`     pressed “${name}”`);
    await button.click();
    await wait(1200);
  }
}
await shot("02-today");
errors.length = 0;
const click = (selector, text) =>
  page.evaluate(([s, t]) => {
    const hit = [...document.querySelectorAll(s)].find((b) => b.textContent.trim() === t);
    hit?.click();
    return Boolean(hit);
  }, [selector, text]);
let n = 3;
for (const area of ["Today", "Notes", "Calendar", "Code", "Files", "Web", "System"]) {
  if (!(await click(".dock-item", area))) {
    check(`area ${area}`, false, "not in the dock");
    continue;
  }
  await wait(900);
  const tabs = await page.evaluate(() => [...document.querySelectorAll(".toolbar-tab")].map((b) => b.textContent.trim()).filter((t) => !/More/.test(t)));
  for (const tab of tabs.length ? tabs : [null]) {
    if (tab) await click(".toolbar-tab", tab);
    await wait(1300);
    const view = await page.evaluate(() => {
      const frame = document.querySelector(".view-frame:not(.is-hidden)");
      return { text: frame?.innerText.length ?? 0, alerts: [...document.querySelectorAll("[role=alert],.ui-toast")].map((x) => x.innerText.replace(/\s+/g, " ").slice(0, 160)) };
    });
    const found = errors.splice(0);
    check(`view ${area}${tab ? ` / ${tab}` : ""}`, view.text > 0 && !found.length && !view.alerts.length, found.length || view.alerts.length ? { found, alerts: view.alerts } : "");
    await shot(`${String(n++).padStart(2, "0")}-${area}-${tab ?? "view"}`.replace(/[^\w.-]+/g, "-").toLowerCase());
  }
}

// ── the terminal, typed into like a person would ──
await click(".dock-item", "Code");
await wait(500);
await click(".toolbar-tab", "Terminal");
await wait(6000);
await page.locator(".xterm-helper-textarea").first().focus().catch(() => undefined);
await page.keyboard.type("echo ('hello ' + (6*7))");
await page.keyboard.press("Enter");
let screen = "";
for (let i = 0; i < 20 && !/hello 42/.test(screen); i++) {
  await wait(1000);
  screen = await page.evaluate(() => [...document.querySelectorAll(".xterm-rows")].map((x) => x.innerText).join("\n"));
}
check("terminal", /hello 42/.test(screen), screen.replace(/\s*\n\s*/g, " | ").slice(0, 200));
await shot("90-terminal");

// ── the agent: from a question to a file, with a question in between ──
const until = async (what, seconds = 20) => {
  for (let i = 0; i < seconds * 2; i++) {
    if (await what()) return true;
    await wait(500);
  }
  return false;
};
const panel = () => page.evaluate(() => document.querySelector(".agent-chat")?.innerText.replace(/\s+/g, " ") ?? "");
const ask = async (text) => {
  await page.getByLabel("Message the agent").fill(text);
  await page.keyboard.press("Enter");
};
await page.getByRole("button", { name: "Ask the agent" }).click();
await wait(800);
check("it takes the model that is there", await until(async () => /stand-in:7b/.test(await panel()), 10), await panel());
await ask("Summarise my lecture and write it down");
const summary = join(notes, "Agent", "Summary.md");
check("the agent reads a note and writes one", (await until(() => existsSync(summary))) && /It is about lecture 1/.test(readFileSync(summary, "utf8")), heard.at(-1)?.slice(0, 160));
check("it says what it did", await until(async () => /Read “Lecture 1”.*Created the note “Summary”/.test(await panel()), 5), await panel());
await shot("91-agent");
await page.locator(".agent-result").getByRole("button", { name: "Undo" }).click();
check("undo takes the note away", await until(() => !existsSync(summary), 8), await panel());
await until(() => page.evaluate(() => !document.querySelector(".agent-answer[aria-busy]")), 8);
await ask("Now a command please");
check("it asks before a command", await until(() => page.locator(".agent-approval").isVisible()), await panel());
await shot("92-agent-asks");
await page.locator(".agent-approval").getByRole("button", { name: "Run", exact: true }).click();
check("the command runs and it goes on", await until(async () => /The command worked\./.test(await panel())), await panel());
check("no errors from the agent", !errors.length, errors.splice(0));

check("no terminal opened beside the app", terminals.length === 0, terminals);
watcher.kill();

const log = join(data, "logs", "aether.log");
if (existsSync(log)) console.log(readFileSync(log, "utf8").split("\n").slice(-15).join("\n"));
await browser.close().catch(() => undefined);
app.kill();
console.log(failed ? `${failed} checks failed` : "all checks passed");
process.exit(failed ? 1 : 0);
