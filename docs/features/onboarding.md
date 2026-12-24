# Onboarding, Settings & Help (`onboarding`)

## What

- **First start**: five short steps under a moving sky: Hello → Notes → Code → Agent → Make it yours. Each one asks for a single thing and can wait; *Skip setup* leaves at any time.
- **First steps on Today**: a card with four things to try. They tick themselves off and disappear.
- **Settings**: grouped by what they are about, with a search that knows the words of every row.
- **Guidance instead of silent failures**: opening the agent without a model says so and offers *Set up a model*, with commands to copy, a retry and downloads.
- **Updates**: a manual check, download and installation inside the app, an optional daily check, and a "What's new" note after a version change (from the bundled `CHANGELOG.md`).

## Why

A new person needs a folder for notes and one for code. Everything else, the agent included, is optional and explains itself where it is used.

## How to use

| Action | Where / shortcut |
| --- | --- |
| Run the setup again | Palette (⌘K) → "Run setup again", or Settings → General |
| Between the steps | The names on the arc, ⌘↵ to go on |
| Fix local AI | The hint in the agent panel, *AI models* in the status menu, or palette → "Help: fix the local AI setup (Ollama)" |
| What's new | Palette → "Help: what's new", Settings → About & Updates / General |
| Check for updates | Palette → "Check for updates" (opens Settings → About & Updates) |
| Keyboard cheat sheet | Palette → "Copy keyboard cheat sheet (Markdown)", or Settings → Shortcuts → Copy / Save as note |
| Data & privacy | Palette → "Data & privacy settings", or ⌘, → Data & Privacy |

The commands live in the "Help" group of the palette and the shortcuts
overlay. They have no key binding of their own (the global combos are
reserved for daily actions).

### Steps

1. **Hello**: what AETHER is, in one sentence.
2. **Notes**: folders with notes that were found (Obsidian `.obsidian/`, NoPes `.nopes/`, plain folders with ≥ 5 Markdown files; searched in `~/Documents`, `~` at depth 2 and Obsidian's iCloud folder), *Choose another folder…*, or a new one at `~/Documents/AETHER Notes`. A new folder starts with `Welcome.md` (the places and five keys), `How notes work.md`, today's note, an example project and a Markdown cheat sheet. When nothing was found, the new folder is offered right away.
3. **Code**: folders with Git projects that were found, or one of your choice.
4. **Agent**: on this computer (Ollama: status, commands, a model that fits the memory, downloads with progress) or in the cloud (a key for Claude or OpenRouter).
5. **Make it yours**: light, dark or like the system, a color, and the daily update check (off by default).

Model downloads live in a store, so they keep running (and show progress
everywhere) while the wizard or settings are closed.

### Settings sections

| Section | Contents |
| --- | --- |
| General (order 5, first) | Start view, agent panel on start (remember / open / closed), confirm on quit with running terminals (default on), interface language (English, read-only), run setup again, "What's new" toggle |
| Vault | Folder with Browse, status (notes, tasks, tags, links), Reveal in Finder, create a starter vault, find existing vaults, daily-note folder & file-name pattern |
| AI Providers | Default provider, Ollama connection (fixed `http://localhost:11434`), default model from installed models, download any model by name with progress, OpenRouter key (save / test / remove) and default cloud model, embedding model (any installed or named Ollama model; switching clears the vector index and asks for a re-index) + download, "Index vault" |
| Editor | Note editor text size (13–22 px) and line width (560–1120 px), applied instantly; external editor for projects |
| Shortcuts (70) | Every registry command and editor shortcut, searchable, "only with a shortcut", click to run, copy cheat sheet (Markdown table), save it as a vault note |
| Data & Privacy (80) | Where the data lives (vault, data folder with per-item sizes), what leaves the machine, crash reports (view / copy / delete all), application log (frontend-only filter, copy), reset app data |
| Updates (90) | Installed version, check now, release card with notes, "Update now" with progress, "Restart to finish" (or the release page when the copy cannot replace itself), daily check toggle, "What's new" |
| About (1000) | Mark, version, links (GitHub, releases, tutorial), credits of major OSS dependencies with licenses, license note |

**Reset app data** (danger zone, double confirmation: checkbox, then typing
`RESET`) moves the whole data directory to
`<data_dir>-backup-<YYYYMMDD-HHMMSS>`, recreates it empty (optionally copying
back the vault connection `config.json` and `vault_prefs.json`), clears the
`aether-*` localStorage keys and restarts the app. Nothing is deleted and the
vault folder is never touched. In the browser preview the mock is reset and
the page reloads.

## Where data lives

| Data | Location |
| --- | --- |
| Wizard state `{ completed_at, version_seen, skipped_steps }` | `<data_dir>/onboarding.json` |
| Daily-note folder & pattern | `<data_dir>/vault_prefs.json` (read by the vault reader for every daily note) |
| Confirm on quit with running terminals | `<data_dir>/general_prefs.json` (`{ confirm_quit_with_terminals }`) |
| Start view, agent panel on start, auto update check + last check time, "What's new" toggle, editor font size / line width | localStorage `aether-onboarding-prefs` |
| Editor typography | CSS variables `--editor-font-size` / `--editor-line-width` on `<html>`, read in `src/styles/views/onboarding.css` (`.editor-body`, `.editor-body .ProseMirror`) |
| Changelog | `CHANGELOG.md` at the repo root, compiled in with `include_str!` |

`<data_dir>` is `~/Library/Application Support/com.ekin.aetheros` on macOS.

## IPC

| Command | Input | Output |
| --- | --- | --- |
| `cmd_onboarding_get_state` | — | `OnboardingState` (`completed_at: null` on first run; a corrupt file counts as first run) |
| `cmd_onboarding_set_state` | `onboarding: OnboardingState` | validated `OnboardingState` |
| `cmd_onboarding_create_vault` | `path` (absolute, inside `~`, new or empty) | `VaultInfo { path, name, note_count, kind }` — does not connect it |
| `cmd_onboarding_detect_vaults` | — | `VaultInfo[]` (NoPes → Obsidian → plain, by note count) |
| `cmd_onboarding_suggest_vault_path` | — | free `~/Documents/AETHER Vault[ n]` |
| `cmd_onboarding_system_profile` | — | `{ total_ram_gb, cpu_cores, physical_cores, arch, os }` |
| `cmd_onboarding_pull_model` | `name` | `PullOutcome { name, cancelled }`; streams `ollama-pull-progress { name, status, completed, total }` |
| `cmd_onboarding_cancel_pull` | `name` | `bool` (was running) |
| `cmd_onboarding_get_vault_prefs` / `set_vault_prefs` | `prefs: { daily_folder, daily_filename_pattern }` (`/` in the pattern = sub-folders, e.g. `YYYY/MM/YYYY-MM-DD`) | `VaultPrefs` |
| `cmd_onboarding_get_general_prefs` / `set_general_prefs` | `prefs: { confirm_quit_with_terminals }` | `GeneralPrefs` |
| `cmd_onboarding_reveal_vault` | — | reveals the connected vault in the file manager |
| `cmd_onboarding_data_locations` | — | `DataLocation[] { name, path, is_dir, size_bytes, description }` |
| `cmd_onboarding_read_app_log` | `maxBytes` (clamped 1 KiB–1 MiB) | `AppLogTail { path, content, size_bytes, truncated }` (whole lines) |
| `cmd_onboarding_read_changelog` | — | bundled `CHANGELOG.md` |
| `cmd_onboarding_reset_app_data` | `keepVault` | `ResetOutcome { backup_path, kept, restarting }`, then `request_restart()` after 1.5 s |

Existing commands used: `cmd_get_health`, `cmd_list_local_models`,
`cmd_list_cloud_models`, `cmd_set_openrouter_key`, `cmd_set_claude_key`, `cmd_list_claude_models`, `cmd_set_vault_path` (+
vault reloads), `cmd_index_vault`, `cmd_create_note`, `cmd_check_for_updates`, `cmd_download_update`, `cmd_install_update`,
`cmd_get_app_info`, `cmd_open_app_data_dir`, `cmd_list_crash_reports`,
`cmd_read_crash_report`, `cmd_clear_crash_reports`, `cmd_browser_open`.

### Security

- New vault paths are canonicalised (deepest existing ancestor, symlinks
  resolved), must lie inside the home folder and contain no `.`/`..`;
  existing non-empty folders are refused and files are created with
  `create_new` (never overwritten).
- Model names are validated (`[A-Za-z0-9][A-Za-z0-9._:/-]*`, no `..`/`//`)
  before they reach Ollama; pulls go only to `http://localhost:11434/api/pull`
  (3 s connect / 120 s read timeout, cancellation checked every 250 ms,
  progress events throttled to one per 120 ms plus every status change).
- Only fixed file names inside the data directory are read (`logs/aether.log`,
  `onboarding.json`, `vault_prefs.json`); the reset refuses top-level folders.
- Update checks stay anonymous and are opt-in for the automatic daily check.

## Mock mode

`src/lib/mock/onboarding.ts`: the wizard state starts as a first run so the
wizard shows in the preview; once finished or skipped it is kept in
localStorage (`aether-mock-onboarding`) so reloads do not show it again —
`window.__AETHER_MOCK__.reset()` or "Run setup again" brings it back.
Vault detection returns two fake vaults, created vaults are tracked per path,
pulls stream fake progress over ≈ 3 s and the pulled model then appears in
`cmd_list_local_models`; `does-not-exist` fails like an unknown model.

## Tests

- Rust (`engine/onboarding.rs`, 24 tests): state persistence and validation,
  vault prefs, starter vault layout and content, no clobbering, home-folder
  confinement (incl. symlinks), vault classification and detection, system
  profile, model-name validation, NDJSON line parsing and re-assembly,
  throttling, pulls against a fake chunked NDJSON server (success, errors,
  truncated stream, offline, cancel), pull registry, reset/backup, data
  locations, log tail, bundled changelog.
- Vitest: wizard state machine, version compare and launch decision,
  changelog parser, cheat-sheet generator, model helpers, store (prefs, pulls,
  update check), startup sequence, mock handlers, wizard / guard / guide /
  what's-new components and every settings section.

## Limitations

- Resolved in v0.2 (Wave 3):
  - **Daily-note preferences** are honoured by the vault reader
    (`VaultReader::get_or_create_daily_note`) for Quick Capture, Today, note
    tasks and the agent's `append_daily`; `/` in the pattern creates
    sub-folders on demand.
  - **Embedding model** is configurable in Settings → Models
    (`cmd_get_embedding_model` / `cmd_set_embedding_model`, stored in
    `ai/ai_config.json`); changing it clears the vector index
    (`VectorEngine::clear`) and the toast asks for a re-index.
  - **Confirm on quit with running terminals** is implemented
    (`commands/app_commands.rs`: `quit-requested` event,
    `cmd_quit_confirmed`; dialog in `src/shell/QuitConfirmHost.tsx`, toggle
    in Settings → General). A second ⌘Q within 5 s quits without asking.
  - The overlays are mounted from `src/shell/FeatureHosts.tsx`
    (`onboarding.host`) instead of an invisible status entry.
- **Not implemented:** "show FAB stack" (the shell has no floating action
  buttons since the v0.2 titlebar), spellcheck toggle (the editor sets
  `spellcheck="false"`; there is no setting for it).
- Interface copy is English only; the language row is informational.
