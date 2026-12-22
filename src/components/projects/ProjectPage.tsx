import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  ArrowUpRight,
  ChevronLeft,
  CircleDot,
  Code2,
  FileText,
  Folder,
  GitBranch,
  GitPullRequest,
  MoreHorizontal,
  NotebookPen,
  SquareTerminal,
} from "lucide-react";
import type { CommitInfo, GitHubItem, GitHubOverview, Project, RepoStatus, SearchHit } from "../../types";
import { relativeTime } from "../../lib/home/format";
import { useHomeStore } from "../../lib/homeStore";
import {
  createNote,
  createTask,
  createTaskProject,
  gitInit,
  gitLog,
  gitStatus,
  gitWebUrl,
  githubOverview,
  ideListDir,
  ideReadFile,
  openInFinder,
  openProject,
  searchQuery,
} from "../../lib/ipc";
import { DEFAULT_CALENDAR_COLOR } from "../../lib/calendarColors";
import { plannerTasks, parseQuickTask } from "../../lib/planner/plan";
import { usePlannerStore } from "../../lib/plannerStore";
import { languageSign } from "../../lib/projects/languages";
import { useProjectsStore } from "../../lib/projects/store";
import { editorLabel } from "../../lib/search/actions";
import { isMacPlatform } from "../../lib/shortcuts";
import { useAetherStore } from "../../lib/store";
import { todayIso } from "../../lib/vaulttasks/dates";
import { useShellStore } from "../../shell/shellStore";
import { Badge, Button, Checkbox, IconButton, Input, Menu, MenuAction, Popover, toast } from "../../ui";
import { MarkdownRenderer } from "../MarkdownRenderer";
import { useNow } from "../home/hooks";
import { RemoteActions } from "./RemoteActions";

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));
/** Shown as the project's front page, first match wins. */
const README = /^readme(\.(md|markdown|txt))?$/i;

/**
 * A project's home: its state in Git, what is to do, the notes about it and
 * what waits on GitHub — around its README.
 */
export function ProjectPage({ path, project }: { path: string; project: Project | undefined }) {
  const name = project?.name ?? path.split(/[\\/]/).pop() ?? path;
  const sign = languageSign(project?.language ?? "", project?.name);
  const version = useProjectsStore((s) => s.version);
  const { setPage, openEditor, openTerminal } = useProjectsStore.getState();
  const preferredEditor = useAetherStore((s) => s.preferredEditor);
  const [status, setStatus] = useState<RepoStatus | "none" | null>(null);
  const [commits, setCommits] = useState<CommitInfo[]>([]);
  const [readme, setReadme] = useState<string | null>(null);
  const [page, setWebPage] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const [s, log, url] = await Promise.all([gitStatus(path), gitLog(path, 6), gitWebUrl(path).catch(() => null)]);
      setStatus(s);
      setCommits(log);
      setWebPage(url);
    } catch {
      setStatus("none");
    }
  }, [path]);

  useEffect(() => {
    void refresh();
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, [refresh, version]);

  useEffect(() => {
    let alive = true;
    void ideListDir(path)
      .then((entries) => entries.find((e) => !e.is_dir && README.test(e.name)))
      .then((file) => (file ? ideReadFile(file.path) : null))
      .catch(() => null)
      .then((text) => alive && setReadme(text));
    return () => {
      alive = false;
    };
  }, [path, version]);

  const report = (what: string) => (e: unknown) => toast.error(what, { description: errorText(e) });
  return (
    <div className="view is-column project-page">
      <div className="view-body">
        <button type="button" className="project-back" onClick={() => setPage(null)}>
          <ChevronLeft size={16} aria-hidden="true" /> All projects
        </button>
        <header className="project-head">
          <span className="project-sign is-large" style={{ background: sign.color }} aria-hidden="true">
            {sign.short}
          </span>
          <div className="project-head-text">
            <h1>{name}</h1>
            <p title={path}>{path.replace(/^\/Users\/[^/]+|^\/home\/[^/]+/, "~")}</p>
          </div>
          <Button iconLeft={<SquareTerminal size={16} />} onClick={() => openTerminal(path)}>
            Terminal
          </Button>
          <Button variant="primary" iconLeft={<Code2 size={16} />} onClick={() => openEditor(path)}>
            Open editor
          </Button>
          <Popover placement="bottom-end" aria-label="More" trigger={<IconButton label="More" icon={<MoreHorizontal size={16} />} />}>
            {(close) => (
              <Menu aria-label="More">
                {page && (
                  <MenuAction
                    icon={ArrowUpRight}
                    label="Open its web page"
                    onSelect={() => {
                      close();
                      useShellStore.getState().openWeb(page);
                    }}
                  />
                )}
                <MenuAction
                  icon={Folder}
                  label={isMacPlatform() ? "Show in Finder" : "Show the folder"}
                  onSelect={() => {
                    close();
                    void openInFinder(path).catch(report("Could not open the folder"));
                  }}
                />
                <MenuAction
                  icon={Code2}
                  label={`Open in ${editorLabel(preferredEditor)}`}
                  onSelect={() => {
                    close();
                    void openProject(path, preferredEditor).catch(report("Could not start the editor"));
                  }}
                />
              </Menu>
            )}
          </Popover>
        </header>

        {status === "none" ? (
          <section className="project-git">
            <GitBranch size={18} aria-hidden="true" />
            <p>
              <strong>Not under version control yet</strong>
              <span>With Git you can go back to every earlier state.</span>
            </p>
            <Button onClick={() => void gitInit(path).then(refresh).catch(report("Git could not start"))}>Start with Git</Button>
          </section>
        ) : (
          status && <GitCard path={path} status={status} />
        )}

        <div className="project-columns">
          <main>
            {readme !== null ? (
              <article className="project-readme">
                <MarkdownRenderer content={readme} allowMedia={false} />
              </article>
            ) : (
              <p className="project-none">This project has no README yet.</p>
            )}
          </main>
          <aside>
            <ProjectTodos name={name} />
            <ProjectNotes name={name} />
            <OnGitHub path={path} version={version} />
            {commits.length > 0 && <Commits commits={commits} />}
          </aside>
        </div>
      </div>
    </div>
  );
}

function GitCard({ path, status }: { path: string; status: RepoStatus }) {
  const changed = status.entries.length;
  return (
    <section className="project-git" aria-label="Git">
      <GitBranch size={18} aria-hidden="true" />
      <p>
        <strong>{status.branch}</strong>
        <span>{changed === 0 ? "Everything committed" : `${changed} changed file${changed === 1 ? "" : "s"}`}</span>
      </p>
      {changed > 0 && <Button onClick={() => useProjectsStore.getState().openEditor(path, "git")}>Review and commit</Button>}
      <RemoteActions path={path} status={status} />
    </section>
  );
}

function Panel({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="project-panel" aria-label={title}>
      <header>
        <h2>{title}</h2>
        {action}
      </header>
      {children}
    </section>
  );
}

/** The tasks of the board that carries the project's name. */
function ProjectTodos({ name }: { name: string }) {
  const boardTasks = useHomeStore((s) => s.boardTasks);
  const boards = useHomeStore((s) => s.taskProjects);
  const [line, setLine] = useState("");
  const [busy, setBusy] = useState(false);
  const board = boards.find((b) => b.name.toLowerCase() === name.toLowerCase());
  const tasks = useMemo(
    () => plannerTasks(board ? boardTasks.filter((t) => t.project_id === board.id) : [], boards, []),
    [board, boardTasks, boards]
  );
  useEffect(() => {
    void useHomeStore.getState().refreshTasks();
  }, []);

  const add = async () => {
    const { title, due, priority } = parseQuickTask(line, todayIso());
    if (!title || busy) return;
    setBusy(true);
    try {
      const target = board ?? (await createTaskProject({ name, description: "", color: DEFAULT_CALENDAR_COLOR }));
      await createTask({ projectId: target.id, title, description: "", status: "todo", priority, dueDate: due, labels: [] });
      setLine("");
      await useHomeStore.getState().refreshTasks();
    } catch (e) {
      toast.error("Could not add the task", { description: errorText(e) });
    } finally {
      setBusy(false);
    }
  };
  return (
    <Panel
      title="To do"
      action={
        board && (
          <button
            type="button"
            onClick={() => {
              const aether = useAetherStore.getState();
              aether.setTaskProjects(boards);
              aether.setSelectedProjectId(board.id);
              aether.setView("tasks");
            }}
          >
            Board
          </button>
        )
      }
    >
      <ul>
        {tasks.slice(0, 6).map((task) => (
          <li key={task.key}>
            <Checkbox checked={false} onChange={() => void usePlannerStore.getState().complete(task)} label={task.title} />
          </li>
        ))}
      </ul>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void add();
        }}
      >
        <Input size="sm" aria-label="Add a task to this project" placeholder="Add a task…" value={line} disabled={busy} onChange={(e) => setLine(e.target.value)} />
      </form>
    </Panel>
  );
}

/** Notes that mention the project. */
function ProjectNotes({ name }: { name: string }) {
  const hasVault = useAetherStore((s) => s.vaultPath !== null);
  const [notes, setNotes] = useState<SearchHit[]>([]);
  useEffect(() => {
    if (!hasVault) return;
    let alive = true;
    void searchQuery(name, { kinds: ["note"], limit: 5 })
      .then((hits) => alive && setNotes(hits))
      .catch(() => alive && setNotes([]));
    return () => {
      alive = false;
    };
  }, [name, hasVault]);
  if (!hasVault) return null;

  const open = (path: string) => {
    const aether = useAetherStore.getState();
    aether.selectNote(path);
    aether.setView("editor");
  };
  const own = notes.find((n) => n.title.toLowerCase() === name.toLowerCase());
  const write = async () => {
    try {
      const path = await createNote(`Projects/${name}.md`, `# ${name}\n\n`);
      await useHomeStore.getState().refreshVault().catch(() => undefined);
      open(path);
    } catch (e) {
      toast.error("Could not create the note", { description: errorText(e) });
    }
  };
  return (
    <Panel
      title="Notes"
      action={
        !own && (
          <button type="button" onClick={() => void write()}>
            New note
          </button>
        )
      }
    >
      <ul>
        {notes.map((note) => (
          <li key={note.id}>
            <button type="button" className="project-link" onClick={() => open(note.path)}>
              <FileText size={14} aria-hidden="true" />
              <span>{note.title}</span>
            </button>
          </li>
        ))}
      </ul>
      {notes.length === 0 && (
        <p className="project-none">
          <NotebookPen size={14} aria-hidden="true" /> No note mentions this project yet.
        </p>
      )}
    </Panel>
  );
}

const REVIEW: Record<string, { label: string; tone: "success" | "warning" | "neutral" }> = {
  APPROVED: { label: "Approved", tone: "success" },
  CHANGES_REQUESTED: { label: "Changes asked", tone: "warning" },
  REVIEW_REQUIRED: { label: "Needs review", tone: "neutral" },
};

/** Open pull requests and issues; quiet when GitHub has no part in this. */
function OnGitHub({ path, version }: { path: string; version: number }) {
  const [data, setData] = useState<GitHubOverview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const loaded = useRef<string | null>(null);
  useEffect(() => {
    let alive = true;
    if (loaded.current !== path) setData(null);
    void githubOverview(path)
      .then((overview) => {
        if (!alive) return;
        loaded.current = path;
        setData(overview);
        setError(null);
      })
      .catch((e) => alive && setError(errorText(e)));
    return () => {
      alive = false;
    };
  }, [path, version]);

  if (error) {
    return (
      <Panel title="On GitHub">
        <p className="project-none">{error}</p>
      </Panel>
    );
  }
  if (!data || data.access === "no_remote") return null;
  if (data.access !== "ready") {
    return (
      <Panel title="On GitHub">
        <p className="project-none">
          {data.access === "no_tool" ? (
            <>
              Install the GitHub tool (<code>brew install gh</code>) to see issues and pull requests here.
            </>
          ) : (
            <>
              Run <code>gh auth login</code> in the terminal to see issues and pull requests here.
            </>
          )}
        </p>
      </Panel>
    );
  }
  const rows = [...data.pulls.map((item) => ({ item, pull: true })), ...data.issues.map((item) => ({ item, pull: false }))];
  return (
    <Panel title="On GitHub">
      {rows.length === 0 ? (
        <p className="project-none">No open issues or pull requests.</p>
      ) : (
        <ul>
          {rows.map(({ item, pull }) => (
            <GitHubRow key={`${pull}${item.number}`} item={item} pull={pull} />
          ))}
        </ul>
      )}
    </Panel>
  );
}

function GitHubRow({ item, pull }: { item: GitHubItem; pull: boolean }) {
  const now = useNow(60_000);
  const review = item.draft ? { label: "Draft", tone: "neutral" as const } : item.review ? REVIEW[item.review] : undefined;
  return (
    <li>
      <button type="button" className="project-link" onClick={() => useShellStore.getState().openWeb(item.url)}>
        {pull ? <GitPullRequest size={14} aria-label="Pull request" /> : <CircleDot size={14} aria-label="Issue" />}
        <span>
          {item.title}
          <small>
            #{item.number} · {item.author} · {relativeTime(Date.parse(item.updated_at), now)}
          </small>
        </span>
        {review && <Badge variant={review.tone}>{review.label}</Badge>}
      </button>
    </li>
  );
}

function Commits({ commits }: { commits: CommitInfo[] }) {
  const now = useNow(60_000);
  return (
    <Panel title="Latest commits">
      <ul>
        {commits.map((c) => (
          <li key={c.id} className="project-commit-row">
            <span title={c.summary}>{c.summary}</span>
            <small>
              {c.author} · {relativeTime(c.time * 1000, now)}
            </small>
          </li>
        ))}
      </ul>
    </Panel>
  );
}
