import { ArrowRight, FileText, FolderGit2, FolderPlus, NotebookPen } from "lucide-react";
import type { ReactNode } from "react";
import type { Conversation, Project, VaultNote } from "../../types";
import { relativeFolder, relativeTime } from "../../lib/home/format";
import { conversationTitle, gitStatusLabel, recentConversations, recentNotes, recentProjects } from "../../lib/home/recent";
import { AgentOrb } from "../../shell/AgentOrb";

interface ContinueCardsProps {
  now: number;
  vaultPath: string | null;
  notes: VaultNote[];
  projects: Project[];
  conversations: Conversation[];
  onOpenNote: (path: string) => void;
  onOpenProject: (project: Project) => void;
  onOpenConversation: (conversation: Conversation) => void;
  onNewNote: () => void;
  onAddProject: () => void;
  onAskAgent: () => void;
}

/** The last project, note and conversation: one click back into each. */
export function ContinueCards(props: ContinueCardsProps) {
  const { now, vaultPath } = props;
  const [project] = recentProjects(props.projects, 1);
  const [note] = recentNotes(props.notes, 1);
  const [chat] = recentConversations(props.conversations, 1);

  return (
    <section className="today-section" aria-label="Continue">
      <h2>Pick up where you left off</h2>
      <div className="continue-cards">
        {project ? (
          <Card
            area="code"
            icon={<FolderGit2 size={18} />}
            kind="Project"
            title={project.name}
            detail={[project.git_branch, project.git_status && gitStatusLabel(project.git_status)].filter(Boolean).join(" · ") || project.language}
            time={project.last_commit_date ? relativeTime(project.last_commit_date * 1000, now) : null}
            onClick={() => props.onOpenProject(project)}
          />
        ) : (
          <Card area="code" icon={<FolderPlus size={18} />} kind="Project" title="Add your code" detail="Choose the folder your projects live in" onClick={props.onAddProject} />
        )}
        {note ? (
          <Card
            area="notes"
            icon={<FileText size={18} />}
            kind="Note"
            title={note.name}
            detail={relativeFolder(note.path, vaultPath) || "Notes"}
            time={relativeTime(note.mtime * 1000, now)}
            onClick={() => props.onOpenNote(note.path)}
          />
        ) : (
          <Card area="notes" icon={<NotebookPen size={18} />} kind="Note" title="Write a first note" detail="Plain Markdown files in your own folder" onClick={props.onNewNote} />
        )}
        <Card
          area="agent"
          icon={<AgentOrb size={20} />}
          kind="Agent"
          title={chat ? conversationTitle(chat) : "Ask the agent"}
          detail={chat ? `${chat.messages.length} message${chat.messages.length === 1 ? "" : "s"}` : "It knows your notes, tasks and calendar"}
          time={chat ? relativeTime(chat.timestamp * 1000, now) : null}
          onClick={() => (chat ? props.onOpenConversation(chat) : props.onAskAgent())}
        />
      </div>
    </section>
  );
}

function Card(props: { area: string; icon: ReactNode; kind: string; title: string; detail: string; time?: string | null; onClick: () => void }) {
  return (
    <button type="button" className="continue-card" data-area={props.area} onClick={props.onClick}>
      <span className="continue-card-top">
        <span className="continue-card-icon" aria-hidden="true">
          {props.icon}
        </span>
        <span className="continue-card-kind">{props.kind}</span>
        <ArrowRight className="continue-card-go" size={16} aria-hidden="true" />
      </span>
      <span className="continue-card-title">{props.title}</span>
      <span className="continue-card-detail">
        <span>{props.detail}</span>
        {props.time && <time>{props.time}</time>}
      </span>
    </button>
  );
}
