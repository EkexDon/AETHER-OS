# AETHER: a day, from the first start to the evening

This guide follows a normal day. The second half explains every place in a few lines and is there to look things up. Keys are written for the Mac; on Windows and Linux, ⌘ is Ctrl and ⌥ is Alt.

- [The first start](#the-first-start)
- [How the app is built](#how-the-app-is-built)
- [A day with AETHER](#a-day-with-aether)
- [Every place in short](#every-place-in-short)
- [Keys](#keys)
- [When something does not work](#when-something-does-not-work)

---

## The first start

![The first start](tutorial/images/first-start.png)

Five short steps, all of which can wait:

1. **Hello.**
2. **Notes.** Choose a folder with Markdown files (an Obsidian vault works as it is), or let AETHER make a new one.
3. **Code.** Choose the folder your projects live in. AETHER suggests the usual ones.
4. **Agent.** The agent is optional. It runs on your computer through [Ollama](https://ollama.com), or in the cloud with an API key for Claude or OpenRouter.
5. **Make it yours.** Light or dark, and a color.

Changed your mind? ⌘K → *Run setup again*.

---

## How the app is built

![Today](tutorial/images/today-light.png)

- **The dock** on the left has seven places: Today, Notes, Calendar, Code, Files, Web, System (⌘1–⌘7).
- **The tabs** at the top are the views of the place you are in. ⌥⌘← and ⌥⌘→ switch between them; "More" holds the rare ones.
- **Top right**: search, new, status, and the agent.
- **The window is the sky.** Its color follows the time of day.

Two views at once: right-click a dock icon and choose **Open beside**, or press ⇧⌘B. Drag the line between them, swap the sides, or close the right one. Calendar, terminal, files, media, tools and activity also open in a window of their own, for example on a second screen.

![Two views side by side](tutorial/images/split.png)

---

## A day with AETHER

### Morning: what is today?

Open **Today**. The arc is your day: the sun stands where the time is, dots are your events. Below you find where you left off (project, note, chat), what is due, and your schedule.

Type what you have to do as you would say it, for example `Hand in exercise 3 friday 18:00 #uni !high`. ⇧⌘T opens the same field from anywhere.

**Planner** puts all open tasks next to your day. Drag one onto a time to give it a place.

### Lecture: writing along

⌘N makes a note, ⇧⌘N drops a single thought into today's note without leaving what you do. In the editor:

- `/` opens a menu with headings, lists, tables, code, formulas and more. German words work too (`/formel`).
- Paste a screenshot or drop a file: it is stored next to your notes and shown in place.
- `$e^{i\pi}$` becomes a formula; a click changes it. Code blocks with a language are colored.
- `[[` links to another note. Below each note you see who links to it.
- Select text and press ⌥⌘A to improve, shorten or translate it. You see the change before it happens.

![Writing a note](tutorial/images/notes.png)

### Afternoon: the project

**Code → Projects** shows your Git folders. **New project** starts one with a README and something that runs; **Clone** brings one from GitHub. A project page has everything in one place: branch and changes, run commands, README, issues, your tasks and the notes that mention it.

![A project](tutorial/images/project.png)

**Open editor** leads to the files. **Run** (F5) saves and starts the open file or the project in the terminal below. In the tree, right-click for a new file or folder, rename or trash, or use the buttons above it; ⌘P finds a file, *Search* finds text in all of them, *Git* shows what changed and commits it. The terminal opens in the project folder.

### In between: files, music, small sums

**Files** shows your folders; the first time, your computer asks whether that is all right. Space looks into a file, Enter opens it, moves can be undone. **Read beside** keeps a PDF or text open next to your notes, even when you go elsewhere. **Media** has photos by month, films, PDFs and music that keeps playing while you work.

Sums go straight into search (⌘K → `200 + 19%`). More of that is in **System → Tools**: a timer, units, and helpers such as JSON, Base64, JWT, hashes and Unix time.

### Asking instead of searching

⌘J opens the agent. It sees what you have open and works on it: *summarise this note*, *make flashcards from it*, *make the selection clearer*. It also knows your tasks, calendar, projects and files: *move my overdue tasks to days that have room*, *what did I change in the project, and do the tests still pass?* You see each step, and what it changed has an **Undo**. Before it runs a command, removes or uploads something, it asks.

Tell it about yourself and it remembers: *Lena is my thesis partner*. *From now on answer in German* holds for every conversation. *Every weekday at 8 tell me what is due* makes a routine; the result waits for you on Today. All of it is in *Settings → Agent*.

![The agent](tutorial/images/agent.png)

### Learning for the exam

A line like `Big-O of binary search :: O(log n)` in any note is a flashcard. **Notes → Study** asks you exactly when you are about to forget it.

![Study](tutorial/images/study.png)

### Evening

After six, Today offers a wrap-up: move what is left to tomorrow, and look at projects with changes that are not committed yet.

---

## Every place in short

### Today

| View | What it does |
| --- | --- |
| Today | The day at a glance, to-dos, schedule, where you left off |
| Planner | All open tasks beside the day; drag to plan; briefing and weekly review with the agent |
| Focus | A Pomodoro timer for one task, minutes and streaks (⌥⌘T starts and pauses) |

### Notes

| View | What it does |
| --- | --- |
| Notes | The editor, with the tree of your folders on the left (⇧⌘S hides it) |
| Study | Flashcards with spaced repetition, suggestions from a note |
| Graph | The map of your links |
| Saved answers | Answers of the agent you kept |
| Memory | What the agent always knows about you; you decide what stays |
| History | Every version of every note, compare and bring back |
| Export | PDF, HTML, a website, or a bundle of Markdown files |

### Calendar

| View | What it does |
| --- | --- |
| Calendar | Month, week and day; repeating events, reminders, ICS import and export |
| Boards | Projects as columns with cards |
| To-dos | Every `- [ ]` from every note; ticking it here ticks it in the note |

### Code

| View | What it does |
| --- | --- |
| Projects | Your Git folders, new, clone, fork, pull and push |
| Editor | Files, search, Git, and language support where a language server is installed |
| Terminal | Tabs with your own shell |

### Files

| View | What it does |
| --- | --- |
| Files | Folders and drives, search, Quick Look (Space), drag and drop, trash |
| Media | Photos, films, music, PDFs without the folders |
| Reading | A document that stays open while you write; the last ones are a click away |

AETHER never opens hidden folders, keys or system folders. *Settings → Data & Privacy* takes the access back.

### Web

A browser with tabs and bookmarks, and the usual keys (⌘L, ⌘T, ⌘W, ⌘R). The scissors turn the open page into a clean note.

### System

| View | What it does |
| --- | --- |
| Apps | Everything installed, one click to start (Mac) |
| Tools | Calculator, timer and stopwatch, units, developer helpers |
| Activity | Processor, memory, disks, network; end a process |
| Clipboard | What you copied before; passwords are not kept |
| Sync & Backup | Encrypted sync through a folder you already have, and backups |
| Plugins | Small additions with clear permissions |

### Always at hand

- **Search** (⌘K, from anywhere ⌥Space). `>` finds only commands, `/` files, `#` tags, `@` people and memory.
- **Status** (the sliders, top right): volume, Wi-Fi, stay awake, screenshot, split view, light and dark, and everything that runs in the background. A dot says that something needs you.
- **Pins** (⇧⌘D pins the open note, ⌥⌘B shows them).

---

## Keys

⌘/ shows all of them, *Settings → Shortcuts* can search and print them.

| Key | What it does |
| --- | --- |
| ⌘1 … ⌘7 | The seven places |
| ⌥⌘← ⌥⌘→ | Previous, next tab |
| ⌘K · ⌘P · ⇧⌘P | Search · files · commands |
| ⌘N · ⇧⌘N · ⇧⌘T · ⌥⌘N | New note · quick thought · to-do · event |
| ⌘J | Agent |
| ⇧⌘B · ⇧⌘S | Split view · notes sidebar |
| ⇧⌘F · ⌥⌘T | Focus mode · Pomodoro |
| ⇧⌘L · ⌘, | Light or dark · settings |

---

## When something does not work

### The agent does not answer

It needs a model. Open the agent (⌘J): when Ollama is not running, it says so and shows the commands to install and start it. A cloud model works with an API key for Claude or OpenRouter in *Settings → Models*.

### The agent does not take actions

Small models often ignore the action format; the model menu of the panel says so. Switch to `llama3.1`/`qwen2.5` or a cloud model with `/model`.

### Semantic search finds nothing

Build the index: status menu → *Search index*, or *Settings → Models → Index notes*. It needs Ollama with the embedding model (default `nomic-embed-text`: `ollama pull nomic-embed-text`). If you changed the embedding model, the old index was cleared — index again. Keyword search in the launcher works without it.

### ⌥Space does not open the launcher

Another app owns the combination. *Settings → Search* shows why registration failed; pick another accelerator (e.g. `CommandOrControl+Shift+Space`).

### ⌘Q asks "terminal sessions are running — quit anyway?"

That is the quit confirmation. Quit, press ⌘Q again within a few seconds, or turn it off in *Settings → General*.

### A note looks wrong or an edit went bad

Open History (⇧⌘H in the editor), pick the last good version and *Restore this version*. The restore is itself a version, so it can be undone.

### A to-do will not toggle ("This note changed on disk")

The line was edited elsewhere since the list was loaded. The view has rescanned — try again.

### Sync says *Locked* or asks for the passphrase

Sync keys live in memory only, so after every start you unlock once (⌘K → *Sync: unlock*), unless you enabled *Remember on this device*. After a passphrase change on another device, every device asks for the new one.

"The sync folder is not reachable": is the drive connected, is iCloud or Dropbox running? "Decryption failed": a file in the sync folder was changed or belongs to another passphrase.

### A plugin shows *Failed*

The card shows the activation error; fix the plugin and press **Retry** or **Reload** (⌥⇧⌘R).

### The terminal is garbled

Press the reset button in the top right of the Terminal view.

### I want to start over

Settings → Data & Privacy → *Reset app data*. The data folder is moved aside (not deleted) and your notes stay untouched. To see the first steps again without resetting: ⌘K → *Run setup again*.

Where everything is stored is listed in the [README](../README.md#where-your-data-lives).
