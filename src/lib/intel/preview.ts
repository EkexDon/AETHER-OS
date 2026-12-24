/** What a tool would do, worked out before the person approves it. */
import type { ActionPreview, AgentAction, AgentActionKind } from "../../types";
import { sentTo } from "../aiProviders";
import { getNoteContent, previewAgentAction } from "../ipc";
import { useAetherStore } from "../store";
import { notePath } from "./run/common";
import { planFileEdit } from "./run/projects";

export interface Preview extends ActionPreview {
  /** The text before and after; `before` is null for a new file. */
  change?: { before: string | null; after: string };
}

/** These are resolved in Rust, where the same checks run again. */
const IN_RUST: ReadonlySet<AgentActionKind> = new Set(["run_command", "delete_note", "move_note", "git_commit", "delete_calendar_event"]);

const NOT_YOURS = "You did not write this address. It could come from a note or a web page.";

export async function previewOf(action: AgentAction): Promise<Preview> {
  const empty: Preview = { target: null, details: [], warnings: [], error: null };
  try {
    if (IN_RUST.has(action.action)) return await previewAgentAction(action);
    switch (action.action) {
      case "edit_file":
        return { ...empty, target: action.path, change: await planFileEdit(action.path, action.find, action.replace) };
      case "rewrite_note": {
        const path = await notePath(action.path);
        return { ...empty, target: path, change: { before: await getNoteContent(path), after: `${action.content.trimEnd()}\n` } };
      }
      case "move_files":
        return { ...empty, target: action.into, details: action.paths };
      case "open_url":
      case "clip_url":
      case "read_page":
        return { ...empty, target: action.url ?? null, warnings: [NOT_YOURS] };
      case "read_clipboard":
      case "find_files":
      case "read_document": {
        const { provider, modelByProvider } = useAetherStore.getState();
        const to = sentTo(provider, modelByProvider[provider]);
        const where = to ? `What it finds is sent to ${to}.` : "What it finds stays on this computer.";
        return { ...empty, target: action.action === "read_document" ? action.path : null, details: [where] };
      }
      case "add_memory_fact":
      case "update_memory":
        return { ...empty, warnings: ["The agent read text from outside before this. Make sure it is really about you."] };
      case "set_routine":
        return { ...empty, details: [action.ask] };
      default:
        return empty;
    }
  } catch (e) {
    return { ...empty, error: e instanceof Error ? e.message : String(e) };
  }
}
