/** Fake model answers for the AI writing tools in the browser preview. */
import { registerMockCompletion } from "./completion";

const tidy = (text: string) => text.replace(/[ \t]{2,}/g, " ").replace(/\bteh\b/g, "the").trim();

registerMockCompletion("AETHER writing assistant", (user, system) => {
  const [, task = "improve", variant = ""] = /Task \((\w+)(?:: ([^)]*))?\)/.exec(system) ?? [];
  const lines = user.split("\n").filter((line) => line.trim());
  const plain = (line: string) => line.replace(/^\s*(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?|^#+\s+/, "");
  switch (task) {
    case "tasks":
      return lines.map((line) => `- [ ] ${plain(line)}`).join("\n");
    case "shorter":
      return lines.slice(0, Math.max(1, Math.ceil(lines.length / 2))).join("\n");
    case "longer":
      return `${tidy(user)}\n\nA little more context would make the next step clear.`;
    case "summarise":
      return `In short: ${plain(lines[0] ?? "")}`;
    case "explain":
      return `This passage is about ${plain(lines[0] ?? "").slice(0, 80)}`;
    case "continue":
      return "The next step is to write down what happens after that.";
    case "translate":
      return `(${variant}) ${tidy(user)}`;
    default:
      return tidy(user);
  }
});
