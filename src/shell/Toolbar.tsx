import { useRef } from "react";
import { ChevronDown, PanelLeft, Plus, Search } from "lucide-react";
import { useAetherStore } from "../lib/store";
import { useAppearanceStore } from "../lib/appearance";
import { runCommand, useCommands } from "../lib/commands/registry";
import { areaOf } from "../views/areas";
import { getView } from "../views/registry";
import type { ViewMode } from "../views/modes";
import { IconButton, Menu, MenuAction, MenuSeparator, Popover, cx } from "../ui";
import { ProjectSwitcher } from "../components/projects/ProjectSwitcher";
import { useIntelStore } from "../lib/intelStore";
import { AgentOrb } from "./AgentOrb";
import { ShellErrorBoundary } from "./ErrorBoundary";
import { StatusMenu } from "./StatusMenu";
import { useShellStore } from "./shellStore";
import { useViewMenu } from "./ViewMenu";
import { useStatusItems } from "./statusbar/registry";

/** What the "+" menu creates, by command id; `null` draws a line. */
const NEW_ITEMS = ["note.new", "task.new", "calendar.newEvent", null, "capture.quick", "capture.webClip", "study.add", null, "projects.new", "projects.clone"] as const;

/**
 * The strip along the top of the window: where you are and its tabs in the
 * middle, search, create, status and the agent on the right. Its empty parts
 * drag the window; macOS draws the traffic lights over its left edge, above
 * the dock.
 */
export function Toolbar() {
  const view = useAetherStore((s) => s.view);
  const chatOpen = useAetherStore((s) => s.chatOpen);
  const waiting = useIntelStore((s) => s.approvals.length > 0);
  const working = useIntelStore((s) => s.live !== null);
  const setChatOpen = useAetherStore((s) => s.setChatOpen);
  const toggleLauncher = useShellStore((s) => s.toggleLauncher);
  const sidebarHidden = useAppearanceStore((s) => s.sidebarHidden);
  const toggleSidebar = useAppearanceStore((s) => s.toggleSidebar);
  const live = useStatusItems("toolbar");
  const definition = getView(view);

  return (
    <header className="toolbar" data-tauri-drag-region>
      <div className="toolbar-left" data-tauri-drag-region>
        {definition?.vaultSidebar && (
          <IconButton
            label={sidebarHidden ? "Show sidebar" : "Hide sidebar"}
            shortcut="mod+shift+s"
            icon={<PanelLeft size={16} />}
            tooltipPlacement="bottom"
            onClick={toggleSidebar}
          />
        )}
        {areaOf(view)?.id === "code" && <ProjectSwitcher />}
        {!hasTabs(view) && (
          <span className="toolbar-title" data-tauri-drag-region>
            {definition?.label}
          </span>
        )}
      </div>

      <AreaTabs />

      <div className="toolbar-right" data-tauri-drag-region>
        {live.map(({ id, component: Item }) => (
          <ShellErrorBoundary key={id} fallback={null} label={id}>
            <Item />
          </ShellErrorBoundary>
        ))}
        <IconButton label="Search" shortcut="mod+k" icon={<Search size={16} />} tooltipPlacement="bottom" onClick={toggleLauncher} />
        <NewMenu />
        <StatusMenu />
        <IconButton
          label={chatOpen ? "Hide agent" : "Ask the agent"}
          shortcut="mod+j"
          active={chatOpen}
          className={cx("toolbar-agent", waiting && "is-waiting")}
          icon={<AgentOrb size={18} active={working} />}
          tooltipPlacement="bottom"
          onClick={() => setChatOpen(!chatOpen)}
        />
      </div>
    </header>
  );
}

/** Whether the view shares its area with others, so its tab says where you are. */
function hasTabs(view: ViewMode): boolean {
  const area = areaOf(view);
  return !!area && area.tabs.length + (area.more?.length ?? 0) > 1;
}

/** The views of the current area; rarely used ones sit behind "More". */
function AreaTabs() {
  const view = useAetherStore((s) => s.view);
  const setView = useAetherStore((s) => s.setView);
  const { menu, openMenu } = useViewMenu();
  const area = areaOf(view);
  const more = area?.more ?? [];
  if (!area || !hasTabs(view)) return <div className="toolbar-tabs is-empty" data-tauri-drag-region />;

  const label = (mode: ViewMode) => getView(mode)?.label ?? mode;
  const inMore = more.includes(view);
  return (
    <nav className="toolbar-tabs" aria-label={`${area.label} views`}>
      {area.tabs.map((mode) => (
        <button
          key={mode}
          type="button"
          className={cx("toolbar-tab", view === mode && "is-active")}
          aria-current={view === mode ? "page" : undefined}
          onClick={() => setView(mode)}
          onContextMenu={(e) => openMenu(e, mode)}
        >
          {label(mode)}
        </button>
      ))}
      {more.length > 0 && (
        <Popover
          placement="bottom-end"
          aria-label={`More ${area.label.toLowerCase()} views`}
          trigger={
            <button type="button" className={cx("toolbar-tab", inMore && "is-active")} aria-current={inMore ? "page" : undefined}>
              {inMore ? label(view) : "More"}
              <ChevronDown size={12} aria-hidden="true" />
            </button>
          }
        >
          {(close) => (
            <Menu aria-label={`More ${area.label.toLowerCase()} views`}>
              {more.map((mode) => {
                const def = getView(mode);
                return (
                  def && (
                    <MenuAction
                      key={mode}
                      icon={def.icon}
                      label={def.label}
                      description={def.description}
                      checked={view === mode}
                      onSelect={() => {
                        close();
                        setView(mode);
                      }}
                    />
                  )
                );
              })}
            </Menu>
          )}
        </Popover>
      )}
      {menu}
    </nav>
  );
}

/** "+": everything that can be created, in one place. */
function NewMenu() {
  const commands = useCommands();
  const pending = useRef<string | null>(null);
  return (
    <Popover
      placement="bottom-end"
      aria-label="New"
      onOpenChange={(open) => {
        const id = pending.current;
        pending.current = null;
        // After the menu is gone, so the dialog it opens keeps the focus.
        if (!open && id) window.setTimeout(() => void runCommand(id).catch(() => undefined), 0);
      }}
      trigger={<IconButton label="New" icon={<Plus size={18} />} tooltipPlacement="bottom" />}
    >
      {(close) => (
        <Menu aria-label="New">
          {NEW_ITEMS.map((id, i) => {
            if (id === null) return <MenuSeparator key={i} />;
            const command = commands.find((c) => c.id === id);
            return (
              command && (
                <MenuAction
                  key={id}
                  icon={command.icon}
                  label={command.title}
                  shortcut={command.shortcut}
                  onSelect={() => {
                    pending.current = id;
                    close();
                  }}
                />
              )
            );
          })}
        </Menu>
      )}
    </Popover>
  );
}
