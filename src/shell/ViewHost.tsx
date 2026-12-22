import { Suspense, useEffect, useRef, useState, type CSSProperties } from "react";
import { ArrowLeftRight, ChevronDown, X } from "lucide-react";
import { VIEWS, getView, type ViewDefinition } from "../views/registry";
import type { ViewMode } from "../views/modes";
import { AREAS, areaOf } from "../views/areas";
import { IconButton, Popover, Spinner, cx } from "../ui";
import { ShellErrorBoundary } from "./ErrorBoundary";
import { useSplitStore } from "./split";

function ViewFallback({ label }: { label: string }) {
  return (
    <div className="view-loading" role="status">
      <Spinner size={16} />
      <span>Loading {label}…</span>
    </div>
  );
}

function RenderView({ def }: { def: ViewDefinition }) {
  const C = def.component;
  return (
    <ShellErrorBoundary label={def.label} resetKey={def.mode}>
      <Suspense fallback={<ViewFallback label={def.label} />}>
        <C />
      </Suspense>
    </ShellErrorBoundary>
  );
}

/**
 * Where a view comes from when it replaces another: areas follow the dock
 * (up / down), tabs their row (left / right).
 */
export function enterFrom(from: ViewMode, to: ViewMode): "up" | "down" | "left" | "right" | "none" {
  const [a, b] = [areaOf(from), areaOf(to)];
  if (!a || !b || from === to) return "none";
  if (a !== b) return AREAS.indexOf(b) > AREAS.indexOf(a) ? "down" : "up";
  const order = [...b.tabs, ...(b.more ?? [])];
  return order.indexOf(to) > order.indexOf(from) ? "right" : "left";
}

/**
 * Renders the active view and, in a split, the one beside it. Views marked
 * `keepAlive` stay mounted (hidden) after their first visit so long-lived
 * state — PTY sessions, scrollback — survives view switches; changing sides
 * keeps every view as it is.
 */
export function ViewHost({ view }: { view: ViewMode }) {
  const wanted = useSplitStore((s) => s.beside);
  const ratio = useSplitStore((s) => s.ratio);
  const pulse = useSplitStore((s) => s.pulse);
  const beside = wanted === view ? null : wanted;
  const [visited, setVisited] = useState<Set<ViewMode>>(() => new Set([view]));

  useEffect(() => {
    setVisited((prev) => {
      const next = [view, beside].filter((v): v is ViewMode => v !== null && v !== "choose" && !prev.has(v));
      return next.length > 0 ? new Set([...prev, ...next]) : prev;
    });
  }, [view, beside]);

  const shown = useRef({ view, enter: "none" as ReturnType<typeof enterFrom> });
  if (shown.current.view !== view) shown.current = { view, enter: beside ? "none" : enterFrom(shown.current.view, view) };

  return (
    <div className={cx("view-host", beside && "is-split")} style={{ "--split": `${ratio * 100}%` } as CSSProperties}>
      {VIEWS.filter((v) => v.mode === view || v.mode === beside || (v.keepAlive && visited.has(v.mode))).map((v) => {
        const hidden = v.mode !== view && v.mode !== beside;
        return (
          <div
            key={v.mode}
            className={cx("view-frame", v.keepAlive && "view-keepalive", hidden && "is-hidden", v.mode === beside && "is-beside")}
            data-view={v.mode}
            data-enter={v.keepAlive || v.mode === beside ? "none" : shown.current.enter}
            aria-hidden={hidden || undefined}
          >
            <RenderView def={v} />
          </div>
        );
      })}
      {beside && <SplitBar beside={beside} />}
      {beside && pulse > 0 && <div key={pulse} className="split-pulse" aria-hidden="true" />}
      {beside === "choose" && (
        <div className="view-frame is-beside split-choose">
          <h2>What goes beside it?</h2>
          <ViewChoice current={view} onChoose={(mode) => useSplitStore.getState().open(mode)} />
        </div>
      )}
    </div>
  );
}

/** Every view of the dock, area by area. */
function ViewChoice({ current, onChoose }: { current: ViewMode; onChoose: (mode: ViewMode) => void }) {
  return (
    <div className="split-views">
      {AREAS.map((area) => {
        const modes = [...area.tabs, ...(area.more ?? [])].filter((mode) => mode !== current && getView(mode));
        return (
          modes.length > 0 && (
            <section key={area.id} data-area={area.id} aria-label={area.label}>
              <span className="split-area">
                <area.icon size={14} aria-hidden="true" />
              </span>
              {modes.map((mode) => (
                <button key={mode} type="button" onClick={() => onChoose(mode)}>
                  {getView(mode)?.label}
                </button>
              ))}
            </section>
          )
        );
      })}
    </div>
  );
}

/** The line between both halves, and the small title of the right one. */
function SplitBar({ beside }: { beside: ViewMode | "choose" }) {
  const { swap, close, setRatio, open } = useSplitStore.getState();
  const ratio = useSplitStore((s) => s.ratio);
  const line = useRef<HTMLDivElement>(null);
  const drag = (e: React.PointerEvent<HTMLDivElement>) => {
    const host = line.current?.parentElement?.getBoundingClientRect();
    if (!host || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
    setRatio((e.clientX - host.left) / host.width);
  };
  return (
    <>
      <div
        ref={line}
        className="split-line"
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize both halves"
        aria-valuenow={Math.round(ratio * 100)}
        tabIndex={0}
        onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)}
        onPointerMove={drag}
        onDoubleClick={() => setRatio(0.5)}
        onKeyDown={(e) => {
          if (e.key === "ArrowLeft") setRatio(ratio - 0.05);
          else if (e.key === "ArrowRight") setRatio(ratio + 0.05);
          else return;
          e.preventDefault();
        }}
      />
      <div className="split-bar">
        {beside === "choose" ? (
          <span />
        ) : (
          <Popover
            placement="bottom-start"
            aria-label="View on the right"
            trigger={
              <button type="button" className="split-title">
                {getView(beside)?.label}
                <ChevronDown size={12} aria-hidden="true" />
              </button>
            }
          >
            {(done) => (
              <ViewChoice
                current={beside}
                onChoose={(mode) => {
                  done();
                  open(mode);
                }}
              />
            )}
          </Popover>
        )}
        {beside !== "choose" && <IconButton size="sm" label="Change sides" icon={<ArrowLeftRight size={14} />} onClick={swap} />}
        <IconButton size="sm" label="Close the right half" icon={<X size={14} />} onClick={close} />
      </div>
    </>
  );
}
