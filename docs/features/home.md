# Today, Pins and Focus

## What

- **Today** (⌘1): the day as an arc. The sun stands at the current time, events are dots on the way, the text below says how much is left. Then: where you left off, what is due, the schedule. In the evening a wrap-up moves what is left to tomorrow and shows projects with changes that are not committed.
- **Pins**: notes, projects, commands, chats and links you need again and again.
- **Focus**: a Pomodoro timer, minutes and streaks, and a mode without anything around.

## How to use

### Today

| Part | What it shows |
| --- | --- |
| Sky | Greeting, what is left, the next event; click a dot to open an event |
| Search field | Opens search (⌘K) |
| Make it yours | Four first steps for new people; they tick themselves off and disappear |
| Pick up where you left off | Last project, note and chat |
| To do | Everything due, from boards and notes; tick it, open it, or plan it |
| Schedule | Events of today and tomorrow |
| Wrap up (after 18:00) | Move the rest to tomorrow, review changed projects |

### Pins

- **Pin**: the pin button on any Continue row, **⌘⇧D** (*Pins: pin current
  note*) for the note open in the editor, the "Pin “…”" button at the top of
  the drawer, or the drawer's **Add pin** form for links (`example.com/x`
  becomes `https://example.com/x`; only http/https) and commands (any
  command from the palette).
- **Unpin**: the × on a pin, **Delete/Backspace** on a focused pin (with
  *Undo* in the toast), or *Pins: unpin current note*.
- **Open**: click or Enter. Note → editor, project → IDE with that folder as
  root, command → runs it, conversation → opens the AI agent panel, link →
  system browser. Pins whose note left the vault or whose command no longer
  exists are marked *Missing*; opening one offers *Unpin*.
- **Reorder**: drag a pin (grip on hover) above/below another pin or into
  another group; or focus it and press **⌥↑ / ⌥↓** (crosses into the
  neighbouring group at the edges). **↑ / ↓** move focus between pins.
- **Groups** (drawer): *New group*, rename (pencil or double-click the name),
  delete (its pins move to the first remaining group; the last group stays).
- **Drawer**: the bookmark icon in the status bar (with the pin count),
  **⌥⌘B** (*Pins: show pins*) or *Manage* on Home. Escape or a click outside
  closes it; it is non-modal, so the app stays usable.

`PinsPanel` (`src/components/home/PinsPanel.tsx`, `variant="compact" |
"full"`) is also mounted in the vault sidebar as a collapsible "Pinned"
section above the note tree (hidden while there are no pins).

### Pomodoro & Focus Mode

- The status bar shows **Focus** when idle; click it (or **⌥⌘T**, *Focus:
  start or pause Pomodoro*) to start a work session. While running it shows
  `mm:ss` in the phase color (accent = focus, green = break, blue = long
  break); click to pause/resume, the arrow skips to the next phase.
- Phases: work (25 min) → break (5) → … → after 4 work sessions a long break
  (15) → work. Breaks start automatically (setting), work always waits for
  you. **Skip** during work logs the minutes focused so far and counts the
  cycle; **Stop** returns to idle and logs a started work session. Sessions
  under one minute are not logged.
- When a phase ends you get a toast and — if enabled and permitted — a
  desktop notification; an optional chime is off by default.
- The timer stores wall-clock timestamps, so it never drifts and a reload
  (or reopening the app) continues exactly; phases that ended while the app
  was closed are completed and logged at their real end time without a
  notification.
- **Focus mode** (**⌘⇧F**) hides the dock, the tabs, the notes sidebar and
  everything in the toolbar except the timer and the way out. Press **Esc
  twice** or click *Exit focus* to leave.
- **Settings → Focus**: focus / short / long break minutes,
  sessions before a long break, auto-start breaks, desktop notifications
  (asks for permission when switched on) and sound (with *Test*), reset to
  defaults.

### Commands

| Command | Shortcut |
| --- | --- |
| Pins: pin current note | ⌘⇧D |
| Pins: unpin current note | — (only when the current note is pinned) |
| Pins: show pins | ⌥⌘B |
| Focus: toggle focus mode | ⌘⇧F |
| Focus: start or pause Pomodoro | ⌥⌘T |
| Focus: skip to next phase | — |
| Focus: stop Pomodoro | — |
| Focus: Pomodoro settings | — |
| Home: open today's daily note | — |

## Where data lives

| Data | Location |
| --- | --- |
| Completed focus sessions | `<app data>/focus/sessions.jsonl` (one JSON object per line: `id`, `started_at`, `ended_at` (RFC 3339, local offset), `minutes`, `kind` = `work`/`break`/`long_break`, `note_path`) |
| Pins | localStorage `aether-pins` |
| Pomodoro settings | localStorage `aether-focus-settings` |
| Running timer | localStorage `aether-focus-timer` (phase, status, `endsAt`, remaining, cycle count) |
| Last run of the notes index | localStorage `aether-home-last-index` |

The focus log is append-only; a line cut off by a crash is skipped on read
and the next write starts a fresh line. `note_path` is metadata only and is
never used to touch the file system.

## IPC

| Command | Input | Output |
| --- | --- | --- |
| `cmd_focus_log_session` | `session: { started_at, ended_at, minutes?, kind, note_path? }` (nested, snake_case) | `FocusSession` |
| `cmd_focus_stats` | `days` (clamped to 1–366) | `FocusStats { today_minutes, today_sessions, streak_days, total_minutes, by_day: [{ date, minutes, sessions }] }` |
| `cmd_focus_list` | `limit` (clamped to 1–1000) | `FocusSession[]`, newest first |

Validation: RFC 3339 timestamps, `ended_at ≥ started_at`, 1 ≤ minutes ≤
1440 and not longer than the span, single-line `note_path` ≤ 4096 bytes.
Statistics count only `work` sessions, attributed to the local date of
`started_at`; the streak is the run of consecutive days with at least one
work session ending today — or yesterday while today has none yet.

Home also reads existing commands: `cmd_list_calendar_events`,
`cmd_list_task_projects`, `cmd_list_tasks`, `cmd_update_task`,
`cmd_get_recent_conversations`, `cmd_get_project_dirs`, `cmd_scan_projects`
(only when no projects are loaded yet), `cmd_daily_note`,
`cmd_append_daily`, `cmd_index_vault`, `cmd_get_vault_notes`,
`cmd_get_vault_stats`, `cmd_agent_open_url`, and — optionally —
`cmd_vault_tasks_list({ filter: { due_before } })` from the Note Tasks
feature (errors are ignored, the section simply stays hidden).

Mock mode (`npm run dev:mock`) seeds 14 days of focus sessions with gaps and
a live streak and validates exactly like the Rust engine
(`src/lib/mock/home.ts`, stats via the shared TS port
`src/lib/home/focusStats.ts`).

## Code map

- Rust: `src-tauri/src/engine/focus_log.rs` (engine + tests),
  `src-tauri/src/commands/home_commands.rs`.
- Pure logic (tested): `src/lib/home/pomodoro.ts` (state machine),
  `reorder.ts` (pin ordering), `focusStats.ts`, `agenda.ts`, `dueTasks.ts`,
  `recent.ts`, `pinActions.ts`, `focusMode.ts`, `format.ts`, `notify.ts`.
- Stores: `src/lib/focusStore.ts`, `src/lib/pinsStore.ts`,
  `src/lib/homeStore.ts`; commands in `src/lib/home/commands.ts`.
- UI: `src/components/Dashboard.tsx` and `src/components/home/*`
  (`HomeBlock`, `TodayBlock`, `ContinueBlock`, `FocusBlock`, `FocusChart`,
  `VaultBlock`, `PinsPanel`, `PinsDrawer`, `PinButton`, `statusItems`,
  `FocusSettings`), styles in `src/styles/views/home.css` (formerly
  `dashboard.css`).
- The timer engine (`useFocusEngine`) runs inside the always-mounted status
  bar timer, which also owns the double-Escape listener.

## Limitations

- Resolved in v0.2 (Wave 3): opening a pinned or recent **conversation**
  loads exactly that chat into the agent panel via `openConversation(id)`
  (`src/lib/agentChatBus.ts`); `PinsPanel` is mounted as a collapsible
  "Pinned" section at the top of the vault sidebar (`VaultSidebar.tsx`,
  hidden without pins); the status bar's *Index* item runs Home's
  `runIndex`, so "Last indexed" is recorded for both.
- Desktop notifications exist only in the Tauri app; the browser preview uses
  in-app toasts.
- The timer ticks while the status bar is mounted (always, in the app shell).
