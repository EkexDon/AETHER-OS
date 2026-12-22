import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { Kbd, Portal } from "../../ui";

export interface MenuItem {
  label: string;
  icon: ReactNode;
  shortcut?: string;
  /** Draw a separator above. */
  separated?: boolean;
  onSelect: () => void;
}

export interface MenuState {
  x: number;
  y: number;
  label: string;
  items: MenuItem[];
  /** Element that gets focus back when the menu closes. */
  opener: HTMLElement | null;
}

/** Menu at a screen position: arrows move, Escape or an outside click close. */
export function ContextMenu({ menu, onClose }: { menu: MenuState; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState({ left: menu.x, top: menu.y });

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    setPosition({
      left: Math.max(4, Math.min(menu.x, window.innerWidth - el.offsetWidth - 4)),
      top: Math.max(4, Math.min(menu.y, window.innerHeight - el.offsetHeight - 4)),
    });
    el.querySelector<HTMLElement>("[role=menuitem]")?.focus();
  }, [menu]);

  useEffect(() => {
    const outside = (e: Event) => {
      if (!ref.current?.contains(e.target as Node)) onClose();
    };
    window.addEventListener("pointerdown", outside, true);
    window.addEventListener("resize", onClose);
    window.addEventListener("blur", onClose);
    return () => {
      window.removeEventListener("pointerdown", outside, true);
      window.removeEventListener("resize", onClose);
      window.removeEventListener("blur", onClose);
    };
  }, [onClose]);

  const close = () => {
    onClose();
    menu.opener?.focus();
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const items = Array.from(ref.current?.querySelectorAll<HTMLElement>("[role=menuitem]") ?? []);
    const at = items.indexOf(document.activeElement as HTMLElement);
    const step: Record<string, number> = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: items.length - 1 };
    if (e.key in step) {
      e.preventDefault();
      items[(step[e.key] + items.length) % items.length]?.focus();
    } else if (e.key === "Escape" || e.key === "Tab") {
      e.preventDefault();
      close();
    }
    e.stopPropagation();
  };

  return (
    <Portal>
      <div
        ref={ref}
        className="files-menu"
        role="menu"
        aria-label={menu.label}
        style={position}
        onKeyDown={onKeyDown}
        onClick={(e) => e.stopPropagation()}
        onContextMenu={(e) => e.preventDefault()}
      >
        {menu.items.map((item) => (
          <div key={item.label} role="none">
            {item.separated && <div className="ui-menu-separator" role="separator" />}
            <button
              type="button"
              role="menuitem"
              tabIndex={-1}
              className="ui-menu-item"
              onClick={() => {
                // Focus goes back first, so a dialog opened next returns it there.
                close();
                item.onSelect();
              }}
            >
              {item.icon}
              <span className="files-menu-label">{item.label}</span>
              {item.shortcut && <Kbd shortcut={item.shortcut} />}
            </button>
          </div>
        ))}
      </div>
    </Portal>
  );
}
