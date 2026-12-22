/** Command palette contributions of the Study workspace. */
import { GraduationCap, Plus, Sparkles } from "lucide-react";
import type { CommandContribution } from "../commands/registry";
import { useAetherStore } from "../store";
import { useStudyStore } from "../studyStore";

const GROUP = "Study";

export const studyCommands: CommandContribution[] = [
  {
    id: "study.now",
    title: "Study now",
    group: GROUP,
    icon: GraduationCap,
    shortcut: "mod+alt+g",
    keywords: ["flashcards", "cards", "review", "learn", "spaced repetition"],
    run: async (ctx) => {
      ctx.setView("study");
      await useStudyStore.getState().start(null);
    },
  },
  {
    id: "study.generate",
    title: "Generate flashcards from current note",
    group: GROUP,
    icon: Sparkles,
    shortcut: "mod+alt+shift+g",
    keywords: ["ai", "cards", "study"],
    when: () => useAetherStore.getState().selectedNotePath !== null,
    run: (ctx) => {
      ctx.closeLauncher();
      useStudyStore.getState().openGenerate(useAetherStore.getState().selectedNotePath);
    },
  },
  {
    id: "study.add",
    title: "Add flashcard",
    group: GROUP,
    icon: Plus,
    shortcut: "mod+alt+f",
    keywords: ["card", "new", "study", "question"],
    run: (ctx) => {
      ctx.closeLauncher();
      useStudyStore.getState().openAdd(null);
    },
  },
];
