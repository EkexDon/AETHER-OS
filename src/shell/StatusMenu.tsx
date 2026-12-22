import { useEffect, useRef, useState } from "react";
import { Keyboard, Settings, SlidersHorizontal } from "lucide-react";
import { useThemeStore, type ThemePreference } from "../lib/theme";
import { ControlCenter } from "../components/tools/ControlCenter";
import { IconButton, Kbd, SegmentedControl } from "../ui";
import { ShellErrorBoundary } from "./ErrorBoundary";
import { useShellStore } from "./shellStore";
import { useStatusItems } from "./statusbar/registry";

/**
 * The state of everything that runs in the background, in one panel. Its
 * button shows a dot when something needs attention.
 *
 * The items stay mounted while the panel is closed: some keep their feature
 * up to date or host its dialogs.
 */
export function StatusMenu() {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const items = useStatusItems("menu");
  const preference = useThemeStore((s) => s.preference);
  const setPreference = useThemeStore((s) => s.setPreference);
  const openSettings = useShellStore((s) => s.openSettings);
  const toggleShortcuts = useShellStore((s) => s.toggleShortcuts);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      const target = e.target as Element;
      if (!root.current?.contains(target) && !target.closest?.(".ui-tooltip")) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      setOpen(false);
      button.current?.focus();
    };
    document.addEventListener("mousedown", onDown, true);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown, true);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div ref={root} className="status-menu">
      <IconButton
        ref={button}
        label="Status"
        icon={<SlidersHorizontal size={16} />}
        active={open}
        aria-expanded={open}
        tooltipPlacement="bottom"
        className="status-menu-button"
        onClick={() => setOpen(!open)}
      />
      <div className="status-panel" role="dialog" aria-label="Status" hidden={!open}>
        <ControlCenter open={open} onLeave={() => setOpen(false)} />
        <SegmentedControl<ThemePreference>
          aria-label="Appearance"
          fullWidth
          value={preference}
          onChange={setPreference}
          options={[
            { value: "light", label: "Light" },
            { value: "system", label: "Auto" },
            { value: "dark", label: "Dark" },
          ]}
        />
        {/* An item leads to its view: the panel has done its job then. */}
        <div className="status-rows" onClick={(e) => (e.target as Element).closest("button") && setOpen(false)}>
          {items.map(({ id, label, component: Item }) => (
            <div key={id} className="status-row">
              {label && <span className="status-row-label">{label}</span>}
              <span className="status-row-value">
                <ShellErrorBoundary fallback={null} label={id}>
                  <Item />
                </ShellErrorBoundary>
              </span>
            </div>
          ))}
        </div>
        <div className="status-links">
          <button
            type="button"
            onClick={() => {
              setOpen(false);
              openSettings();
            }}
          >
            <Settings size={14} /> Settings <Kbd shortcut="mod+," />
          </button>
          <button
            type="button"
            onClick={() => {
              setOpen(false);
              toggleShortcuts();
            }}
          >
            <Keyboard size={14} /> Shortcuts <Kbd shortcut="mod+/" />
          </button>
        </div>
      </div>
    </div>
  );
}
