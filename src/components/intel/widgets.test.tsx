import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import type { ActionRun, CompactionState } from "../../lib/intelStore";
import { RunLine } from "../agent/RunLine";
import { CompactionCard } from "./CompactionCard";
import { TokenMeter } from "./TokenMeter";

const compaction: CompactionState = {
  summary: "Topic: Moving to Berlin\nFacts:\n- Moving in October\nDecisions:\n- none\nOpen questions:\n- Which ISP?\nUser preferences:\n- none",
  compactedCount: 6,
  source: "model",
  tokensBefore: 7_000,
  tokensAfter: 1_200,
  modelError: null,
  at: 1,
};

describe("TokenMeter", () => {
  it("colours by tokens / threshold and compacts on click", () => {
    const onCompact = vi.fn();
    const { rerender } = render(<TokenMeter tokens={2_100} threshold={6_000} autoCompact compacting={false} onCompact={onCompact} />);
    const chip = screen.getByRole("button", { name: /about 2100 tokens of 6000/ });
    expect(chip).toHaveClass("is-ok");
    expect(chip).toHaveTextContent("2.1k");
    fireEvent.click(chip);
    expect(onCompact).toHaveBeenCalledTimes(1);
    rerender(<TokenMeter tokens={5_000} threshold={6_000} autoCompact compacting={false} />);
    expect(screen.getByRole("button")).toHaveClass("is-warn");
    expect(screen.getByRole("button")).toBeDisabled();
    rerender(<TokenMeter tokens={7_000} threshold={6_000} autoCompact compacting />);
    expect(screen.getByRole("button")).toHaveClass("is-over", "is-busy");
  });
});

describe("CompactionCard", () => {
  it("collapses by default and reveals the structured summary", () => {
    const onToggle = vi.fn();
    render(<CompactionCard compaction={compaction} showEarlier={false} onToggleEarlier={onToggle} />);
    const head = screen.getByRole("button", { expanded: false });
    expect(head).toHaveTextContent("Conversation summary");
    expect(head).toHaveTextContent("6 earlier messages");
    expect(head).toHaveTextContent("5,800 tokens saved");
    expect(screen.queryByText("Moving in October")).toBeNull();
    fireEvent.click(head);
    expect(screen.getByText("Moving in October")).toBeInTheDocument();
    expect(screen.getByText("Open questions")).toBeInTheDocument();
    expect(screen.queryByText("Decisions")).toBeNull(); // empty sections are hidden
    fireEvent.click(screen.getByRole("button", { name: /Show 6 earlier/ }));
    expect(onToggle).toHaveBeenCalled();
  });

  it("flags extractive fallbacks", () => {
    render(
      <CompactionCard
        compaction={{ ...compaction, source: "extractive", modelError: "Ollama is offline" }}
        showEarlier
        onToggleEarlier={() => undefined}
        defaultOpen
      />
    );
    expect(screen.getByText("fallback")).toHaveAttribute("title", "Ollama is offline");
    expect(screen.getByRole("button", { name: /Hide earlier messages/ })).toBeInTheDocument();
  });
});

describe("RunLine", () => {
  const line = (run: Partial<ActionRun>) =>
    render(<RunLine run={{ id: "1", action: { action: "append_daily", content: "x" }, risk: "safe", status: "done", message: "Added to today’s note", ...run }} />);
  const output = {
    command: "npm test",
    cwd: "/work/app",
    exit_code: 1,
    stdout: "1 failed\n",
    stderr: "AssertionError\n",
    timed_out: false,
    duration_ms: 812,
    truncated: false,
  };

  it("shows a look as one line that opens", () => {
    line({ action: { action: "list_tasks" }, message: "Found 2 open tasks", data: "- [board] Call" });
    expect(screen.queryByText("- [board] Call")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Found 2 open tasks" }));
    expect(screen.getByText("- [board] Call")).toBeInTheDocument();
  });

  it("says what it is doing, what failed and what was not done", () => {
    line({ action: { action: "read_note", path: "Plan" }, status: "running" });
    expect(screen.getByText("Reading “Plan”…")).toBeInTheDocument();
    line({ action: { action: "read_note", path: "Plan" }, status: "error", message: "There is no note." });
    fireEvent.click(screen.getByRole("button", { name: "Did not work: Read “Plan”" }));
    expect(screen.getByText("There is no note.")).toBeInTheDocument();
    line({ action: { action: "git_push", project: "app" }, status: "denied" });
    expect(screen.getByText("Not done: Upload the commits of app")).toBeInTheDocument();
  });

  it("shows the output of a command, also when it was cut", () => {
    line({
      action: { action: "run_command", command: "npm test", cwd: "/work/app" },
      message: "Ran npm test, which ended with code 1",
      output: { ...output, stdout: `1 failed\n[… output truncated at 64 KiB]`, truncated: true },
    });
    fireEvent.click(screen.getByRole("button", { name: /Output · exit 1 · 812 ms · truncated/ }));
    const block = screen.getByLabelText("Command output");
    expect(block).toHaveTextContent("/work/app $ npm test");
    expect(block).toHaveTextContent("AssertionError");
    expect(screen.getByRole("note")).toHaveTextContent("The full output was not kept");
  });
});
