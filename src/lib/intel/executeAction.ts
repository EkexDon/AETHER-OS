/**
 * Runs a tool of the agent and writes it into the activity log. The tools
 * themselves are in `run/`, one file per part of the app; the compiler makes
 * sure that every tool of `tools.json` that has a type also has a runner, a
 * test that every entry has a type.
 */
import type { AgentAction, AgentActionKind } from "../../types";
import { describeAction } from "../agentActions";
import { recordAgentAudit } from "../ipc";
import type { ActionOutcome, Runner, Runners } from "./run/common";
import { computerTools } from "./run/computer";
import { noteTools } from "./run/notes";
import { personTools } from "./run/person";
import { plannerTools } from "./run/planner";
import { projectTools } from "./run/projects";

export type { ActionOutcome } from "./run/common";

export const RUNNERS: Runners<AgentActionKind> = {
  ...noteTools,
  ...plannerTools,
  ...projectTools,
  ...computerTools,
  ...personTools,
};

/** These write their own log entries in Rust. */
const LOGGED_IN_RUST: ReadonlySet<AgentActionKind> = new Set(["run_command", "delete_note", "move_note", "git_commit", "create_task"]);

const log = (action: AgentAction, status: "ok" | "error" | "denied", detail: string | null) =>
  void recordAgentAudit(action.action, describeAction(action), status, detail).catch(() => undefined);

/** Run an (already approved) tool. Rejects with a readable error. */
export async function runAgentAction(action: AgentAction): Promise<ActionOutcome> {
  const logged = LOGGED_IN_RUST.has(action.action);
  try {
    const outcome = await (RUNNERS[action.action] as Runner<AgentActionKind>)(action);
    if (!logged) log(action, "ok", outcome.message);
    return outcome;
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    if (!logged) log(action, "error", message);
    throw new Error(message);
  }
}

/** Write down that the person said no. */
export const recordDenied = (action: AgentAction): void => log(action, "denied", null);
