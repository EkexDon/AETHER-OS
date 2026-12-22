import { useEffect, useMemo, useState } from "react";
import { CloudDownload, FolderGit2, FolderPlus, FolderX, Plus, RefreshCw } from "lucide-react";
import type { Project } from "../../types";
import { relativeTime } from "../../lib/home/format";
import { gitStatusLabel } from "../../lib/home/recent";
import { addProjectDir, getProjectDirs, removeProjectDir } from "../../lib/ipc";
import { canPickFolder, folderName, pickFolder } from "../../lib/onboarding/vaultActions";
import { languageSign } from "../../lib/projects/languages";
import { useProjectsStore } from "../../lib/projects/store";
import { useAetherStore } from "../../lib/store";
import { Button, EmptyState, IconButton, Menu, MenuAction, MenuSeparator, Popover, SearchField, Spinner, ViewHeader, cx, toast } from "../../ui";
import { useNow } from "../home/hooks";
import { ProjectPage } from "./ProjectPage";

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Projects: everything in the code folders, and the page of the one that is open. */
export function ProjectsView() {
  const page = useProjectsStore((s) => s.page);
  const projects = useAetherStore((s) => s.projects);
  if (page) return <ProjectPage key={page} path={page} project={projects.find((p) => p.path === page)} />;
  return <ProjectList projects={projects} />;
}

function ProjectList({ projects }: { projects: Project[] }) {
  const { rescan, openPage, setDialog } = useProjectsStore.getState();
  const [dirs, setDirs] = useState<string[] | null>(null);
  const [scanning, setScanning] = useState(false);
  const [query, setQuery] = useState("");
  const [error, setError] = useState<string | null>(null);

  const load = async (change?: () => Promise<string[]>) => {
    setScanning(true);
    setError(null);
    try {
      setDirs(change ? await change() : await getProjectDirs());
      await rescan();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setScanning(false);
    }
  };
  useEffect(() => {
    void load();
    // Once per visit; the button reads again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const addFolder = async () => {
    if (!canPickFolder()) {
      toast.info("Choosing a folder needs the desktop app");
      return;
    }
    const picked = await pickFolder("Choose a folder with your projects");
    if (picked) await load(() => addProjectDir(picked));
  };

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? projects.filter((p) => [p.name, p.language, p.git_branch ?? ""].some((t) => t.toLowerCase().includes(q))) : projects;
  }, [projects, query]);

  return (
    <div className="view is-column projects-view">
      <ViewHeader
        title="Projects"
        actions={
          <>
            {projects.length > 6 && <SearchField size="sm" value={query} onChange={setQuery} placeholder="Find a project" className="projects-search" />}
            <IconButton label="Read the folders again" icon={scanning ? <Spinner size={14} /> : <RefreshCw size={14} />} disabled={scanning} onClick={() => void load()} />
            <Popover
              placement="bottom-end"
              aria-label="Code folders"
              trigger={
                <Button variant="ghost" size="sm">
                  Folders
                </Button>
              }
            >
              {(close) => (
                <Menu aria-label="Code folders">
                  {dirs?.map((dir) => (
                    <MenuAction
                      key={dir}
                      icon={FolderX}
                      label={`Remove ${folderName(dir)}`}
                      description={dir}
                      onSelect={() => {
                        close();
                        void load(() => removeProjectDir(dir));
                      }}
                    />
                  ))}
                  {!!dirs?.length && <MenuSeparator />}
                  <MenuAction
                    icon={FolderPlus}
                    label="Add a folder…"
                    onSelect={() => {
                      close();
                      void addFolder();
                    }}
                  />
                </Menu>
              )}
            </Popover>
            <Button size="sm" iconLeft={<CloudDownload size={14} />} onClick={() => setDialog("clone")}>
              Clone
            </Button>
            <Button size="sm" variant="primary" iconLeft={<Plus size={14} />} onClick={() => setDialog("new")}>
              New project
            </Button>
          </>
        }
      />
      <div className="view-body">
        {error && (
          <p className="ui-notice ui-notice-danger" role="alert">
            {error}
          </p>
        )}
        {projects.length === 0 && dirs !== null && !scanning ? (
          <EmptyState
            icon={FolderGit2}
            title={dirs.length === 0 ? "Where is your code?" : "No projects here yet"}
            description={
              dirs.length === 0
                ? "Choose the folder your projects live in. AETHER finds everything with Git or a build file in it."
                : "Clone one or start a new one."
            }
            action={
              dirs.length === 0 ? (
                <Button variant="primary" onClick={() => void addFolder()}>
                  Choose a folder
                </Button>
              ) : undefined
            }
          />
        ) : shown.length === 0 && query ? (
          <EmptyState size="sm" icon={FolderGit2} title={`No project matches “${query}”`} />
        ) : (
          <ProjectCards projects={shown} onOpen={openPage} />
        )}
      </div>
    </div>
  );
}

/** Projects as cards: language, name, state and the last commit. */
export function ProjectCards({ projects, onOpen }: { projects: Project[]; onOpen: (path: string) => void }) {
  const now = useNow(60_000);
  return (
    <div className="projects-grid">
      {projects.map((p) => {
        const sign = languageSign(p.language, p.name);
        const clean = p.git_status === null || p.git_status === "clean";
        return (
          <button key={p.path} type="button" className="project-card" title={p.path} onClick={() => onOpen(p.path)}>
            <span className="project-sign" style={{ background: sign.color }} aria-hidden="true">
              {sign.short}
            </span>
            <span className="project-card-name">{p.name}</span>
            <span className="project-card-state">
              <span className={cx("project-dot", !clean && "is-dirty")} aria-hidden="true" />
              {p.git_branch ? `${p.git_branch} · ${gitStatusLabel(p.git_status)}` : sign.label}
            </span>
            <span className="project-card-last">
              <span>{p.last_commit_msg ?? "No commits yet"}</span>
              {p.last_commit_date && <time>{relativeTime(p.last_commit_date * 1000, now)}</time>}
            </span>
          </button>
        );
      })}
    </div>
  );
}
