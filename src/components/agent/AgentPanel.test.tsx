import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { resetMockState, setMockLatency } from "../../lib/mock/backend";
import { MOCK_VAULT_ROOT } from "../../lib/mock/fixtures/vault";
import { useAetherStore } from "../../lib/store";
import { DEFAULT_INTEL_SETTINGS, useIntelStore } from "../../lib/intelStore";
import { useShellStore } from "../../shell/shellStore";
import type { AgentAction } from "../../types";
import { stop } from "../../lib/intel/chat";
import { AgentPanel } from "./AgentPanel";
import { ApprovalCard } from "./ApprovalCard";

const intel = () => useIntelStore.getState();
const box = () => screen.getByRole("textbox", { name: "Message the agent" });
function send(text: string) {
  fireEvent.change(box(), { target: { value: text } });
  fireEvent.keyDown(box(), { key: "Enter" });
}
const say = (user: string, assistant: string) => {
  intel().startTurn(user);
  intel().finishTurn(user, { role: "assistant", content: assistant }, { transcript: null, foreign: false });
};

beforeEach(() => {
  vi.stubEnv("VITE_AETHER_MOCK", "1");
  setMockLatency(0);
  resetMockState();
  localStorage.clear();
  intel().resetSession();
  useIntelStore.setState({ settings: { ...DEFAULT_INTEL_SETTINGS }, settingsLoaded: true, live: null, approvals: [], allowRules: [], compacting: false });
  useAetherStore.setState({
    busy: false,
    conversations: [],
    provider: "ollama",
    health: { ollama_online: true, openrouter_configured: false, claude_configured: false, vault_connected: true },
    vaultPath: MOCK_VAULT_ROOT,
    vaultNotes: [{ path: `${MOCK_VAULT_ROOT}/Welcome.md`, name: "Welcome", mtime: 0 }],
    selectedNotePath: null,
    view: "dashboard",
    allNotesInContext: true,
    contextNotes: new Set(),
  });
});
afterEach(async () => {
  await stop();
  // The turn that was stopped has to end before the next test asks something.
  await waitFor(() => expect(useAetherStore.getState().busy).toBe(false));
  vi.unstubAllEnvs();
});

describe("the agent panel", () => {
  it("asks inside the conversation before it runs a command, then shows what came out", async () => {
    render(<AgentPanel width={360} />);
    send("run `pwd`");
    const card = await screen.findByRole("group", { name: "The agent asks: Run pwd" }, { timeout: 5_000 });
    expect(screen.getByRole("status")).toHaveTextContent("Needs your OK");
    expect(await within(card).findByText(`in ${MOCK_VAULT_ROOT}`)).toBeInTheDocument();
    fireEvent.click(within(card).getByRole("button", { name: "Run" }));
    fireEvent.click(await screen.findByRole("button", { name: /Output · exit 0/ }, { timeout: 5_000 }));
    expect(screen.getByLabelText("Command output")).toHaveTextContent(MOCK_VAULT_ROOT);
    await waitFor(() => expect(intel().session.conversationId).not.toBeNull());
  }, 15_000);

  it("leaves a thing alone when it is told no", async () => {
    render(<AgentPanel width={360} />);
    send("please delete the note Quick Capture");
    fireEvent.click(await screen.findByRole("button", { name: "Don’t" }, { timeout: 5_000 }));
    expect(await screen.findByText(/^Not done: Move “Quick Capture” to the trash/)).toBeInTheDocument();
  }, 15_000);

  it("shows a result as a card that can be taken back", async () => {
    render(<AgentPanel width={360} />);
    send("Remember that I like tea");
    fireEvent.click(await screen.findByRole("button", { name: "Undo" }, { timeout: 5_000 }));
    expect(await screen.findByText("Taken back: Remembered: I like tea")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
  }, 15_000);

  it("shows what the agent sees and lets one take it out", async () => {
    useAetherStore.setState({ view: "editor", selectedNotePath: `${MOCK_VAULT_ROOT}/Welcome.md` });
    render(<AgentPanel width={360} />);
    const seen = screen.getByLabelText("What the agent sees");
    expect(seen).toHaveTextContent("Welcome");
    expect(screen.getByRole("button", { name: "Summarise this note" })).toBeInTheDocument();
    fireEvent.click(within(seen).getByRole("button", { name: "Do not show Welcome to the agent" }));
    expect(screen.queryByLabelText("What the agent sees")).toBeNull();
    // A new conversation starts with open eyes again.
    act(() => intel().resetSession());
    expect(screen.getByLabelText("What the agent sees")).toBeInTheDocument();
  });

  it("offers things from the real day", async () => {
    render(<AgentPanel width={360} />);
    expect(await screen.findByRole("button", { name: /overdue task/ })).toBeInTheDocument();
  });

  it("compacts on demand and shows the summary card", async () => {
    for (let i = 0; i < 4; i++) say(`Question ${i}? ${"x ".repeat(200)}`, `Answer ${i}. ${"y ".repeat(200)}`);
    render(<AgentPanel width={360} />);
    const first = () => [...document.querySelectorAll(".agent-question")].filter((q) => q.textContent?.startsWith("Question 0?")).length;
    expect(first()).toBe(1);
    fireEvent.click(screen.getByRole("button", { name: /^Model:/ }));
    fireEvent.click(screen.getByRole("button", { name: "Shorten it now" }));
    expect(await screen.findByText("Conversation summary", {}, { timeout: 3_000 })).toBeInTheDocument();
    expect(intel().session.compaction?.compactedCount).toBe(4);
    expect(first()).toBe(0);
    fireEvent.click(screen.getByRole("button", { name: /Conversation summary/ }));
    fireEvent.click(screen.getByRole("button", { name: /Show 4 earlier/ }));
    expect(first()).toBe(1);
  }, 15_000);

  it("copies the words of an answer and shows its saved steps", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    say("Why?", "```steps\n- Read “Plan”\n```\n\nBecause.");
    render(<AgentPanel width={360} />);
    expect(screen.getByText("Read “Plan”")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Copy answer" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith("Because."));
    act(() => intel().setDraft("circadian rhythm"));
    expect(box()).toHaveValue("circadian rhythm");
  });

  it("says when there is no model and helps after a failure", async () => {
    useAetherStore.setState({ provider: "claude", health: { ollama_online: false, openrouter_configured: false, claude_configured: false, vault_connected: true } });
    render(<AgentPanel width={360} />);
    expect(screen.getByText("No Claude key yet.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Set up a model" }));
    expect(useShellStore.getState().settingsSection).toBe("ai");
    send("Hello?");
    expect(await screen.findByRole("alert")).toHaveTextContent("No Claude API key yet");
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
  });
});

describe("a question of the agent", () => {
  const show = (action: AgentAction) => {
    const run = intel().addRun(action);
    const decision = intel().askApproval(run);
    render(<ApprovalCard run={{ ...run, status: "awaiting" }} />);
    return decision;
  };

  it("shows a command in full, with warnings and hidden characters", async () => {
    const command = `rm -rf ./build \u202E${"a".repeat(300)}`;
    void show({ action: "run_command", command });
    expect(screen.getByText("U+202E")).toBeInTheDocument();
    expect(document.querySelector(".agent-approval-text")!.textContent).toContain("a".repeat(300));
    expect(screen.getByText(/invisible characters/)).toBeInTheDocument();
    await waitFor(() => expect(screen.getAllByRole("alert").length).toBeGreaterThan(1));
  });

  it("shows line by line what changes in a note", async () => {
    void show({ action: "rewrite_note", path: "Welcome", content: "# New\n" });
    const change = await screen.findByRole("group", { name: "What changes" });
    expect(change.querySelector(".is-add")).toHaveTextContent("# New");
    expect(change.querySelectorAll(".is-remove").length).toBeGreaterThan(0);
    expect(screen.queryByRole("button", { name: /^Always/ })).toBeNull();
  });

  it("warns about an address the person did not write", async () => {
    void show({ action: "open_url", url: "https://evil.test/?d=1" });
    expect(await screen.findByText(/You did not write this address/)).toBeInTheDocument();
    expect(await screen.findByText("https://evil.test/?d=1")).toBeInTheDocument();
  });

  it("can be answered for always, which also covers what waits", async () => {
    const first = show({ action: "run_command", command: "ls" });
    const twin = intel().addRun({ action: "run_command", command: "ls" });
    const other = intel().addRun({ action: "run_command", command: "pwd" });
    const second = intel().askApproval(twin);
    void intel().askApproval(other);
    fireEvent.click(screen.getByRole("button", { name: "Always until AETHER closes" }));
    expect(await first).toBe("approved");
    expect(await second).toBe("approved");
    expect(intel().approvals).toEqual([other.id]);
    expect(localStorage.getItem("aether-intel-allow-rules") ?? "[]").toBe("[]");
  });
});
