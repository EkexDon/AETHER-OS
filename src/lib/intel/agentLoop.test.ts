import { beforeEach, describe, expect, it, vi } from "vitest";
import type { StepReply, StepRequest } from "../../types";
import { DEFAULT_INTEL_SETTINGS, useIntelStore } from "../intelStore";
import type { ActionOutcome } from "./executeAction";

const ipc = vi.hoisted(() => ({
  steps: [] as StepRequest[],
  replies: [] as (Partial<StepReply> | Error)[],
  run: vi.fn<(action: { action: string }) => Promise<ActionOutcome>>(),
  stream: null as null | ((piece: { turn: string; text: string }) => void),
  stopped: vi.fn(async () => undefined),
  denied: vi.fn(),
}));
vi.mock("../ipc", async (original) => ({
  ...(await original<object>()),
  agentStep: async (request: StepRequest) => {
    ipc.steps.push(structuredClone(request));
    const reply = ipc.replies.shift() ?? { text: "Done." };
    if (reply instanceof Error) throw reply;
    if (reply.text) ipc.stream?.({ turn: request.turn, text: reply.text });
    return { transcript: { system: "s", entries: [] }, text: "", calls: [], native: true, context_notes: [], stopped: false, ...reply };
  },
  onAgentStream: async (handler: typeof ipc.stream) => {
    ipc.stream = handler;
    return () => (ipc.stream = null);
  },
  stopAgentStep: ipc.stopped,
}));
vi.mock("./executeAction", () => ({ runAgentAction: ipc.run, recordDenied: ipc.denied }));

import { newTurn, runAgentTurn, stopTurn, type TurnInput } from "./agentLoop";

const call = (id: string, name: string, input: unknown = {}) => ({ id, name, input });
const ask = (more: Partial<TurnInput> = {}, turn = newTurn()) =>
  runAgentTurn({ prompt: "Do it", provider: "claude", model: "m", maxSteps: 5, ...more }, turn);
const intel = () => useIntelStore.getState();

beforeEach(() => {
  ipc.steps = [];
  ipc.replies = [];
  ipc.run.mockReset().mockImplementation(async (action) => ({ message: `Did ${action.action}`, data: `data of ${action.action}` }));
  ipc.denied.mockReset();
  useIntelStore.setState({ settings: { ...DEFAULT_INTEL_SETTINGS }, runs: [], approvals: [], allowRules: [] });
});

describe("a turn of the agent", () => {
  it("runs tools, hands back every result and keeps going until nothing is left", async () => {
    ipc.replies = [
      { text: "I look.", calls: [call("a", "read_note", { path: "Plan" }), call("b", "list_tasks")], context_notes: ["/v/Plan.md", "/v/Other.md"] },
      { calls: [call("c", "create_task", { title: "Call" })] },
      { text: "Your Plan is on track." },
    ];
    const seen: string[] = [];
    const turn = await ask({ onProgress: (_, writing) => seen.push(writing) });
    expect(ipc.steps).toHaveLength(3);
    expect(ipc.steps[0].question?.text).toBe("Do it");
    expect(ipc.steps[1].question).toBeNull();
    expect(ipc.steps[1].results).toEqual([
      { id: "a", name: "read_note", content: "data of read_note", is_error: false },
      { id: "b", name: "list_tasks", content: "data of list_tasks", is_error: false },
    ]);
    expect(turn.parts.map((p) => p.kind)).toEqual(["text", "run", "run", "run", "text"]);
    expect(turn.text).toBe("I look.\n\nYour Plan is on track.");
    // Of the notes sent along only the one the answer names counts.
    expect(turn.sources).toEqual(["/v/Plan.md"]);
    expect(seen).toContain("I look.");
  });

  it("answers wrong, repeated and failing calls instead of dropping them", async () => {
    ipc.run.mockRejectedValueOnce(new Error("no such note"));
    ipc.replies = [
      { calls: [call("a", "read_note", { path: "X" }), call("b", "read_note", {}), call("c", "nonsense")] },
      { calls: [call("d", "list_tasks"), call("e", "list_tasks")] },
      { calls: [call("f", "list_tasks")] },
    ];
    await ask();
    expect(ipc.steps[1].results.map((r) => [r.id, r.is_error])).toEqual([["a", true], ["b", true], ["c", true]]);
    expect(ipc.steps[1].results[0].content).toBe("Failed: no such note");
    expect(ipc.steps[2].results.map((r) => r.id)).toEqual(["d", "e"]);
    expect(ipc.steps[2].results[1].content).toContain("did this already");
    expect(ipc.steps[3].results[0].content).toContain("did this already");
    expect(ipc.run).toHaveBeenCalledTimes(2);
  });

  it("may look again after it changed something", async () => {
    ipc.replies = [{ calls: [call("a", "list_tasks")] }, { calls: [call("b", "create_task", { title: "x" })] }, { calls: [call("c", "list_tasks")] }];
    await ask();
    expect(ipc.run).toHaveBeenCalledTimes(3);
  });

  it("waits for the person, and accepts a no", async () => {
    ipc.replies = [{ calls: [call("a", "run_command", { command: "ls" }), call("b", "delete_note", { path: "X" })] }];
    const turn = ask();
    await vi.waitFor(() => expect(intel().approvals).toHaveLength(2));
    const [command, remove] = intel().approvals;
    intel().answerApproval(command, "approved");
    intel().answerApproval(remove, "denied");
    await turn;
    expect(ipc.run).toHaveBeenCalledTimes(1);
    expect(ipc.denied).toHaveBeenCalledTimes(1);
    expect(ipc.steps[1].results[1]).toMatchObject({ id: "b", is_error: true });
    expect(ipc.steps[1].results[1].content).toContain("declined");
    expect(intel().runs.map((r) => r.status)).toEqual(["done", "denied"]);
  });

  it("asks before remembering once it read something from outside", async () => {
    ipc.run.mockImplementation(async (action) => ({ message: "ok", foreign: action.action === "read_file" }));
    ipc.replies = [{ calls: [call("a", "add_memory_fact", { fact: "x" })] }, { calls: [call("b", "read_file", { path: "/p/a" })] }, { calls: [call("c", "add_memory_fact", { fact: "y" })] }];
    const turn = ask();
    await vi.waitFor(() => expect(intel().approvals).toHaveLength(1));
    intel().answerApproval(intel().approvals[0], "denied");
    expect((await turn).foreign).toBe(true);
    expect(ipc.run).toHaveBeenCalledTimes(2);
  });

  it("stops at once: what waits is declined and nothing else runs", async () => {
    ipc.replies = [{ calls: [call("a", "run_command", { command: "ls" }), call("b", "create_note", { title: "t", content: "c" })] }];
    const handle = newTurn();
    const turn = ask({}, handle);
    await vi.waitFor(() => expect(intel().approvals).toHaveLength(1));
    await stopTurn(handle);
    expect((await turn).stopped).toBe(true);
    expect(ipc.run).not.toHaveBeenCalled();
    expect(ipc.stopped).toHaveBeenCalledWith(handle.id);
    expect(ipc.steps).toHaveLength(1);
  });

  it("ends after its steps, says so, and leaves the last results in the conversation", async () => {
    ipc.replies = Array.from({ length: 9 }, (_, i) => ({ calls: [call(`c${i}`, "search_notes", { query: `q${i}` })] }));
    const turn = await ask({ maxSteps: 3 });
    expect(ipc.steps).toHaveLength(3);
    expect(ipc.steps[2].note).toContain("last step");
    expect(turn.text).toContain("stopped after 3 steps");
    expect(turn.transcript?.entries).toEqual([{ kind: "results", items: [expect.objectContaining({ id: "c2" })], note: null }]);
  });

  it("keeps what is there when a later step fails, and reports a first one", async () => {
    ipc.replies = [{ text: "First.", calls: [call("a", "list_tasks")] }, new Error("offline")];
    expect(await ask()).toMatchObject({ text: "First.", error: "offline" });
    ipc.replies = [new Error("offline")];
    await expect(ask()).rejects.toThrow("offline");
  });

  it("only looks things up when nobody is there", async () => {
    ipc.replies = [{ calls: [call("a", "list_tasks"), call("b", "create_note", { title: "t", content: "c" }), call("c", "run_command", { command: "ls" })] }];
    await ask({ alone: true });
    expect(ipc.run).toHaveBeenCalledTimes(1);
    expect(ipc.steps[1].results.map((r) => r.is_error)).toEqual([false, true, true]);
    expect(intel().approvals).toHaveLength(0);
  });
});

describe("a model that writes its calls as text", () => {
  const block = (json: string) => `\`\`\`action\n${json}\n\`\`\``;
  const text = (t: string) => ({ native: false, text: t });

  it("is asked again after a look and not after a plain change", async () => {
    ipc.replies = [text(`I search.\n${block('{"action":"search_notes","query":"rent"}')}`), text(`Noted.\n${block('{"action":"append_daily","content":"x"}')}`)];
    const turn = await ask({ provider: "ollama" });
    expect(ipc.steps).toHaveLength(2);
    expect(ipc.steps[1].results[0]).toMatchObject({ name: "search_notes", content: "data of search_notes" });
    expect(turn.text).toBe("I search.\n\nNoted.");
    expect(turn.parts.map((p) => p.kind)).toEqual(["text", "run", "text", "run"]);
  });

  it("is told what was wrong with a block", async () => {
    ipc.replies = [text(block("{oops")), text("Sorry.")];
    await ask({ provider: "ollama" });
    expect(ipc.steps[1].results[0]).toMatchObject({ is_error: true, content: "An action block is not valid JSON." });
  });
});
