import { describe, it, expect } from "vitest";
import {
  parseActionBlocks,
  parseAgentActions,
  streamingText,
  stripActionBlocks,
} from "./agentActions";

describe("agentActions", () => {
  describe("parseAgentActions", () => {
    it("parses a single action from a fenced code block", () => {
      const output = 'Here is your note:\n\n```action\n{"action":"create_note","title":"Ideas","content":"# Hello"}\n```\nDone.';
      const actions = parseAgentActions(output);
      expect(actions).toHaveLength(1);
      expect(actions[0].action).toBe("create_note");
    });

    it("parses multiple actions in one output", () => {
      const output = [
        '```action\n{"action":"create_note","title":"A","content":"a"}\n```',
        '```action\n{"action":"append_daily","content":"reminder"}\n```',
      ].join("\n\n");
      const actions = parseAgentActions(output);
      expect(actions).toHaveLength(2);
      expect(actions[0].action).toBe("create_note");
      expect(actions[1].action).toBe("append_daily");
    });

    it("ignores malformed JSON blocks", () => {
      const output = '```action\n{invalid json}\n```';
      const actions = parseAgentActions(output);
      expect(actions).toHaveLength(0);
    });

    it("keeps a note whose content has its own code fences", () => {
      const content = "# Setup\n```bash\nnpm test\n```\nDone";
      const output = `Here:\n\`\`\`action\n${JSON.stringify({ action: "create_note", title: "Setup", content })}\n\`\`\`\nCreated.`;
      expect(parseAgentActions(output)).toEqual([{ action: "create_note", title: "Setup", content }]);
      expect(stripActionBlocks(output)).toBe("Here:\n\nCreated.");
    });

    it("understands json fences, lists, nested arguments and a missing end", () => {
      expect(parseAgentActions('```json\n{"action":"read_note","path":"A"}\n```')).toHaveLength(1);
      expect(parseAgentActions('```json\n{"action":"fly","path":"A"}\n```')).toHaveLength(0);
      expect(parseAgentActions('```action\n[{"action":"list_tasks"},{"action":"read_note","path":"A"}]\n```')).toHaveLength(2);
      expect(parseAgentActions('```action\n{"action":"read_note","arguments":{"path":"A"}}\n```')).toEqual([
        { action: "read_note", path: "A" },
      ]);
      expect(parseAgentActions('```action\n{"action":"list_tasks"}')).toHaveLength(1);
    });

    it("reports blocks it cannot use", () => {
      const { actions, problems } = parseActionBlocks(
        '```action\n{oops}\n```\n```action\n{"action":"append_note","content":"x"}\n```\n```action\n{"action":"list_tasks"}\n```'
      );
      expect(actions).toHaveLength(1);
      expect(problems).toEqual(["An action block is not valid JSON.", 'append_note: "path" is missing.']);
    });

    it("hides a block that is still streaming", () => {
      expect(streamingText("I'll look.\n```act")).toBe("I'll look.");
      expect(streamingText('I\'ll look.\n```action\n{"action":"sea')).toBe("I'll look.");
      expect(streamingText("Use `npm test`")).toBe("Use `npm test`");
    });

    it("returns empty when there are no action blocks", () => {
      expect(parseAgentActions("just a regular chat reply")).toEqual([]);
    });
  });

  describe("stripActionBlocks", () => {
    it("removes all action blocks from output", () => {
      const output = 'Some prose.\n\n```action\n{"action":"create_note","title":"X","content":"y"}\n```\n\nMore prose.';
      expect(stripActionBlocks(output)).toBe("Some prose.\n\nMore prose.");
    });

    it("returns the input unchanged when there are no action blocks", () => {
      const output = "Just normal text.";
      expect(stripActionBlocks(output)).toBe(output);
    });
  });

});
