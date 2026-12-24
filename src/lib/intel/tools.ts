/**
 * The agent's tools as the interface sees them. The list itself is
 * `tools.json` next to the Rust engine, which builds the prompts from it.
 */
import type { ActionRisk, AgentAction, AgentActionKind } from "../../types";
import catalog from "../../../src-tauri/src/engine/intel/tools.json";

interface Field {
  type?: string;
  enum?: string[];
  items?: string | Record<string, string>;
}

interface Tool {
  name: string;
  risk: ActionRisk;
  /** The model needs the result to go on. */
  reads?: boolean;
  input: Record<string, Field>;
}

const TOOLS: ReadonlyMap<string, Tool> = new Map((catalog as unknown as Tool[]).map((tool) => [tool.name, tool]));

export const TOOL_NAMES: readonly string[] = [...TOOLS.keys()];

/** How careful to be; anything that is not on the list is dangerous. */
export const toolRisk = (name: unknown): ActionRisk => (typeof name === "string" && TOOLS.get(name)?.risk) || "dangerous";

/** Does the model wait for the result of this tool? */
export const readsBack = (name: string): boolean => TOOLS.get(name)?.reads === true;

/** `value` as `type`, forgiving what small models get wrong; undefined when it cannot be. */
function asType(value: unknown, type: string): unknown {
  switch (type) {
    case "string":
      return typeof value === "string" ? value : typeof value === "number" ? String(value) : undefined;
    case "integer": {
      const n = typeof value === "string" && value.trim() ? Number(value) : value;
      return typeof n === "number" && Number.isFinite(n) ? Math.round(n) : undefined;
    }
    case "boolean":
      return typeof value === "boolean" ? value : value === "true" ? true : value === "false" ? false : undefined;
    default:
      return undefined;
  }
}

function asItem(value: unknown, items: NonNullable<Field["items"]>): unknown {
  if (typeof items === "string") return asType(value, items);
  if (!value || typeof value !== "object") return undefined;
  const out: Record<string, unknown> = {};
  for (const [key, type] of Object.entries(items)) {
    const checked = asType((value as Record<string, unknown>)[key], type);
    if (checked === undefined) return undefined;
    out[key] = checked;
  }
  return out;
}

function checkField(value: unknown, field: Field): { value: unknown } | { problem: string } {
  if (field.enum) {
    const wanted = typeof value === "string" ? value.trim().toLowerCase().replace(/[\s-]+/g, "_") : null;
    const found = field.enum.find((option) => option === wanted);
    return found ? { value: found } : { problem: `use one of ${field.enum.join(", ")}` };
  }
  if (field.items) {
    // "1, 2, 3" instead of a list of plain values.
    const plain = typeof value === "string" && typeof field.items === "string" ? value.split(",").map((v) => v.trim().replace(/^\[|\]$/g, "")) : value;
    const list = Array.isArray(plain) ? plain.map((item) => asItem(item, field.items!)) : null;
    return list && list.length > 0 && !list.includes(undefined) ? { value: list } : { problem: "has to be a list" };
  }
  const checked = asType(value, field.type ?? "string");
  return checked === undefined ? { problem: `has to be a ${field.type}` } : { value: checked };
}

/**
 * Check a tool call against the list. Unknown fields are dropped, `null`
 * counts as left out. A problem is one line for the model.
 */
export function checkCall(name: unknown, input: unknown): { action: AgentAction } | { problem: string } {
  if (typeof name !== "string" || !name) return { problem: "A tool call has no name." };
  const tool = TOOLS.get(name);
  if (!tool) return { problem: `There is no tool "${name.slice(0, 40)}".` };
  const given = input && typeof input === "object" && !Array.isArray(input) ? (input as Record<string, unknown>) : {};
  const action: Record<string, unknown> = { action: tool.name };
  for (const [key, field] of Object.entries(tool.input)) {
    const optional = key.endsWith("?");
    const plain = optional ? key.slice(0, -1) : key;
    const value = given[plain];
    if (value === undefined || value === null) {
      if (optional) continue;
      return { problem: `${name}: "${plain}" is missing.` };
    }
    const checked = checkField(value, field);
    if ("problem" in checked) return { problem: `${name}: "${plain}" ${checked.problem}.` };
    action[plain] = checked.value;
  }
  return { action: action as AgentAction };
}

export const isToolName = (name: string): name is AgentActionKind => TOOLS.has(name);
