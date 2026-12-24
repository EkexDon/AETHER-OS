# Long conversations, related notes, activity log — `intel`

What stands around the agent. The agent itself, its tools and its approvals:
[`agent.md`](agent.md).

## How to use

### Conversation memory (compaction)

- The chat now sends the **conversation window** with every question: the
  summary of older messages plus the most recent messages (bounded per
  provider — tight for local 4k models, generous for Claude and OpenRouter).
- The **token meter** in the agent's engine bar (`2.1k / 6k`) estimates the
  window size (`ceil(characters / 4)` + 4 per message). It turns amber at
  75 % and red past the threshold. Click it to compact now.
- **Auto mode** (default on, threshold 6,000 tokens): after a reply, when
  the window exceeds the threshold and there is something older than the
  last *N* messages (default 4), the current model writes a structured
  summary — *Topic, Facts, Decisions, Open questions, User preferences*.
  If the model is offline or answers with garbage, an **extractive
  fallback** (first sentences of your messages, questions, preferences) is
  used and the card shows a `fallback` badge.
- **Compact now**: the fold icon in the agent header, a click on the meter,
  or the palette command *AI: compact conversation*.
- The collapsible **Conversation summary** card sits at the top of the chat.
  *Show N earlier* reveals the summarised messages — the full transcript is
  always kept and saved.
- Each chat session is now **one entry** in the history (it used to be one
  entry per question). Compacted sessions show an archive icon and their
  topic as the title; reopening one restores its summary.

### Related notes and tags while writing

- With a note open in the **Notes** view, the status menu shows
  **“N related”** (computed 1.5 s after you stop typing, cached per note and
  text). Click it or press **⌘⇧R** (*Notes: show related notes*).
- The **Related** drawer lists related notes with a reason chip —
  `semantic 0.82` (vector index), `shares #rust` or `keywords: a, b, c`
  (local fallback) — and a **Link** button that appends `[[Note]]` to the end
  of the note (as another list item after a list of links, otherwise as a new
  paragraph). Already-linked notes show a check mark. Clicking a name opens it.
- **Tag chips** suggest existing vault tags; one click adds the tag: merged
  into the frontmatter `tags:` (inline list, comma list or block list, keeping
  the style; a missing key is added as `tags: [tag]`) or appended as `#tag`
  when the note has no frontmatter.
- Edits wait for the editor's autosave and then reload the note, so an
  insert can never be overwritten by pending typing.

### Commands of the agent

`run_command` runs `sh -lc <command>` (login shell, your profile's `PATH`;
`cmd /C` on Windows) with stdin closed, a 60 s limit (15 s–5 min in the
settings) and 64 KB of output per stream. The environment is minimal, so keys
in the app's own environment are not passed on. The folder must be inside a
project directory or the vault. When the time is up the whole process group
is ended.

`delete_note` moves the note to `<vault>/.trash/`. `move_note` never
overwrites and rewrites the links to the note. `git_commit` commits what is
staged, or everything when nothing is.

The activity log (Settings → Agent) lists the last 50 things it did or you
declined.

### Keyboard shortcuts & commands

| Shortcut | Command |
| --- | --- |
| ⌘⇧R | Notes: show related notes (in the Notes view) |
| — | AI: compact conversation |
| — | AI: show agent activity (opens Settings → Agent) |
| Esc | Close the Related drawer; in the agent: stop |

## For other features: open a saved conversation

`src/lib/agentChatBus.ts` is the public, component-free entry point into
the agent chat (used by Today's "Continue" list and conversation pins):

```ts
import { openConversation, startNewConversation } from "../lib/agentChatBus";

await openConversation(conversation.id); // opens the panel with that chat (and its summary)
startNewConversation();                  // opens the panel with an empty chat
```

`openConversation` looks in the loaded history first, then in the 100 most
recent saved conversations; it rejects when the id no longer exists or the
agent is still answering. Tests: `src/lib/intel/pipeline.test.ts`.

## Where data lives

| Data | Location |
| --- | --- |
| Settings | `<app data>/intel/settings.json` |
| Audit log | `<app data>/intel/audit.jsonl` (one JSON object per line, trimmed to the newer half past 2 MB) |
| Chat sessions + summaries | `<app data>/memory/conversations/<ts>-<id>.json` — the `MemoryStore` format; the compaction summary is the `summary` field |
| Trashed notes | `<vault>/.trash/` |
| "Always allow" rules | `confirm` rules: `localStorage["aether-intel-allow-rules"]`; `dangerous` rules: memory only |
| Suggestion cache | memory only (keyword statistics by path + mtime in Rust, results per note + text hash in the UI) |

## IPC

| Command | Input | Output |
| --- | --- | --- |
| `cmd_intel_get_settings` | — | `IntelSettings` |
| `cmd_intel_set_settings` | `settings` | `IntelSettings` (clamped) |
| `cmd_intel_compact` | `messages`, `model`, `provider?`, `previousSummary?`, `keepRecent?` | `CompactionResult { summary, kept_messages, dropped_count, tokens_before, tokens_after, source, model_error }` |
| `cmd_intel_save_conversation` | `id?`, `messages`, `contextNotes`, `summary?` | `Conversation` (replaces the session's previous record) |
| `cmd_intel_suggest_related` | `text`, `excludePath?`, `limit?` | `Suggestion[] { path, name, score, reason, kind, linked }` |
| `cmd_intel_suggest_tags` | `text`, `limit?`, `model?`, `provider?` | `string[]` |
| `cmd_intel_add_tag` | `path`, `tag` | `{ path, tag, changed }` |
| `cmd_intel_run_command` | `command`, `cwd?` | `CommandOutput { command, cwd, exit_code, stdout, stderr, timed_out, duration_ms, truncated }` |
| `cmd_intel_delete_note` | `path` | `{ original_path, trash_path }` |
| `cmd_intel_move_note` | `from`, `to` | `{ from, to }` |
| `cmd_intel_git_commit` | `projectPath`, `message` | `{ commit_id, branch, files, staged_all }` |
| `cmd_intel_create_task` | `projectId?`, `title`, `description?`, `priority?`, `dueDate?` | `{ task, project, created_project }` |
| `cmd_intel_preview_action` | `action` | `ActionPreview { target, details, warnings, error }` |
| `cmd_intel_audit_list` | `limit?` (50, ≤ 500) | `AuditEntry[]` newest first |
| `cmd_intel_audit_record` | `tool`, `summary`, `status`, `detail?` | `AuditEntry` (for tools that run through other commands, and declined ones) |
| `cmd_intel_audit_clear` | — | — |

Rust: `engine/intel.rs` with `intel/compaction.rs`, `intel/suggestions.rs`,
`intel/approvals.rs` (activity log, note, git and task operations) and
`intel/shell_exec.rs`; commands in `commands/intel_commands.rs`. Frontend:
`src/lib/intelStore.ts`, `src/lib/intel/*`, `src/components/intel/*`.

## Mock mode

`npm run dev:mock`: compaction returns a canned summary after 800 ms; related
notes and tags use the real keyword scorer (a TypeScript port) over the demo
vault; `run_command` returns plausible output for `ls`, `pwd`, `echo`,
`git status|log`, `npm|cargo test` (nothing is executed). The fake agent is
described in [`MOCK-MODE.md`](../dev/MOCK-MODE.md).

## Limitations

- The token estimate is a heuristic (characters / 4), not the model's
  tokenizer; it is deliberately conservative for German and code.
- The semantic path needs a built vector index (`Index` in the status menu)
  and Ollama; otherwise suggestions come from the keyword fallback over
  titles and the first 3 KB of each note.
- The optional LLM tag ranking only re-orders existing tags.
- `run_command` is not interactive (no stdin, no TTY) and detached daemons
  started by a command are killed with its process group.
- "Always allow" for dangerous actions intentionally never survives a
  restart.
