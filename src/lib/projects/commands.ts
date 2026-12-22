/** Command palette contributions of Projects and the code editor. */
import { CloudDownload, FolderPlus, GitBranch, Search } from "lucide-react";
import type { CommandContribution } from "../commands/registry";
import { useIdeStore } from "../ideStore";
import { useAetherStore } from "../store";
import { useProjectsStore } from "./store";

const GROUP = "Code";
const inEditor = () => useAetherStore.getState().view === "ide" && useIdeStore.getState().rootPath !== null;

export const projectCommands: CommandContribution[] = [
  {
    id: "projects.new",
    title: "New project",
    group: GROUP,
    icon: FolderPlus,
    shortcut: "mod+alt+shift+n",
    keywords: ["create", "folder", "repository", "code"],
    run: () => useProjectsStore.getState().setDialog("new"),
  },
  {
    id: "projects.clone",
    title: "Clone a repository",
    group: GROUP,
    icon: CloudDownload,
    keywords: ["git", "github", "gitlab", "download", "repo"],
    run: () => useProjectsStore.getState().setDialog("clone"),
  },
  {
    id: "ide.find",
    title: "Find in project",
    group: GROUP,
    icon: Search,
    shortcut: "mod+alt+shift+f",
    keywords: ["search", "grep", "text", "code"],
    when: () => useIdeStore.getState().rootPath !== null,
    run: (ctx) => {
      useIdeStore.getState().setPanel("search");
      ctx.setView("ide");
    },
  },
  {
    id: "ide.changes",
    title: "Review changes",
    group: GROUP,
    icon: GitBranch,
    keywords: ["git", "diff", "commit", "source control"],
    when: inEditor,
    run: () => useIdeStore.getState().setPanel("git"),
  },
];
