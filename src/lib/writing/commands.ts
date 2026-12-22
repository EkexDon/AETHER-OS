import { Sparkles, WandSparkles } from "lucide-react";
import type { CommandContribution } from "../commands/registry";
import type { CommandContext } from "../commands/context";
import { useAetherStore } from "../store";
import { WRITING_ACTIONS } from "./prompts";
import { useWritingStore } from "./store";

const inNote = (ctx: CommandContext) => ctx.view === "editor" && !!useAetherStore.getState().selectedNotePath;

/** Palette entries of the AI writing tools. */
export const writingCommands: CommandContribution[] = [
  {
    id: "writing.menu",
    title: "AI writing tools",
    group: "Writing",
    icon: WandSparkles,
    shortcut: "mod+alt+a",
    keywords: ["ai", "rewrite", "translate", "selection", "custom"],
    when: inNote,
    run: (ctx) => {
      ctx.closeLauncher();
      useWritingStore.getState().openMenu();
    },
  },
  ...WRITING_ACTIONS.filter((a) => a.id !== "custom").map(
    (action): CommandContribution => ({
      id: `writing.${action.id}`,
      title: `AI: ${action.label}`,
      group: "Writing",
      icon: Sparkles,
      keywords: ["ai", "writing", ...(action.variants ?? [])],
      when: inNote,
      run: (ctx) => {
        ctx.closeLauncher();
        // Actions with a choice open the menu; the rest run at once.
        if (action.variants) useWritingStore.getState().openMenu();
        else void useWritingStore.getState().start(action.id);
      },
    })
  ),
];
