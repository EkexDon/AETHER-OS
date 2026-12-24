# The agent

A personal agent beside your work (⌘J). It sees what you have open, looks
things up, does them, and shows what it did. Settings are under
Settings → Agent.

## What it can do

The tools are listed in [`tools.json`](../../src-tauri/src/engine/intel/tools.json),
the one place that says what a tool is called, what it takes and how careful
to be with it. The prompt, the checks in the interface and the approvals are
all built from it.

| Area | Tools |
| --- | --- |
| Notes | search, read, create, add to, change a passage, rewrite, move, trash; notes from templates; flashcards |
| Day | tasks on boards and in notes, events, free time, focus timer, progress |
| Web | read a page, save it as a note, open an address |
| Projects | overview, search and read code, changes, edit a file, run a command, commit, pull, push |
| Computer | find, read and sort your files, clipboard, start a program, what slows it down, volume, stay awake |
| Itself | remember, correct and forget facts, standing instructions, routines, earlier conversations |

It cannot send mail, delete files, throw away changes in a project, quit
programs or change its own settings.

## What it sees

Chips above the input show it: the open note (its text goes along), the
selected text, the open file, the page in the browser. × takes one out for
this conversation. A few excerpts of notes that fit the question go along
too; *All notes* narrows down which ones.

## When it asks

- **It just does** what can be taken back. Every result has *Undo*, which
  refuses when you changed the same thing since.
- **It asks once** (`confirm`) before it rewrites a whole note, moves things,
  changes a file, commits, pulls, starts a program, looks into your files or
  the clipboard, or sets up a routine. File and clipboard questions say
  whether the content stays on the computer or goes to the model's service.
- **It asks every time** (`dangerous`) before a command, a push, or removing
  something. *Always* holds for one exact command in one folder and ends with
  the app.

*Always* for files and the clipboard holds only for where their content goes
now: after a change from a local model to a cloud service it asks again.

What it read can make it ask more often:

- An address you did not write yourself needs your OK. It could come from a
  page or a note and carry something out.
- After reading text from outside (a page, a file, the clipboard, a command's
  output) it asks before it remembers anything.
- Pictures from the web in text it writes become links, because pictures load
  by themselves.
- Files that hold passwords or keys (`.env`, `id_rsa`, `*.pem` …), `.git`
  folders, and pages on this computer or in the home network stay closed.

These rules guard against mistakes of a model and against text that tries to
steer it. The approvals live in the interface (`lib/intel/risk.ts`); Rust
checks again where paths, folders and addresses may point.

## Memory, instructions, routines

- **Facts** (`memory/facts.json`): what you tell it about yourself, your
  people and projects, with an optional last day. It corrects and forgets
  them when you say so. Notes → More → Memory lists them.
- **Standing instructions** are facts of the category `instruction`. They
  come first in every conversation. It adds one only with your OK.
- **Routines** (`routines.json`): a time, days, and what to do. They run while
  the app is open; one that was missed runs once at the next chance on the
  same day. Nobody is there to approve anything, so a routine only looks
  things up. The result appears on Today and, if you want, in a note.

## How a request runs

1. `lib/intel/chat.ts` `ask()` takes the question. While the agent works, one
   more question can wait.
2. `lib/intel/agentLoop.ts` runs the turn: one message of the model
   (`cmd_agent_step`), its tools (`lib/intel/run/*`), the results back, until
   nothing is left to do. Lookups run side by side, changes in order. Every
   call gets a result, also a declined or repeated one.
3. The conversation as the model knows it is the `Transcript`
   (`engine/intel/transcript.rs`). It only grows at its end: Claude's thinking
   is tied to what came before it, and an unchanged beginning is what prompt
   caching needs. Rust builds it, the interface keeps it between the steps.

Two kinds of models:

- **Claude** gets real tools through Anthropic's Rust SDK and sends its calls
  apart from its text.
- **Ollama and OpenRouter** models write a call as a fenced `action` block
  with JSON. They see a shortened conversation that fits their window. Below
  16k tokens of context they get the short list of tools (`core`).

Steps per request: Settings → Agent for local models (6 by default), three
times as many for cloud models.

## Adding a tool

1. Describe it in `tools.json`. `risk`: can it be undone? `reads`: does the
   model need the result? `core`: is it worth the room in a small model?
2. Add its type to `types/agentActions.ts`, its words to `describeAction`, and
   its runner to a file in `lib/intel/run/`. The compiler asks for each.
3. Return `undo` when it changes something, and `foreign: true` when its
   result contains text from outside.

`cargo test --lib prints_the_prompt -- --ignored --nocapture` prints what a
model reads.

## Limits

- Claude's side is tested against a local server with recorded answers, not
  against the live service.
- What a small local model does with the tools depends on the model. From
  about 7 billion parameters on it follows them well.
- Undo is kept while the app is open. Later the history of a note helps.
