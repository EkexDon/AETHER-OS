/** What only the agent does (`src-tauri/src/commands/agent_action_commands.rs`). */
import type { AgentActionResult } from "../../types";
import { call } from "./core";

export type { AgentActionResult } from "../../types";

/** Open an address in the browser of the system. */
export const agentOpenUrl = (url: string) => call<AgentActionResult>("cmd_agent_open_url", { url });
/** Fetch a page of the public web as HTML. */
export const agentClipUrl = (url: string) => call<AgentActionResult>("cmd_agent_clip_url", { url });
