# Wave 0.3 — "Daily Driver"

0.2 gave AETHER-OS breadth. 0.3 closes the gaps that keep it from being used
every day and connects the workspaces with each other. The rules of
[`SWARM-CONTRACT.md`](SWARM-CONTRACT.md) still apply; this file lists the
features, their keys and who owns which shared files.

| Key | Feature | Owns (besides its own `files`) |
| --- | --- | --- |
| `files` | Rename, move, duplicate, trash and restore notes and folders; wikilinks follow | `VaultSidebar.tsx` |
| `recurrence` | Repeating calendar events | `Calendar.tsx`, `EventEditorModal.tsx`, `calendar*.rs`, `types/calendar.ts`, `ipc/calendar.ts`, `mock/calendar.ts` |
| `templates` | Note templates and AI writing tools in the editor | `NewNoteDialog.tsx`, `NoteEditor.tsx`, `editor.css` |
| `study` | Flashcards from notes with spaced repetition | — |
| `planner` | One plan for events, board tasks and note tasks; agent tool loop; Home | `Dashboard.tsx`, `components/home/*`, `AgentChat.tsx`, `lib/intel/*`, `intel*.rs`, `ai_commands.rs`, `agent_actions.rs` |

Shared helper: `intelComplete({ system, user, model, provider })`
(`src/lib/ipc/intel.ts` → `cmd_intel_complete`) runs one prompt through the
model selected in the agent panel. In mock mode a feature registers its fake
answer with `registerMockCompletion(marker, fn)` (`src/lib/mock/completion.ts`).
