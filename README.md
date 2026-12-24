# AETHER-OS

> **One calm place for your notes, your code and your day.** Everything you otherwise open ten programs for, in one local app that belongs to you.

![Today in AETHER: the day as an arc from sunrise to sunset, what to continue and what is due](docs/tutorial/images/today-light.png)

`v0.6.0` · Tauri 2 + React 18 + Rust · macOS, Windows, Linux · 314 IPC commands · 812 Rust tests · 1,706 Vitest tests

---

## What is this?

AETHER-OS is a workplace for people who study, build software or work on open source. You open it in the morning, see what the day holds, go on with your project where you left off, write next to the terminal, and close it in the evening with a clear head.

Notes are plain Markdown files in a folder you choose. Projects are your normal Git folders. Nothing leaves the computer unless you pick a cloud model or publish something yourself.

### Seven places

The dock on the left has seven places (⌘1–⌘7). Their views are the tabs at the top, rarely used ones sit behind "More". On Windows and Linux, ⌘ is Ctrl.

| Place | Views | What it is for |
| --- | --- | --- |
| **Today** ⌘1 | Today · Planner · Focus | The day as an arc with your events on it, where you left off, what is due; drag tasks into the day; a Pomodoro timer; a wrap-up in the evening |
| **Notes** ⌘2 | Notes · Study · Graph · Saved answers · Memory · History · Export | WYSIWYG Markdown with `[[links]]`, pasted pictures, formulas, colored code, templates and AI writing; flashcards with spaced repetition; every version of every note; HTML, PDF and website export |
| **Calendar** ⌘3 | Calendar · Boards · To-dos | Repeating events, reminders, ICS; Kanban boards; every `- [ ]` from every note |
| **Code** ⌘4 | Projects · Editor · Terminal | New project, clone, fork, fetch, pull and push; a page per project with README, issues, run commands and history; Monaco with a Run button, LSP, Git and search; terminal tabs in the project folder |
| **Files** ⌘5 | Files · Media · Reading | Your folders with Quick Look, search, drag and drop and undo; photos by month, films, and music that keeps playing; a PDF beside your notes |
| **Web** ⌘6 | Browser | Tabs and bookmarks, pages become notes |
| **System** ⌘7 | Apps · Tools · Activity · Clipboard · Sync · Plugins | Start installed apps; calculator, timer, units and small developer tools; processes; clipboard history; encrypted sync and backup |

### Always at hand

- **Search** (⌘K, or ⌥Space from anywhere): notes, files, projects, apps, events, commands, and sums such as `200 + 19%`.
- **New** (+): a note, a to-do written as you would say it (“hand in exercise 3 friday 18:00”), an event, a project.
- **Agent** (⌘J): sees what you have open, works on notes, tasks, calendar, flashcards, web pages, projects and files, and can take back what it did. It asks before anything that cannot be undone or leaves your computer.
- **Status**: volume, Wi-Fi, stay awake, screenshot, light and dark, and what runs in the background, in one panel.
- **Split view** (⇧⌘B, or right-click a dock icon): any two views side by side. Calendar, terminal, files, media, tools and activity also open in their own window.
- **Quick capture** (⇧⌘N): a thought goes to today's note without leaving what you do.
- **All keys**: ⌘/

---

## Design

![The code area at night](docs/tutorial/images/code-dark.png)

- **The app is the sky.** Window and dock take the color of the time of day; Today shows the day as an arc with the sun, your events and the moon.
- **Quiet by default.** One place at a time, few words, no permanent bars. Background work shows up only when it needs you.
- **Light and dark**, or like the system; four accents; comfortable or compact.
- **Works with the keyboard and screen readers**: every action is a command with its key; menus, trees and lists follow the usual arrow keys; reduced motion is respected.
- One token-based design system (`src/styles/tokens.css`, primitives in `src/ui/`): [`docs/dev/DESIGN-SYSTEM.md`](docs/dev/DESIGN-SYSTEM.md).

---

## AI

- **Providers**: **Ollama** on `localhost:11434` (default, fully local), **Claude** straight from Anthropic with your own API key, or **OpenRouter** (GPT, Gemini, Claude, Qwen, Llama …). Keys are stored in the app data folder, never in the webview or the vault.
- **It does things**: 48 tools, from "make flashcards from this note" to "move my overdue tasks to days that have room" and "do the tests still pass?". It works step by step until the job is done, shows each step, and every change has an **Undo**. How it works: [`docs/features/agent.md`](docs/features/agent.md).
- **It sees your screen, not everything**: the open note, the selection, the open file or page, as chips you can take away. Semantic search uses embeddings from Ollama — `nomic-embed-text` by default, any Ollama model in Settings → Models (switching clears the vector index; re-index afterwards).
- **It asks** before it runs a command, removes, moves or uploads something, changes a file, looks into your files or clipboard, or opens an address you did not write — in the conversation, with the exact command or the changed lines. Everything it did is in a local log (Settings → Agent).
- **It knows you**: facts you tell it, standing instructions ("from now on …") and **routines** such as a morning overview, which appear on Today. You can see, change and remove all of it.
- **Conversation compaction**: long chats are summarised (topic, facts, decisions, open questions, preferences) once they pass a token threshold, with a local extractive fallback when the model is offline. The model menu of the panel shows how full the window is.
- **Related notes and tags**: while you write, the editor's footer shows "N related"; ⇧⌘R opens a drawer with semantic or keyword matches, one-click `[[links]]` and tag chips.
- **Guidance**: the first start recommends a model for your RAM and downloads it with progress. The agent is optional; everything else works without it.

## Plugins

Plugins are a folder with `manifest.json` and one ES module that runs in **its own Web Worker** — no DOM, no IPC, no network or storage of its own. It gets only the permissions its manifest requests *and* you grant (read/write notes, create notes, commands, a panel, a status entry, AI queries, clipboard, HTTPS GET to named hosts), enforced in the webview host and again in Rust. Word Count, Daily Review and Random Note ship as examples. Author guide: [`docs/PLUGIN-API.md`](docs/PLUGIN-API.md).

## Sync & Backup

- **Folder sync, no relay, no account.** Point every device at a folder you already sync (iCloud Drive, Dropbox, Syncthing, a NAS, a USB stick). AETHER-OS writes only encrypted, content-addressed blobs there: Argon2id key derivation from your passphrase, AES-256-GCM per object, keyed BLAKE3 names — the sync tool never sees a file name or content. The vault and, optionally, app data (memory, calendar, tasks, AI notes) are synced every minute (configurable); concurrent edits become conflict copies you resolve side by side. There is no relay server and no mobile client; the on-disk format is documented for one.
- **Backups**: `.aetherbak` archives (encrypted, self-contained, verifiable), manual or scheduled with retention; restore as merge or replace (the old folder is renamed, never deleted).
- There is no passphrase reset. Details and the full threat model: [`docs/features/sync.md`](docs/features/sync.md).

## Export

Single note → standalone HTML (inlined styles and images, highlighted code) or PDF via the system print dialog; a folder, tag, selection or the whole vault → a static site (index, backlinks, tag pages, client-side search, light/dark, sitemap, CNAME) or a Markdown bundle (`.zip`, wikilinks optionally converted). Everything is written locally; raw HTML is sanitised. Details: [`docs/features/export.md`](docs/features/export.md).

---

## Download / Install

Starting with v0.2.0, ready-to-run installers are attached to every **[GitHub release](https://github.com/EkexDon/AETHER-OS/releases/latest)** — no Rust, Node.js or Ollama needed:

| System | File |
| --- | --- |
| macOS 12+ — Apple Silicon and Intel (universal) | `AETHER-OS_<version>_universal.dmg` |
| Windows 10 / 11 (x64) | `AETHER-OS_<version>_x64-setup.exe` (per user, no admin) or `…_x64_en-US.msi` |
| Linux x64 | `AETHER-OS_<version>_amd64.AppImage`, `…_amd64.deb` (Debian/Ubuntu), `AETHER-OS-<version>-1.x86_64.rpm` (Fedora/openSUSE) |

Each release also has a `SHA256SUMS.txt`. The builds are not signed with paid Apple/Microsoft certificates, so the first start needs one extra click: **macOS** — System Settings → Privacy & Security → *Open Anyway* (macOS 12–14: right-click → *Open*), or `xattr -cr /Applications/AETHER-OS.app`; **Windows** — SmartScreen → *More info* → *Run anyway*; **Linux** — `chmod +x` the AppImage. Step-by-step instructions, the optional Ollama setup, where data lives per OS and how to uninstall: **[`docs/INSTALL.md`](docs/INSTALL.md)**.

---

## Quick start

### Prerequisites

1. **Rust** (stable) — `curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh`
2. **Node.js 20+** — `brew install node` (CI uses Node 22)
3. **Ollama** (optional, for local AI) — `brew install ollama`

### Install and run

```bash
git clone https://github.com/EkexDon/AETHER-OS.git
cd AETHER-OS
npm install
npx tauri icon src-tauri/icons/icon.svg   # once after a fresh clone (icons are generated)
npm run app                               # tauri dev: Vite + the Rust shell
```

The first start takes a minute: choose a notes folder (or let AETHER make one), choose the folder with your code, and decide whether you want the agent. Every step can wait; ⌘K → "Run setup again" brings it back.

### Browser preview (no Rust, no Ollama)

```bash
npm run dev:mock    # http://127.0.0.1:1420
```

The whole app runs against an in-memory mock backend with a demo vault, projects, calendar, tasks, clipboard, sync devices and a fake streaming LLM — every IPC command has a mock handler. All screenshots in this repo come from it. See [`docs/dev/MOCK-MODE.md`](docs/dev/MOCK-MODE.md).

### Quality gates

```bash
npm run check       # cargo fmt --check → clippy -D warnings → cargo test → tsc → vitest → vite build → mock-free bundle check
```

CI runs the same gates on every push ([`docs/dev/CI.md`](docs/dev/CI.md)); tagged releases build unsigned macOS, Linux and Windows bundles ([`docs/dev/RELEASING.md`](docs/dev/RELEASING.md)).

---

## Tutorial

[`docs/TUTORIAL.md`](docs/TUTORIAL.md) leads through a first day and then through every place, with pictures.

---

## Tests

| Suite | Command | Count (v0.4.0) |
| --- | --- | --- |
| Rust (engines + commands, `tempfile` sandboxes, crypto test vectors) | `cd src-tauri && cargo test` | 794 passed |
| Frontend (Vitest + Testing Library, 190 files) | `npx vitest run` | 1,699 passed |

Parity tests keep the mock backend in sync with `generate_handler!` in `src-tauri/src/lib.rs` (a command without a mock fails the build) and the Rust and TypeScript note-task parsers in sync through a shared golden fixture.

---

## Architecture

| Layer | Technology | Where |
| --- | --- | --- |
| Desktop shell | Tauri 2 (multi-webview, `unstable`) | `src-tauri/` |
| Frontend | React 18 + TypeScript + Vite 6 | `src/` |
| Design system | CSS tokens + 22 primitives, light/dark | `src/styles/`, `src/ui/` |
| Shell & registries | areas, views, commands, settings, status items | `src/shell/`, `src/views/registry.tsx`, `src/lib/commands/registry.ts`, `src/settings/registry.tsx` |
| State | Zustand (one global store + one store per feature) | `src/lib/store.ts`, `src/lib/*Store.ts` |
| Typed IPC | `call()` / `listenSafe()` wrappers per domain; mock backend in DEV | `src/lib/ipc/`, `src/lib/mock/` |
| Note editor | TipTap (ProseMirror) + `tiptap-markdown` | `src/components/NoteEditor.tsx` |
| IDE | Monaco (bundled), LSP sidecars, `git2` | `src/components/IdeView.tsx`, `engine/lsp.rs`, `engine/git_repo.rs` |
| Terminal | `portable-pty` + xterm.js | `engine/terminal.rs`, `src/components/Terminal.tsx` |
| AI | Ollama / OpenRouter over `reqwest` streaming, Claude over Anthropic's Rust SDK; JSON vector index | `engine/local_ai.rs`, `engine/claude_ai.rs`, `engine/cloud_ai.rs`, `engine/vector_db.rs`, `engine/intel/` |
| Files & media | path checks and trash in Rust, media through Tauri's asset protocol file by file | `engine/file_manager.rs`, `src/components/finder/` |
| System | volume, Wi-Fi, stay awake, screenshots, processes, app icons | `engine/system_controls.rs`, `src/components/tools/` |
| Search | SQLite FTS5 (bm25) + fuzzy + semantic, reciprocal-rank fusion, frecency | `engine/search_index.rs` |
| Clipboard | `arboard` polling → SQLite + FTS5 | `engine/clipboard.rs` |
| History | `notify` watcher → `git2` commits in `<vault>/.git` | `engine/note_history.rs` |
| Sync & backup | Argon2id, AES-256-GCM, BLAKE3, `zeroize` | `engine/sync/` |
| Export | `pulldown-cmark` + `syntect`, `zip` | `engine/export/` |
| Plugins | Web Workers + typed RPC, manifest validation in Rust | `src/lib/plugins/`, `engine/plugins.rs` |
| Diagnostics | panic hook, error boundaries, rotating log, GitHub release check | `engine/diagnostics.rs`, `engine/updater.rs` |

The backend registers **314 Tauri commands** in 35 command modules over 52 engine modules. Full component diagram, IPC tables per domain, the anchor mechanism and the security model: [`ARCHITECTURE.md`](ARCHITECTURE.md).

---

## Where your data lives

`<app data>` = `~/Library/Application Support/com.ekin.aetheros/` on macOS.

| Data | Location |
| --- | --- |
| **Your notes** (vault) | the folder you choose — plain `.md` files |
| Note versions | `<vault>/.git` (a normal Git repository; `.gitignore` written for new repos) |
| Trashed notes and folders | `<vault>/.trash/` |
| Study progress, review log | `<app data>/study/` |
| Vault connection | `<app data>/config.json` |
| Project folders | `<app data>/project_dirs.json` |
| Access to your folders, added places | `<app data>/files/` |
| AI provider settings, Claude and OpenRouter keys | `<app data>/ai/ai_config.json` |
| Vector embeddings | `<app data>/vectors/` |
| Memory facts, chat sessions + summaries | `<app data>/memory/facts.json`, `memory/conversations/` |
| AI Notes | `<app data>/aether/notes/` |
| Agent settings, audit log | `<app data>/intel/settings.json`, `intel/audit.jsonl` |
| Calendar, reminders | `<app data>/calendar/` |
| Task boards | `<app data>/tasks/` |
| Note-task parse cache | `<app data>/vaulttasks/cache.json` |
| Focus sessions | `<app data>/focus/sessions.jsonl` |
| Clipboard history | `<app data>/clipboard/` (`history.db`, `images/`, `settings.json`) |
| Search index, recents | `<app data>/search/` (`index.db`, `recents.json`, `settings.json`) |
| History setting | `<app data>/history/settings.json` |
| Plugins | `<app data>/plugins/` (packages, `.data/<id>/`, `state.json`) |
| Recent exports | `<app data>/export/recents.json` |
| Sync state (+ `key.bin` only with "remember on this device") | `<app data>/sync/` |
| Setup state, daily-note and general preferences | `<app data>/onboarding.json`, `vault_prefs.json`, `general_prefs.json` |
| Log, crash reports | `<app data>/logs/aether.log`, `crash-reports/` |
| UI preferences (theme, accent, pins, layout) | webview `localStorage` (`aether-*` keys) |

Settings → Data & Privacy lists these with sizes and can reset app data (the folder is moved aside, never deleted; the vault is never touched).

**Media in notes:** `![alt](path)` and `![[file.png|300]]` images show in the editor; the rendered previews (Search, AI Notes, exports) also play video, audio and PDF and understand `![[file.png|300]]`. Paths resolve relative to the note, the vault root, or `attachments/` / `assets/` folders, and the files are read through Rust from inside the vault. Web images in AI answers and plugin panels load only when you click them.

**Privacy:** outbound requests go only to `localhost:11434` (Ollama), `https://api.anthropic.com` or `https://openrouter.ai` (when you use a model there with your key), `https://api.github.com/repos/EkexDon/AETHER-OS/releases/latest` (update check), GitHub for an update you ask for and the repositories you clone, fetch or push, URLs you clip or open, and HTTPS hosts a plugin was granted. No telemetry; crash reports stay local.

---

## Contributing

The codebase is built so features can be added without editing each other's files. To add a feature `<feature>`:

1. **Rust** — engine in `src-tauri/src/engine/<feature>.rs` (`Result<T, AetherError>`, `#[cfg(test)]` with `tempfile`), commands in `src-tauri/src/commands/<feature>_commands.rs` (`Result<T, String>`), and one line each at the `@anchor:*:<feature>` comments in `engine/mod.rs`, `commands/mod.rs` and `lib.rs` (state field, init, manage, handlers). Resolve every UI path inside the vault / project / data roots and reject escapes.
2. **Types & IPC** — `src/types/<feature>.ts` and `src/lib/ipc/<feature>.ts` (wrappers over `call` / `listenSafe`), exported from `src/types/index.ts` and `src/lib/ipc.ts` at their anchors.
3. **Mock** — `src/lib/mock/<feature>.ts` with a handler for **every** command, registered in `src/lib/mock/backend.ts`. `backend.test.ts` fails otherwise.
4. **UI** — a view in `src/views/registry.tsx` (+ its mode in `src/views/modes.ts`), commands with shortcuts in `src/lib/commands/registry.ts`, a settings section in `src/settings/registry.tsx`, status items in `src/shell/statusbar/registry.ts`. Use the primitives from `src/ui/` and tokens only.
5. **Tests & docs** — Vitest next to the file, pure logic in `src/lib/<feature>/`; a `docs/features/<feature>.md` (what, why, how, data location, IPC table); run `npm run check`.

The binding rules are in [`docs/dev/SWARM-CONTRACT.md`](docs/dev/SWARM-CONTRACT.md); UI recipes in [`docs/dev/DESIGN-SYSTEM.md`](docs/dev/DESIGN-SYSTEM.md).

---

## License

Private project. Not yet open-sourced.
