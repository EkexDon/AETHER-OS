// Lets the real app update itself on Windows: installs a copy that calls
// itself 0.0.1, presses "Update" in it, and waits until the newest published
// version runs in its place. Run by `.github/workflows/windows-app.yml`.
//
//   node scripts/windows-update-check.mjs <setup.exe> shots
import { execFileSync, execSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, statSync } from "node:fs";
import { join } from "node:path";

const [setup, shots] = process.argv.slice(2);
const folder = join(process.env.LOCALAPPDATA, "AETHER-OS");
const exe = join(folder, "aether-core.exe");
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
let failed = 0;
const check = (name, ok, detail = "") => {
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${detail === "" ? "" : ` · ${typeof detail === "string" ? detail : JSON.stringify(detail)}`}`);
};
const powershell = (command) => execFileSync("powershell", ["-NoProfile", "-Command", command], { encoding: "utf8" }).trim();
const installed = () =>
  powershell("(Get-ItemProperty 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\AETHER-OS' -ErrorAction SilentlyContinue).DisplayVersion");
/** Process ids of the installed copy. */
const running = () =>
  powershell(`(Get-Process aether-core -ErrorAction SilentlyContinue | Where-Object Path -eq '${exe}').Id -join ' '`).split(" ").filter(Boolean);
const picture = (name) => {
  const file = join(process.cwd(), shots, `${name}.png`);
  powershell(`Add-Type -A System.Windows.Forms,System.Drawing; $b=New-Object Drawing.Bitmap 1024,768; [Drawing.Graphics]::FromImage($b).CopyFromScreen(0,0,0,0,$b.Size); $b.Save('${file}')`);
};

mkdirSync(shots, { recursive: true });
execSync(`"${setup}" /S`, { stdio: "inherit" });
for (let i = 0; i < 60 && !existsSync(exe); i++) await wait(1000);
check("the old version is installed", installed() === "0.0.1", installed());
const before = statSync(exe).size;

const { chromium } = await import("playwright-core");
const app = spawn(exe, [], { stdio: "ignore" });
let page;
for (let i = 0; i < 60 && !page && app.exitCode === null; i++) {
  await wait(1000);
  const browser = await chromium.connectOverCDP("http://127.0.0.1:9222").catch(() => null);
  page = browser?.contexts().flatMap((c) => c.pages())[0];
}
if (!page) throw new Error(`the app did not start (exit code ${app.exitCode})`);
await wait(4000);
const call = (cmd, args) =>
  page.evaluate(([c, a]) => window.__TAURI_INTERNALS__.invoke(c, a).then((value) => ({ value }), (e) => ({ error: String(e) })), [cmd, args]);

const found = await call("cmd_check_for_updates");
const latest = found.value?.latest;
check("a newer version is found, and the app can install it", found.value?.update_available && found.value.can_install, { ...found.value, notes: undefined, error: found.error });
const early = await call("cmd_install_update", { confirmed: false });
check("nothing is installed before the download", /Download the update first/.test(early.error), early);
const got = await call("cmd_download_update");
check("the download fits its published checksum", got.value === latest, got);

// The app ends in the middle of this call, so there is no answer to wait for.
const old = running();
const ended = new Promise((done) => app.once("exit", done));
void call("cmd_install_update", { confirmed: false }).then((r) => r.error && check("the installer starts", false, r)).catch(() => undefined);
check("the old version ends", (await Promise.race([ended.then(() => "ended"), wait(30_000)])) === "ended");
await wait(3000);
picture("update-1-installing");

let now = [];
for (let i = 0; i < 90 && !(installed() === latest && now.length); i++) {
  await wait(2000);
  now = running().filter((id) => !old.includes(id));
}
check("the new version is installed", installed() === latest, installed());
check("the new version started by itself", now.length > 0, now);
check("the program is another file now", statSync(exe).size !== before, `${before} → ${statSync(exe).size} bytes`);
await wait(6000);
picture("update-2-new-version");
check("and it keeps running", running().some((id) => now.includes(id)));
for (const id of running()) process.kill(Number(id));
console.log(failed ? `${failed} checks failed` : "all checks passed");
process.exit(failed ? 1 : 0);
