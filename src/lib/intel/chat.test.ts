import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getRecentConversations, saveRoutine } from "../ipc";
import { DEFAULT_INTEL_SETTINGS, useIntelStore } from "../intelStore";
import { resetMockState, setMockLatency } from "../mock/backend";
import { MOCK_VAULT_ROOT } from "../mock/fixtures/vault";
import { useAetherStore } from "../store";
import type { Routine } from "../../types";
import { ask, contentOf, savedParts, spokenText, stop } from "./chat";
import { describeDays, dueRoutines, runRoutine, useRoutineStore } from "./routines";

const intel = () => useIntelStore.getState();
const idle = () => vi.waitFor(() => expect(intel().live).toBeNull(), 8_000);

beforeEach(() => {
  vi.stubEnv("VITE_AETHER_MOCK", "1");
  setMockLatency(0);
  resetMockState();
  localStorage.clear();
  intel().resetSession();
  useIntelStore.setState({ settings: { ...DEFAULT_INTEL_SETTINGS }, settingsLoaded: true, live: null, approvals: [], allowRules: [], draft: null });
  useAetherStore.setState({
    busy: false,
    conversations: [],
    provider: "ollama",
    view: "dashboard",
    vaultPath: MOCK_VAULT_ROOT,
    allNotesInContext: true,
    contextNotes: new Set(),
    chatOpen: false,
  });
});
afterEach(async () => {
  await stop();
  vi.unstubAllEnvs();
});

describe("a conversation", () => {
  it("does what is asked, keeps it and goes on from there", async () => {
    await ask("Add a task to call the dentist");
    const [question, answer] = intel().session.messages;
    expect(question.content).toBe("Add a task to call the dentist");
    expect(answer.parts?.map((p) => p.kind)).toContain("run");
    expect(answer.content).toMatch(/```steps\n- Added “call the dentist” to .+\n```/);
    expect((await getRecentConversations(1))[0].id).toBe(intel().session.conversationId);
    // The model keeps its own view of the conversation …
    const known = intel().session.transcript!.value.entries.length;
    await ask("Remember that I like tea");
    expect(intel().session.transcript!.value.entries.length).toBeGreaterThan(known);
    expect(intel().session.messages).toHaveLength(4);

    // … and is told when something was taken back.
    const run = intel().runs.find((r) => r.action.action === "add_memory_fact")!;
    await intel().undoRun(run.id);
    expect(intel().runs.find((r) => r.id === run.id)).toMatchObject({ status: "undone", undo: undefined });
    expect(JSON.stringify(intel().session.transcript!.value.entries.at(-1))).toContain("I took this back: Remembered: I like tea");
  }, 20_000);

  it("keeps one question for later and asks it by itself", async () => {
    const first = ask("What is due?");
    await vi.waitFor(() => expect(intel().live).not.toBeNull());
    await ask("And my calendar?");
    expect(intel().queued).toBe("And my calendar?");
    await first;
    await vi.waitFor(() => expect(intel().session.messages.length).toBe(4), 8_000);
    expect(intel().session.messages[2].content).toBe("And my calendar?");
    expect(intel().queued).toBeNull();
  }, 20_000);

  it("stops, keeps what is there and gives the waiting question back", async () => {
    const running = ask("Run `ls`");
    await vi.waitFor(() => expect(intel().approvals).toHaveLength(1), 5_000);
    await ask("Then commit");
    await stop();
    await running;
    expect(intel().session.messages[1]).toMatchObject({ ended: "stopped" });
    expect(intel().draft).toBe("Then commit");
    expect(useAetherStore.getState().busy).toBe(false);
  }, 20_000);

  it("keeps a question that could not be answered", async () => {
    useAetherStore.setState({ provider: "claude" });
    await ask("Hello?");
    expect(intel().failed).toEqual({ prompt: "Hello?", error: "No Claude API key yet. Add it in Settings → Models." });
    expect(intel().session.messages).toHaveLength(0);
    await idle();
  });

  it("saves what was done as plain lines and reads them back", () => {
    const run = (id: string, message: string, status = "done") => ({ id, message, status }) as never;
    const content = contentOf(
      [{ kind: "text", text: "I look." }, { kind: "run", runId: "a" }, { kind: "run", runId: "b" }, { kind: "run", runId: "c" }, { kind: "text", text: "Done." }],
      [run("a", "Read “Plan”"), run("b", "Two\nlines"), run("c", "No", "denied")]
    );
    expect(content).toBe("I look.\n\n```steps\n- Read “Plan”\n- Two lines\n```\n\nDone.");
    expect(savedParts(content)).toEqual([{ text: "I look." }, { steps: ["Read “Plan”", "Two lines"] }, { text: "Done." }]);
    expect(spokenText(content)).toBe("I look.\n\nDone.");
    expect(savedParts("Just text")).toEqual([{ text: "Just text" }]);
  });
});

describe("routines", () => {
  const routine = (more: Partial<Routine> = {}): Routine => ({
    id: "",
    name: "Morning",
    ask: "What is due today?",
    time: "08:00",
    days: [],
    note: null,
    enabled: true,
    last_day: null,
    result: null,
    ...more,
  });

  it("are due once a day, from their time on, on their days", () => {
    const thursday = new Date(2026, 11, 24, 8, 0);
    expect(dueRoutines([routine()], new Date(2026, 11, 24, 7, 59))).toEqual([]);
    expect(dueRoutines([routine()], thursday)).toHaveLength(1);
    // Missed in the morning, made up for in the evening, then not again.
    expect(dueRoutines([routine()], new Date(2026, 11, 24, 22, 0))).toHaveLength(1);
    expect(dueRoutines([routine({ last_day: "2026-12-24" })], thursday)).toEqual([]);
    expect(dueRoutines([routine({ days: [1, 2] })], thursday)).toEqual([]);
    expect(dueRoutines([routine({ days: [4] })], thursday)).toHaveLength(1);
    expect(dueRoutines([routine({ days: [7] })], new Date(2026, 11, 27, 9, 0))).toHaveLength(1);
    expect(dueRoutines([routine({ enabled: false })], thursday)).toEqual([]);
    expect(describeDays([])).toBe("every day");
    expect(describeDays([5, 1, 3])).toBe("Mon, Wed, Fri");
  });

  it("leave a result for Today and do not touch the conversation", async () => {
    const saved = await saveRoutine(routine());
    await runRoutine(saved);
    await vi.waitFor(() => expect(useRoutineStore.getState().routines[0]?.result).toBeTruthy(), 5_000);
    const [done] = useRoutineStore.getState().routines;
    expect(done.result).toMatchObject({ failed: false, seen: false });
    expect(done.result!.text.length).toBeGreaterThan(10);
    expect(done.last_day).not.toBeNull();
    expect(intel().session.messages).toHaveLength(0);
    expect(useRoutineStore.getState().running).toBeNull();
  }, 20_000);

  it("say when they did not work, and are not tried over and over", async () => {
    useAetherStore.setState({ provider: "claude" });
    await runRoutine(await saveRoutine(routine()));
    await vi.waitFor(() => expect(useRoutineStore.getState().routines[0]?.result?.failed).toBe(true));
    expect(useRoutineStore.getState().routines[0].result!.text).toContain("No Claude API key");
    expect(dueRoutines(useRoutineStore.getState().routines, new Date())).toEqual([]);
  });
});
