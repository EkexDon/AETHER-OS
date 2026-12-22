import { Settings } from "lucide-react";
import { useAetherStore } from "../lib/store";
import { AREAS, areaOf } from "../views/areas";
import { Tooltip, cx } from "../ui";
import { openArea } from "./navigate";
import { useShellStore } from "./shellStore";

/**
 * The dock: the few places of the app, each with its own color and always
 * with its name. Everything else is a tab inside one of them.
 */
export function Dock() {
  const view = useAetherStore((s) => s.view);
  const openSettings = useShellStore((s) => s.openSettings);
  const settingsOpen = useShellStore((s) => s.settingsOpen);
  const current = areaOf(view)?.id;

  return (
    <nav className="dock" aria-label="Areas">
      <div className="dock-items">
        {AREAS.map(({ id, label, icon: Icon, description, shortcut }) => (
          <Tooltip key={id} content={description} shortcut={shortcut} placement="right" delay={500}>
            <button
              type="button"
              className={cx("dock-item", current === id && "is-active")}
              data-area={id}
              aria-current={current === id ? "page" : undefined}
              onClick={() => openArea(id)}
            >
              <span className="dock-tile" aria-hidden="true">
                <Icon size={20} strokeWidth={2} />
              </span>
              <span className="dock-label">{label}</span>
            </button>
          </Tooltip>
        ))}
      </div>
      <Tooltip content="Settings" shortcut="mod+," placement="right" delay={500} describeChild={false}>
        <button
          type="button"
          className={cx("dock-settings", settingsOpen && "is-active")}
          aria-label="Settings"
          onClick={() => openSettings()}
        >
          <Settings size={18} strokeWidth={1.8} />
        </button>
      </Tooltip>
    </nav>
  );
}
