import { FilePlus2, LayoutTemplate, Save } from "lucide-react";
import type { CommandContribution } from "../commands/registry";
import type { CommandContext } from "../commands/context";
import { useAetherStore } from "../store";
import { useTemplatesStore } from "../templatesStore";

const inNote = (ctx: CommandContext) => ctx.view === "editor" && !!useAetherStore.getState().selectedNotePath;

/** Palette entries of note templates. */
export const templatesCommands: CommandContribution[] = [
  {
    id: "templates.newNote",
    title: "New note from template…",
    group: "Templates",
    icon: FilePlus2,
    keywords: ["meeting", "project", "daily", "create"],
    run: (ctx) => {
      ctx.closeLauncher();
      useTemplatesStore.getState().setFromTemplate(true);
      ctx.openNewNote();
    },
  },
  {
    id: "templates.insert",
    title: "Insert template into note",
    group: "Templates",
    icon: LayoutTemplate,
    when: inNote,
    run: (ctx) => {
      ctx.closeLauncher();
      useTemplatesStore.getState().setDialog("insert");
    },
  },
  {
    id: "templates.saveAs",
    title: "Save note as template",
    group: "Templates",
    icon: Save,
    when: inNote,
    run: (ctx) => {
      ctx.closeLauncher();
      useTemplatesStore.getState().setDialog("saveAs");
    },
  },
];
