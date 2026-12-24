/**
 * When the agent has to ask.
 *
 * `tools.json` sorts its tools: `safe` ones look something up or can be
 * undone, `confirm` ones need one approval, `dangerous` ones (code, removing,
 * sending away) an approval every time. What a turn read can raise that, see
 * {@link approvalRisk}.
 */
import type { ActionRisk, AgentAction, AgentActionKind } from "../../types";
import { sentTo } from "../aiProviders";
import { useAetherStore } from "../store";
import { currentPage } from "../webPage";
import { toolRisk } from "./tools";

/** Risk of a tool; anything unknown (a typo, a `__proto__` key) is dangerous. */
export const actionRisk = (action: AgentAction): ActionRisk => toolRisk((action as { action?: unknown } | null)?.action);

/** What the person wrote, and whether text from outside is in the conversation. */
export interface Trust {
  userText: string;
  /** A web page, a file, the clipboard or a command's output was read. */
  foreign: boolean;
}

const URL_TOOLS: ReadonlySet<AgentActionKind> = new Set(["open_url", "clip_url", "read_page"]);
/** Would keep an order hidden in foreign text alive after the conversation. */
const LASTING: ReadonlySet<AgentActionKind> = new Set(["add_memory_fact", "update_memory"]);

/**
 * Risk of a tool inside a conversation. An address can carry data out of the
 * notes, and a page or a note can try to talk the model into opening one, so
 * addresses the person did not write need an approval. So does remembering
 * something once foreign text was read.
 */
export function approvalRisk(action: AgentAction, trust: Trust): ActionRisk {
  const risk = actionRisk(action);
  if (risk !== "safe") return risk;
  if (URL_TOOLS.has(action.action)) {
    const url = (action as { url?: string }).url;
    // Without an address it is the page the person has open.
    if (!url || mentionsUrl(trust.userText, url) || (action.action === "read_page" && url === currentPage()?.url)) return "safe";
    return "confirm";
  }
  return trust.foreign && LASTING.has(action.action) ? "confirm" : "safe";
}

const bareUrl = (url: string) => url.trim().replace(/^https?:\/\//i, "").replace(/^www\./i, "").replace(/\/+$/, "");

/** Did the user write exactly this address (scheme, `www.` and trailing slash aside)? */
function mentionsUrl(text: string, url: string): boolean {
  const wanted = bareUrl(url);
  if (!wanted) return false;
  return text
    .split(/[\s<>"'`()[\]]+/)
    .some((word) => bareUrl(word.replace(/[.,;:!?]+$/, "")) === wanted);
}

/** Tools for which "always allow" makes no sense: each call is another matter. */
const ALWAYS_ASK: ReadonlySet<AgentActionKind> = new Set([
  "open_url",
  "clip_url",
  "read_page",
  "git_push",
  "edit_file",
  "rewrite_note",
  "move_files",
  "add_memory_fact",
  "update_memory",
  "add_instruction",
  "set_routine",
]);

/** Can the person say "always" to this? */
export const canAlwaysAllow = (action: AgentAction): boolean => !ALWAYS_ASK.has(action.action);

/** Reads what is private. "Always" holds only for where the result goes now. */
const PRIVATE: ReadonlySet<AgentActionKind> = new Set(["read_clipboard", "find_files", "read_document"]);

/** An "always allow" rule. For `run_command` it holds for one command in one folder. */
export interface AllowRule {
  id: string;
  kind: AgentActionKind;
  /** Folder and command, or who gets what was read, see {@link ruleScope}; otherwise null. */
  scope: string | null;
  risk: ActionRisk;
  /** Epoch ms. */
  createdAt: number;
}

/** Collapse duplicate/trailing slashes, `.` segments; keeps relative paths relative. */
function normalizeScope(path: string | null | undefined): string {
  const raw = (path ?? "").trim().replace(/\\/g, "/");
  if (!raw) return "";
  const absolute = raw.startsWith("/");
  const parts = raw.split("/").filter((p) => p && p !== ".");
  return (absolute ? "/" : "") + parts.join("/");
}

/** The scope a new rule for `action` would get. */
export function ruleScope(action: AgentAction): string | null {
  if (action.action === "run_command") return `${normalizeScope(action.cwd)}\n${action.command.trim()}`;
  if (!PRIVATE.has(action.action)) return null;
  const { provider, modelByProvider } = useAetherStore.getState();
  return sentTo(provider, modelByProvider[provider]) ?? "this computer";
}

/** Does `rule` cover `action`? */
export function ruleMatches(rule: AllowRule, action: AgentAction): boolean {
  return rule.kind === action.action && canAlwaysAllow(action) && rule.scope === ruleScope(action);
}

/** Human-readable rule, e.g. `npm test in ~/Developer/app`. */
export function describeRule(rule: Pick<AllowRule, "kind" | "scope">): string {
  if (rule.kind === "run_command") {
    const [folder, command] = (rule.scope ?? "").split("\n");
    return `${command || "Commands"} in ${folder || "the notes folder"}`;
  }
  const label = LABELS[rule.kind] ?? rule.kind.replace(/_/g, " ");
  if (!PRIVATE.has(rule.kind) || !rule.scope) return label;
  return rule.scope === "this computer" ? `${label} with a model on this computer` : `${label} and sending it to ${rule.scope}`;
}

const LABELS: Partial<Record<AgentActionKind, string>> = {
  read_clipboard: "Reading the clipboard",
  find_files: "Looking for files in your folders",
  read_document: "Reading your files",
  move_note: "Moving notes",
  delete_note: "Moving notes to the trash",
  delete_calendar_event: "Deleting events",
  open_app: "Starting programs",
  git_commit: "Committing",
  git_pull: "Getting new commits",
};

/** How long an "always" lasts. */
export const allowDuration = (action: AgentAction): string =>
  actionRisk(action) === "dangerous" ? "until AETHER closes" : "allow";
