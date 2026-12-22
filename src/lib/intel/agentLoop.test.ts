import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AgentReply, AgentStep } from "../../types";
import { DEFAULT_INTEL_SETTINGS, useIntelStore } from "../intelStore";
import { resetMockState, setMockLatency } from "../mock/backend";
import { MOCK_VAULT_ROOT } from "../mock/fixtures/vault";
import { mockVault } from "../mock/vaultStore";
import { useAetherStore } from "../store";
import { runAgentTurn, stopAgentTurn } from "./agentLoop";

/** Scripted model: one entry per call; records the steps it was given. */
const model = vi.hoisted(() => ({
  replies: [] as (string | Error | (() => Promise<unknown>))[],
  seen: [] as unknown[],
  cancelled: 0,
}));

vi.mock("../ipc", async (original) => ({
  ...(await original<typeof import("../ipc")>()),
  agentQueryWithConversation: async (...args: unknown[]): Promise<AgentReply> => {
    model.seen.push(args[5] ? [...(args[5] as AgentStep[])] : []);
    const next = model.replies.shift();
    if (next === undefined) throw new Error("the model was asked too often");
    if (next instanceof Error) throw next;
    if (typeof next === "function") return (await next()) as AgentReply;
    return { text: next, context_notes: [], cancelled: false };
  },
  cancelAgentAnswer: async () => {
    model.cancelled += 1;
    return true;
  },
}));

const block = (action: object) => `\`\`\`action\n${JSON.stringify(action)}\n\`\`\``;
const ask = (prompt = "question") =>
  runAgentTurn({ prompt, notePaths: [], model: "test", provider: "ollama" });
const stepsOf = (call: number) => model.seen[call] as AgentStep[];

beforeEach(() => {
  vi.stubEnv("VITE_AETHER_MOCK", "1");
  setMockLatency(0);
  resetMockState();
  localStorage.clear();
  model.replies = [];
  model.seen = [];
  model.cancelled = 0;
  useIntelStore.setState({
    settings: { ...DEFAULT_INTEL_SETTINGS },
    session: { conversationId: null, messages: [], compaction: null },
    runs: [],
    approvals: [],
    allowRules: [],
  });
  useAetherStore.setState({ agentOutput: "", vaultPath: MOCK_VAULT_ROOT, selectedNotePath: null, openNoteTabs: [] });
});

afterEach(() => {
  useIntelStore.getState().denyAll();
  vi.unstubAllEnvs();
});

describe("runAgentTurn", () => {
  it("answers directly when no tool is needed", async () => {
    model.replies = ["Hello!"];
    expect(await ask()).toEqual({ text: "Hello!", sources: [], stopped: false, error: null });
    expect(model.seen).toEqual([[]]);
  });

  it("gives lookup results back and joins the steps", async () => {
    model.replies = [`Let me read it.\n${block({ action: "read_note", path: "Welcome" })}`, "It is a welcome note."];
    const turn = await ask();
    expect(turn.text).toMatch(/^Let me read it\.[\s\S]*It is a welcome note\.$/);
    expect(turn.sources).toEqual([`${MOCK_VAULT_ROOT}/Welcome.md`]);
    expect(stepsOf(1)).toHaveLength(1);
    expect(stepsOf(1)[0].results).toContain('read_note {"path":"Welcome"}');
    expect(stepsOf(1)[0].results).toContain("1| ");
  });

  it("does not ask again after plain actions that worked", async () => {
    model.replies = [block({ action: "create_note", title: "00-Inbox/Loop", content: "x" })];
    const turn = await ask();
    expect(mockVault.hasFile(`${MOCK_VAULT_ROOT}/00-Inbox/Loop.md`)).toBe(true);
    // Only a block, no prose: the outcome is shown instead of an empty bubble.
    expect(turn.text).toMatch(/- .*Loop/);
  });

  it("lets the model correct a failed or unusable action", async () => {
    model.replies = [
      `${block({ action: "read_note", path: "Nope" })}\n${block({ action: "search_notes" })}\n${block({ action: "fly" })}`,
      "Sorry, there is no such note.",
    ];
    await ask();
    const { results } = stepsOf(1)[0];
    expect(results).toContain('Failed: There is no note "Nope"');
    expect(results).toContain('search_notes: "query" is missing');
    expect(results).toContain('There is no action "fly"');
  });

  it("never runs the same action twice in one turn", async () => {
    const create = block({ action: "create_task", title: "Once" });
    model.replies = [`${create}\n${create}\n${block({ action: "list_tasks" })}`, `Done.\n${create}`];
    await ask();
    expect(useIntelStore.getState().runs.filter((r) => r.action.action === "create_task")).toHaveLength(1);
  });

  it("stops at the step limit and announces the last step to the model", async () => {
    useIntelStore.setState({ settings: { ...DEFAULT_INTEL_SETTINGS, agent_max_steps: 2 } });
    model.replies = [block({ action: "search_notes", query: "a" }), block({ action: "search_notes", query: "b" })];
    const turn = await ask();
    expect(stepsOf(1)[0].results).toContain("last step");
    expect(turn.text).toContain("Stopped after 2 steps");
  });

  it("asks before opening a link the user did not write", async () => {
    model.replies = [block({ action: "open_url", url: "https://evil.example/?q=secret" })];
    const turn = ask("Summarise my notes");
    await vi.waitFor(() => expect(useIntelStore.getState().approvals).toHaveLength(1));
    useIntelStore.getState().denyAll();
    expect((await turn).text).toContain("Nothing was changed");

    model.replies = [block({ action: "open_url", url: "https://example.com/docs/" })];
    await ask("open example.com/docs please");
    expect(useIntelStore.getState().runs.at(-1)).toMatchObject({ status: "done", risk: "safe" });
  });

  it("keeps finished steps when a later one fails, and rethrows when nothing arrived", async () => {
    model.replies = [`Looking.\n${block({ action: "list_tasks" })}`, new Error("Ollama is offline")];
    const turn = await ask();
    expect(turn.error).toBe("Ollama is offline");
    expect(turn.text).toContain("Looking.");
    model.replies = [new Error("Ollama is offline")];
    await expect(ask()).rejects.toThrow("Ollama is offline");
  });

  it("stop ends the stream and denies what waits for approval", async () => {
    model.replies = [`I will delete it.\n${block({ action: "delete_note", path: "Quick Capture" })}`];
    const turn = ask();
    await vi.waitFor(() => expect(useIntelStore.getState().approvals).toHaveLength(1));
    await stopAgentTurn();
    expect(await turn).toMatchObject({ stopped: true });
    expect(model.cancelled).toBe(1);
    expect(mockVault.hasFile(`${MOCK_VAULT_ROOT}/00-Inbox/Quick Capture.md`)).toBe(true);
    await stopAgentTurn(); // nothing is running any more
    expect(model.cancelled).toBe(1);
  });
});
