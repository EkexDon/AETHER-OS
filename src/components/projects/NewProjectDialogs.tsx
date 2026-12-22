import { useEffect, useState } from "react";
import { FolderPlus } from "lucide-react";
import type { ProjectTemplate } from "../../types";
import { addProjectDir, getProjectDirs } from "../../lib/ipc";
import { canPickFolder, folderName, pickFolder } from "../../lib/onboarding/vaultActions";
import { languageSign } from "../../lib/projects/languages";
import { CLONE_JOB, useProjectsStore } from "../../lib/projects/store";
import { Button, Input, Modal, Select, cx } from "../../ui";

const TEMPLATES: { id: ProjectTemplate; label: string; language: string }[] = [
  { id: "empty", label: "Empty", language: "" },
  { id: "python", label: "Python", language: "python" },
  { id: "web", label: "Website", language: "html" },
  { id: "java", label: "Java", language: "java" },
  { id: "c", label: "C", language: "c" },
  { id: "rust", label: "Rust", language: "rust" },
  { id: "latex", label: "LaTeX", language: "latex" },
];

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** The "clone" and "new project" dialogs, mounted once by the shell. */
export function ProjectDialogs() {
  const dialog = useProjectsStore((s) => s.dialog);
  if (dialog === "clone") return <CloneDialog />;
  return dialog === "new" ? <NewProjectDialog /> : null;
}

/** The project folders to put something into, and the chosen one. */
function useParentFolder() {
  const [dirs, setDirs] = useState<string[] | null>(null);
  const [parent, setParent] = useState("");
  const use = (list: string[], chosen = list[0] ?? "") => {
    setDirs(list);
    setParent(chosen);
  };
  useEffect(() => {
    void getProjectDirs().then((list) => use(list)).catch(() => use([]));
  }, []);
  const choose = async () => {
    const picked = canPickFolder() ? await pickFolder("Choose a folder for your projects") : null;
    if (picked) use(await addProjectDir(picked), picked);
  };
  return { dirs, parent, setParent, choose };
}

function ParentField({ folder }: { folder: ReturnType<typeof useParentFolder> }) {
  const { dirs, parent, setParent, choose } = folder;
  return (
    <div className="ui-field">
      <span className="ui-field-label">In</span>
      <div className="project-parent">
        {dirs && dirs.length > 0 && (
          <Select
            aria-label="Folder"
            value={parent}
            onChange={(e) => setParent(e.target.value)}
            options={dirs.map((d) => ({ value: d, label: folderName(d) }))}
          />
        )}
        <Button variant="ghost" iconLeft={<FolderPlus size={14} />} onClick={() => void choose().catch(() => undefined)}>
          {dirs?.length === 0 ? "Choose a folder for your projects" : "Other folder…"}
        </Button>
      </div>
    </div>
  );
}

function CloneDialog() {
  const { setDialog, clone, cancel } = useProjectsStore.getState();
  const job = useProjectsStore((s) => s.jobs[CLONE_JOB]);
  const folder = useParentFolder();
  const [url, setUrl] = useState("");
  const [error, setError] = useState<string | null>(null);
  const close = () => {
    if (job) cancel(CLONE_JOB);
    setDialog(null);
  };
  const submit = () => {
    setError(null);
    clone(url, folder.parent).catch((e) => errorText(e) !== "Stopped." && setError(errorText(e)));
  };
  return (
    <Modal open size="sm" title="Clone a repository" description="From GitHub, GitLab or anywhere else you can reach with git." onClose={close}>
      <form
        className="project-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (url.trim() && folder.parent && !job) submit();
        }}
      >
        <label className="ui-field">
          <span className="ui-field-label">Address</span>
          <Input autoFocus value={url} disabled={!!job} spellCheck={false} placeholder="owner/repo or https://github.com/owner/repo" onChange={(e) => setUrl(e.target.value)} />
        </label>
        <ParentField folder={folder} />
        {error && (
          <p className="ui-field-error" role="alert">
            {error}
          </p>
        )}
        {job && (
          <div className="project-progress" role="progressbar" aria-label={job.label} aria-valuenow={job.percent ?? undefined}>
            <span>
              {job.label}
              {job.percent !== null && ` · ${job.percent}%`}
            </span>
            <i className={cx(job.percent === null && "is-waiting")} style={{ width: `${job.percent ?? 30}%` }} />
          </div>
        )}
        <div className="project-form-actions">
          <Button variant="ghost" onClick={close}>
            {job ? "Stop" : "Cancel"}
          </Button>
          <Button type="submit" variant="primary" loading={!!job} disabled={!url.trim() || !folder.parent}>
            Clone
          </Button>
        </div>
      </form>
    </Modal>
  );
}

function NewProjectDialog() {
  const { setDialog, create } = useProjectsStore.getState();
  const folder = useParentFolder();
  const [name, setName] = useState("");
  const [template, setTemplate] = useState<ProjectTemplate>("empty");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      await create(folder.parent, name, template);
    } catch (e) {
      setError(errorText(e));
      setBusy(false);
    }
  };
  return (
    <Modal open size="sm" title="New project" description="A folder with a README, something to start from and Git already on." onClose={() => setDialog(null)}>
      <form
        className="project-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (name.trim() && folder.parent && !busy) void submit();
        }}
      >
        <label className="ui-field">
          <span className="ui-field-label">Name</span>
          <Input autoFocus value={name} spellCheck={false} placeholder="algorithms-homework" onChange={(e) => setName(e.target.value)} />
        </label>
        <div className="project-templates" role="radiogroup" aria-label="Start with">
          {TEMPLATES.map((t) => {
            const sign = languageSign(t.language, t.label);
            return (
              <button
                key={t.id}
                type="button"
                role="radio"
                aria-checked={template === t.id}
                className={cx("project-template", template === t.id && "is-selected")}
                onClick={() => setTemplate(t.id)}
              >
                <span className="project-sign" style={{ background: sign.color }} aria-hidden="true">
                  {sign.short}
                </span>
                {t.label}
              </button>
            );
          })}
        </div>
        <ParentField folder={folder} />
        {error && (
          <p className="ui-field-error" role="alert">
            {error}
          </p>
        )}
        <div className="project-form-actions">
          <Button variant="ghost" onClick={() => setDialog(null)}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" loading={busy} disabled={!name.trim() || !folder.parent}>
            Create
          </Button>
        </div>
      </form>
    </Modal>
  );
}
