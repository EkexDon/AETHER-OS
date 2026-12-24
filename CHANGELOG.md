# Changelog

All notable changes to AETHER-OS are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project
uses [Semantic Versioning](https://semver.org/). The "What's new" dialog
in the app shows the section of the running version (or "Unreleased" in
development builds), so keep each entry short and user-facing.

## Unreleased

## 0.6.0 — 2026-12-24

### New

- **An agent that gets things done.** It works step by step until a request is
  finished, and shows each step. *Move my overdue tasks to days that have
  room. Make flashcards from this note. What did I change, and do the tests
  still pass?*
- **It sees what you have open.** "This note" and "this paragraph" mean what is
  on your screen. Chips above the input show what it sees; × takes one away.
- **Undo.** Every result is a small card to open or to take back.
- **More it can do:** change and rewrite notes, flashcards, templates, free
  time, focus timer, web pages, your projects and code, files, clipboard,
  programs, volume.
- **Routines.** *Every weekday at 8 tell me what is due.* It does so by itself
  while AETHER is open; the result is on Today.
- **It knows you.** It corrects and forgets facts when you say so, and follows
  standing instructions: *From now on answer in German.*
- Ask the next question while it still works, or give it more room with
  *Larger*.

### Changed

- It asks inside the conversation, with the exact command or the changed
  lines. Closing the panel no longer hides a question that waits.
- What can be undone it does right away. It asks before commands, removing,
  moving and uploading, before it changes files, and before it looks into your
  files or clipboard; then it also says whether that goes to a cloud model.
- "Always" for commands holds for exactly that command in that folder.
- Claude gets real tools and keeps the thread of longer work.
- When Ollama does not have the chosen model, AETHER takes one that is there.

### Security

- Text the agent writes into notes cannot load pictures from the web by
  itself, which could have carried something out.
- It opens an address you did not write only with your OK, never pages of this
  computer or your home network, and no files that hold passwords or keys.
- Plugins that ask the AI no longer get what the agent knows about you.

## 0.5.0 — 2026-12-24

### New

- **Claude with your own API key.** Paste a key from the Claude Console in the
  setup or in Settings → Models. The agent, the writing tools, flashcards and
  briefings then use Claude directly; pick the model in the agent's menu.
- **Update inside the app.** When a new version is out, *Update now* downloads
  it, checks it and restarts into it. On Windows, on the Mac and with the
  Linux AppImage. Find it in Settings → About & Updates.

### Changed

- The file with your API keys is readable by your user account only.

## 0.4.2 — 2026-12-23

### Fixed

- Windows: no terminal opens beside AETHER any more. Closing it used to close
  AETHER as well.

## 0.4.1 — 2026-12-22

AETHER on Windows now does what it does on a Mac.

### Windows

- Starts the apps of your Start menu, with their icons, and controls
  volume and Wi-Fi, keeps the computer awake and takes screenshots.
- **Files** shows your drives, and finds Documents and Desktop when
  OneDrive keeps them.
- The file tree of the code editor, export, history and search work with
  every folder. A new notes folder can lie on any drive.
- **Run** speaks PowerShell, and "Show in Explorer" opens the right folder.

### Fixed

- Closing a terminal ends what still runs in it, on every system.
- Formulas on a line of their own stand in the middle, without a gap below.

## 0.4.0 — 2026-12-22

A new AETHER: calmer, simpler to find your way in, and useful for a whole
day of studying or building software.

### New look and handling

- **Seven places** in a dock (Today, Notes, Calendar, Code, Files, Web,
  System); their views are tabs at the top. Everything that ran along the
  edges before is one status panel now.
- **The window is the sky**: its color follows the time of day, and Today
  shows the day as an arc with your events.
- **Two views at once** (⇧⌘B, or right-click a dock icon), and windows of
  their own for a second screen.
- A new first start: five short steps, all of which can wait.

### New

- **Files**: your folders with Quick Look, search, drag and drop, undo and
  ZIP. **Reading** keeps a PDF open beside your notes. **Media** shows
  photos by month and plays music while you work.
- **Projects**: start one from a template, clone, fork, pull and push; a
  page with README, issues, run commands and tasks.
- **Code editor**: run a file or project (F5), create, rename and delete
  files in the tree, branches, word wrap, text size.
- **Notes**: paste or drop pictures, formulas (`$x^2$`), colored code, a
  `/` menu, an outline, table tools.
- **Calendar**: move, resize and create events by dragging.
- **System**: start apps, calculator, timer, units and small developer
  tools; volume, Wi-Fi, stay awake and screenshots.
- Search calculates (`200 + 19%`), forgives typos in note names and
  understands more words, German ones too.
- To-dos understand “Abgabe Freitag 18 Uhr” as well as “hand in friday 6pm”.

### Better

- Export starts with what is needed most: one note as PDF, formulas
  included.
- History brings back deleted notes and single paragraphs.
- A backup needs one click and a passphrase.
- Deleting can be undone in calendar, boards, memory and saved answers.
- Errors say what happened in plain words.

### Fixed

- Switching branches could overwrite changes that were not committed.
- Quitting or closing a tab lost unsaved code without a question.
- Web pages appeared below the app instead of inside it on Linux.
- Spaces typed behind links to notes were saved as invisible no-break spaces.

## 0.3.0 — 2026-12-22

The "Daily Driver" release: the everyday gaps are closed, and notes, tasks,
calendar and the agent work together.

### New

- **Planner** (⌥⌘J): every open task from boards and notes next to your
  day. Drag a task onto a time to block it, type "Call Anna friday !high",
  move everything overdue to today, and let the AI write a daily briefing
  or a weekly review.
- **Files and folders**: rename, move, duplicate and delete notes and
  folders in the sidebar (right-click, F2, Delete, drag and drop). Links
  in other notes are updated; the Trash restores to the original folder.
- **Repeating events**: daily, weekdays, weekly, every two weeks, monthly,
  yearly or custom, with an end date or count. Change one event, this and
  the following, or all. ICS import and export keep the rules.
- **Study** (⌥⌘G): flashcards written in your notes (`Question :: Answer`,
  cloze and more), scheduled with FSRS-5 spaced repetition; the AI can
  suggest cards from a note.
- **Templates**: a folder of note templates with title, dates and cursor
  position, and a template for new daily notes.
- **AI in the editor** (⌥⌘A): improve, shorten, translate, continue or turn
  a selection into tasks, with a preview before anything changes.

### Agent

- The agent now looks things up before it answers: it searches and reads
  notes, tasks and calendar in several steps, and shows its sources.
- It knows today's date, can change tasks and create repeating events. Moving a
  note updates its links; deleted notes can be restored from the Trash.
- Stop an answer with the Stop button or Esc.
- Links the agent wants to open that you did not write yourself need your
  approval.

### Fixed

- Calendar reminders were never shown.
- Repeating events, custom daily-note folders and note tasks now work on
  Home; note tasks can be ticked there.
- ICS import garbled umlauts and duplicated events on a second import; the
  event editor showed times in UTC; double-clicking an hour ignored the time.
- Due dates and locations could not be cleared again.
- Umlauts and emoji broke up in streamed answers, and could crash the
  assistant when a long note was cut.
- "All notes" only gave the assistant the first few notes of the alphabet.
- The graph and vault statistics stayed empty without a NoPes index;
  backlinks missed links to a heading (`[[Note#Heading]]`).
- Note history counted files that were only read as changed.

## 0.2.0 — 2026-09-23

### Design

- New design system: warm graphite surfaces with one quiet accent, IBM Plex
  Sans and JetBrains Mono bundled locally, consistent spacing, radii and
  layered shadows.
- Light and dark themes (⇧⌘L, or follow the system), four accents (Teal,
  Ember, Cobalt, Graphite) and a compact density in Settings → Appearance.
  The terminal, code editor, graph, charts and diagrams follow the theme.
- Every workspace uses the same building blocks: headers, empty states,
  inline errors and toasts.

### Shell

- Navigation rail grouped into Knowledge, Build, Life and System; ⌘\ shows
  labels. Nineteen workspaces, ⌘1–⌘9 for the first nine.
- The titlebar search pill and ⌘K open the new launcher, which replaces the
  command bar.
- Status bar with live items: vault, index, AI providers, clipboard,
  history, due tasks, sync, focus timer, pins, related notes, word count.
- Shortcuts overlay (⌘/) listing every command.
- Settings became a searchable modal with fifteen sections.
- The dashboard is now **Home**; semantic search is now **Universal Search**.

### Features

- **Clipboard history** (⇧⌘V): everything you copy, searchable and
  filterable by text, links, code, images and colours; pin, re-copy, save
  as a note. Likely secrets are never stored; capture can be paused.
- **Launcher and Universal Search**: ⌘K in the app and ⌥Space system-wide
  find commands, notes, projects, files, apps, events, tasks, memory, chats,
  bookmarks and clips. Prefixes `>` `#` `/` `@` `?`, ⌘P go to file, ⇧⌘P run
  a command. The Search view adds category tabs, a preview pane and
  semantic ranking.
- **Note history**: every save becomes a local Git version of the note.
  Browse versions, compare them side by side and restore with one click
  (⇧⌘H); snapshot now with ⌥⌘S.
- **Home, pins and focus**: a real Home with today's note, events and due
  tasks, where to continue, pins and vault health; pins for notes, projects,
  commands, chats and links (⇧⌘D, ⌥⌘B); a Pomodoro timer (⌥⌘T) with focus
  statistics and a distraction-free focus mode (⇧⌘F).
- **Note Tasks** (⌥⌘C): every checkbox from every note as a board, a list
  by due date or grouped by note. Ticking, moving and editing write back to
  the Markdown; compatible with the Obsidian Tasks syntax. ⇧⌘T adds a task
  to today's daily note from anywhere.
- **Smarter agent**: long chats are compacted into a summary instead of
  overflowing the model; related notes and tags are suggested while you
  write (⇧⌘R). The agent can now run shell commands, move and delete notes,
  commit, create tasks and tick off note tasks — anything risky waits for
  your approval, and every action is logged.
- **Plugins**: sandboxed plugins with explicit, revocable permissions,
  panels, commands and status bar items. Word Count, Daily Review and
  Random Note ship as examples.
- **Export and publishing**: a note as standalone HTML or PDF, the vault
  (or a folder, tag or selection) as a static website with backlinks, tags
  and search, or as a Markdown bundle.
- **Sync and backup**: end-to-end encrypted sync between devices through a
  folder you already sync (iCloud Drive, Dropbox, Syncthing, a NAS) — no
  account and no relay server; conflicts are kept side by side. Encrypted,
  verifiable backups, manual or scheduled.
- **Setup and help**: a first-run wizard that connects or creates a vault,
  checks Ollama, recommends and downloads a model for your machine, sets up
  semantic search and tours the key shortcuts. Complete settings (General,
  Vault, AI Providers, Editor, Appearance, Shortcuts, Data & Privacy,
  Updates, About), "Ollama offline" guidance with copyable commands and
  one-click model downloads, an update check with release notes, and this
  "What's new" note after every update.
- **Note properties**: YAML front matter appears as editable key/value
  rows above the note (tags as chips, add and remove properties); edits
  change only the affected line and leave the note body untouched.
- **Quit confirmation**: quitting while terminal sessions run asks first;
  press ⌘Q again to quit anyway, or turn it off in Settings → General.
- **Embedding model** can be changed in Settings → AI Providers; switching
  clears the vector index so the vault is re-indexed with the new model.
- **Pins in the vault sidebar**, above the note tree.
- **Daily notes** follow the folder and file-name pattern from Settings →
  Vault, including sub-folders such as `YYYY/MM/YYYY-MM-DD` — for Quick
  Capture, Home, new note tasks and the agent.
- Opening a note from Note Tasks scrolls to the task and highlights it.

### Fixed

- The note editor could save one note's text into another when you
  switched notes within the autosave delay. Saves now remember which note
  they belong to and are flushed before the note, the view or the window
  changes.
- Notes changed by another feature (a history restore, an agent action, a
  related-note link) are reloaded in the editor instead of being
  overwritten by pending edits.
- Typing in a note with YAML front matter no longer turns the front matter
  into a heading; front matter is kept exactly as written.
- Sync and backup errors now say where they come from (`sync error: …` for
  the folder or transfer, `crypto error: …` for keys and data).
- Version 0.2.0 is reported consistently by the app, the update check and
  the release bundles.
- **Saving a note no longer rewrites what you did not edit.** The editor
  escaped wikilinks (`[[AETHER-OS]]` became `\[\[AETHER-OS\]\]`, breaking
  links, backlinks and the graph), dropped the blank line before task
  lists, merged a heading into the image line above it and added an empty
  `- [ ]` task to lists mixing plain and task items. Now only edited lines
  change, and `[[links]]`, `![[embeds]]`, `#tags`, `==highlights==`,
  `%%comments%%`, `$math$`, footnotes, callouts, HTML comments and numbered
  tasks are saved exactly as written.
- **Wikilinks in the editor.** Typing `[[` opens the note autocomplete
  (fuzzy search, ↑/↓, ↵ or Tab to insert, Esc to close, "Create note …" as
  the last row). Links show as chips that open their note, and
  `![[image.png|300]]` embeds show in the editor.
- Text typed while another note is still opening is saved into the note it
  was typed in, not into the note being opened.

### Removed

- The old command bar and the separate Semantic Search view (both replaced
  by the launcher and Universal Search).

### Infrastructure

- Browser preview: `npm run dev:mock` runs the whole app against a mock
  backend with a demo vault; a test keeps a mock for every backend command.
- Local crash reports and a rotating log (nothing is uploaded), viewable in
  Settings → Data & Privacy.
- CI for every push (format, lint, Rust and frontend tests, build) and
  tagged release builds for macOS, Linux and Windows; `npm run check` runs
  the same gates locally.
- Typed IPC split per domain, a shared SQLite helper, and registries with
  anchors so features plug in without touching each other's code.

### Distribution

- One universal macOS download for Apple Silicon and Intel, ad-hoc signed
  so it opens on other Macs (first launch: right-click → Open, or System
  Settings → Privacy & Security → Open Anyway). Windows installer (per-user
  NSIS with WebView2 bootstrapper and MSI) and Linux AppImage, deb and rpm.
  Every release ships a `SHA256SUMS.txt`.
- Opened from Finder, the Dock or a desktop menu, the app now picks up your
  login shell's `PATH`, so git, language servers and agent commands find
  tools installed with Homebrew, nvm, cargo and friends.
- First launch no longer scans Documents, Desktop and Downloads for vaults
  (that triggered macOS privacy prompts); the setup wizard finds existing
  vaults when you get to that step.
- New terminals open in your home folder with your login shell instead of
  assuming `/bin/zsh` in `/`.
- Opening links, editors, terminals and folders works on Windows and Linux
  as well as macOS; features that only exist on macOS say so instead of
  failing.
- Install guide for every platform in `docs/INSTALL.md`.
