import { ChevronDown, LayoutGrid } from "lucide-react";
import { useIdeStore } from "../../lib/ideStore";
import { languageSign } from "../../lib/projects/languages";
import { useProjectsStore } from "../../lib/projects/store";
import { useAetherStore } from "../../lib/store";
import { Menu, MenuAction, MenuSeparator, Popover } from "../../ui";

/** The project you are in, for all of Code; its menu leads to the others. */
export function ProjectSwitcher() {
  const root = useIdeStore((s) => s.rootPath);
  const projects = useAetherStore((s) => s.projects);
  const view = useAetherStore((s) => s.view);
  const { openPage, setPage } = useProjectsStore.getState();
  if (!root) return null;
  const current = projects.find((p) => p.path === root);
  const name = current?.name ?? root.split(/[\\/]/).pop();
  const sign = languageSign(current?.language ?? "", current?.name);

  const pick = (path: string) => {
    if (view === "projects") openPage(path);
    else {
      useIdeStore.getState().setRoot(path);
      setPage(path);
    }
  };
  return (
    <Popover
      placement="bottom-start"
      aria-label="Projects"
      trigger={
        <button type="button" className="project-switcher" aria-label={`Project: ${name}`}>
          <span className="project-sign is-small" style={{ background: sign.color }} aria-hidden="true">
            {sign.short}
          </span>
          <span>{name}</span>
          <ChevronDown size={12} aria-hidden="true" />
        </button>
      }
    >
      {(close) => (
        <Menu aria-label="Projects">
          {projects.slice(0, 10).map((p) => (
            <MenuAction
              key={p.path}
              label={p.name}
              description={p.git_branch ?? undefined}
              checked={p.path === root}
              onSelect={() => {
                close();
                pick(p.path);
              }}
            />
          ))}
          <MenuSeparator />
          <MenuAction
            icon={LayoutGrid}
            label="All projects"
            onSelect={() => {
              close();
              setPage(null);
              useAetherStore.getState().setView("projects");
            }}
          />
        </Menu>
      )}
    </Popover>
  );
}
