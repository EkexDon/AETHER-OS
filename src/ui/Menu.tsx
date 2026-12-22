import { useRef, type KeyboardEvent, type ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
import { Check } from "lucide-react";
import { Kbd } from "./Kbd";
import { cx } from "./utils";

/** A vertical list of actions inside a `<Popover>`; arrow keys move between the items. */
export function Menu({ children, "aria-label": label, className }: { children: ReactNode; "aria-label": string; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    const items = Array.from(ref.current?.querySelectorAll<HTMLElement>("[role^=menuitem]:not(:disabled)") ?? []);
    if (items.length === 0) return;
    e.preventDefault();
    const at = items.indexOf(document.activeElement as HTMLElement);
    const step = e.key === "ArrowDown" ? 1 : -1;
    items[(at + step + items.length) % items.length].focus();
  };
  return (
    <div ref={ref} role="menu" aria-label={label} className={cx("ui-menu", className)} onKeyDown={onKeyDown}>
      {children}
    </div>
  );
}

export interface MenuActionProps {
  icon?: LucideIcon;
  label: string;
  description?: string;
  shortcut?: string;
  /** Marks the current choice of a menu that switches between views. */
  checked?: boolean;
  disabled?: boolean;
  onSelect: () => void;
}

/** One action of a {@link Menu}. */
export function MenuAction({ icon: Icon, label, description, shortcut, checked, disabled, onSelect }: MenuActionProps) {
  return (
    <button
      type="button"
      role={checked === undefined ? "menuitem" : "menuitemradio"}
      aria-checked={checked}
      aria-label={label}
      className="ui-menu-item"
      disabled={disabled}
      onClick={onSelect}
    >
      {Icon && (
        <span className="ui-menu-icon" aria-hidden="true">
          <Icon size={16} strokeWidth={1.8} />
        </span>
      )}
      <span className="ui-menu-text">
        <span className="ui-menu-label">{label}</span>
        {description && <span className="ui-menu-description">{description}</span>}
      </span>
      {checked && <Check size={14} aria-hidden="true" />}
      {shortcut && <Kbd shortcut={shortcut} />}
    </button>
  );
}

/** A thin line between groups of menu items. */
export function MenuSeparator() {
  return <div className="ui-menu-separator" role="separator" />;
}
