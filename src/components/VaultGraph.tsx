import { useRef, useEffect, useState, useMemo, useCallback } from "react";
import ForceGraph2D from "react-force-graph-2d";
import { useAetherStore } from "../lib/store";
import { getVaultGraph } from "../lib/ipc";
import { Maximize2, Minus, Plus, Waypoints, X } from "lucide-react";
import { useTokens, withAlpha } from "../lib/tokens";
import { Button, EmptyState, IconButton, SearchField, ViewHeader, cx } from "../ui";

/** Canvas colours come from the design tokens so the graph follows the theme. */
const GRAPH_TOKENS = [
  "--color-bg",
  "--color-fg-secondary",
  "--color-fg-tertiary",
  "--color-border-strong",
  "--color-accent",
  "--color-cat-1",
  "--color-cat-2",
  "--color-cat-3",
  "--color-cat-4",
  "--color-cat-5",
  "--color-cat-6",
  "--color-cat-7",
  "--color-cat-8",
] as const;

function endpointId(v: string | { id: string }): string {
  return typeof v === "object" && v !== null ? v.id : v;
}

/** Zoom level from which node labels are drawn (and the lowest zoom the auto-fit uses). */
const LABEL_MIN_SCALE = 0.7;
/** Up to so many linked notes, all names are drawn at every zoom. */
const NAMED_NOTES = 60;
/** Notes with at least so many links keep their name in large graphs. */
const HUB_LINKS = 8;

/** Every note's directly linked notes. */
export function neighbourMap(edges: { source: string; target: string }[]): Map<string, Set<string>> {
  const map = new Map<string, Set<string>>();
  const add = (a: string, b: string) => {
    if (a === b) return;
    if (!map.has(a)) map.set(a, new Set());
    map.get(a)!.add(b);
  };
  for (const e of edges) {
    add(e.source, e.target);
    add(e.target, e.source);
  }
  return map;
}

export function VaultGraph() {
  const { graph, setGraph, selectNote, setView, vaultPath } = useAetherStore();

  const fgRef = useRef<any>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const [activeTag, setActiveTag] = useState<string | null>(null);
  const [dimensions, setDimensions] = useState({ width: 800, height: 600 });
  const [query, setQuery] = useState("");
  /** The note whose links are being looked at. */
  const [focused, setFocused] = useState<string | null>(null);
  const [hovered, setHovered] = useState<string | null>(null);
  const [hideUnlinked, setHideUnlinked] = useState(false);
  /** The current graph (vault data + tag filter) was already fitted into view once. */
  const fittedRef = useRef(false);
  const isMounted = useRef(true);
  const tokens = useTokens(GRAPH_TOKENS);
  const palette = useMemo(
    () => [
      tokens["--color-cat-1"],
      tokens["--color-cat-2"],
      tokens["--color-cat-3"],
      tokens["--color-cat-4"],
      tokens["--color-cat-5"],
      tokens["--color-cat-6"],
      tokens["--color-cat-7"],
      tokens["--color-cat-8"],
    ],
    [tokens]
  );

  // Re-fetch graph data on mount
  useEffect(() => {
    isMounted.current = true;
    void getVaultGraph()
      .then((data) => {
        if (isMounted.current) setGraph(data);
      })
      .catch(() => {});
    return () => {
      isMounted.current = false;
    };
  }, [setGraph]);

  // ResizeObserver for responsive canvas
  useEffect(() => {
    if (!containerRef.current) return;
    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const newW = Math.floor(entry.contentRect.width);
        const newH = Math.floor(entry.contentRect.height);
        setDimensions((prev) =>
          prev.width === newW && prev.height === newH ? prev : { width: newW, height: newH }
        );
      }
    });
    observer.observe(containerRef.current);
    return () => observer.disconnect();
    // Re-attach when the canvas mounts after the graph data arrives.
  }, [graph.nodes.length === 0]);

  // Collect all tags from graph nodes
  const allTags = useMemo(() => {
    const tags = new Set<string>();
    graph.nodes.forEach((n) => (n.tags || []).forEach((t) => tags.add(t)));
    return Array.from(tags).sort();
  }, [graph.nodes]);

  // Convert GraphData (nodes/edges) to force-graph format (nodes/links)
  const fgData = useMemo(() => {
    return {
      nodes: graph.nodes.map((n) => ({ id: n.id, label: n.label, tags: n.tags || [] })),
      links: graph.edges.map((e) => ({ source: e.source, target: e.target })),
    };
  }, [graph]);

  const neighbours = useMemo(() => neighbourMap(graph.edges), [graph.edges]);
  const unlinked = useMemo(() => graph.nodes.filter((n) => !neighbours.has(n.id)).length, [graph.nodes, neighbours]);
  const labels = useMemo(() => new Map(graph.nodes.map((n) => [n.id, n.label])), [graph.nodes]);

  // Filtered data: tag filter and "hide unlinked"
  const filteredData = useMemo(() => {
    if (!activeTag && !hideUnlinked) return fgData;
    const nodes = fgData.nodes.filter(
      (n: any) => (!activeTag || (n.tags || []).includes(activeTag)) && (!hideUnlinked || neighbours.has(n.id))
    );
    const nodeIds = new Set(nodes.map((n: any) => n.id));
    const links = fgData.links.filter(
      (l: any) => nodeIds.has(endpointId(l.source)) && nodeIds.has(endpointId(l.target))
    );
    return { nodes, links };
  }, [fgData, activeTag, hideUnlinked, neighbours]);

  /** The note under the pointer, else the focused one: it and its links stand out. */
  const lit = hovered ?? focused;

  const focusNote = useCallback((id: string) => {
    setFocused(id);
    const fg = fgRef.current;
    const node: any = fgData.nodes.find((n) => n.id === id);
    if (node?.x !== undefined && fg?.centerAt) {
      fg.centerAt(node.x, node.y, 400);
      fg.zoom(Math.max(fg.zoom(), 1.6), 400);
    }
  }, [fgData]);

  const open = useCallback(
    (id: string) => {
      selectNote(id);
      setView("editor");
    },
    [selectNote, setView]
  );

  const findNote = () => {
    const q = query.trim().toLowerCase();
    if (!q) return;
    const found =
      filteredData.nodes.find((n: any) => n.label.toLowerCase() === q) ??
      filteredData.nodes.find((n: any) => n.label.toLowerCase().includes(q));
    if (!found) return;
    // Enter again on the found note opens it.
    if (found.id === focused) open(found.id);
    else focusNote(found.id);
  };
  const noMatch =
    !!query.trim() && !filteredData.nodes.some((n: any) => n.label.toLowerCase().includes(query.trim().toLowerCase()));

  const zoomBy = (factor: number) => fgRef.current?.zoom?.(fgRef.current.zoom() * factor, 200);

  // A new data set or tag filter is fitted into view once its layout settles.
  useEffect(() => {
    fittedRef.current = false;
  }, [filteredData]);

  // Configure D3 force parameters
  useEffect(() => {
    if (!fgRef.current) return;
    const fg = fgRef.current;
    if (typeof fg.d3Force !== "function") return;

    const charge = fg.d3Force("charge");
    if (charge) charge.strength(-200);
    const link = fg.d3Force("link");
    if (link) link.distance(100);
    const center = fg.d3Force("center");
    if (center) center.strength(0.05);
  }, [fgData]);

  // Custom canvas node rendering
  const nodeCanvasObject = useCallback(
    (node: any, ctx: CanvasRenderingContext2D, globalScale: number) => {
      const r = 5;

      // Color based on first tag hash
      let color = tokens["--color-fg-tertiary"];
      if (node.tags && node.tags.length > 0) {
        let hash = 0;
        for (let i = 0; i < node.tags[0].length; i++)
          hash = node.tags[0].charCodeAt(i) + ((hash << 5) - hash);
        color = palette[Math.abs(hash) % palette.length];
      }

      const near = lit !== null && (node.id === lit || !!neighbours.get(lit)?.has(node.id));
      const isMuted = lit !== null && !near;
      ctx.globalAlpha = isMuted ? 0.15 : 1.0;

      // Node circle with white rim
      ctx.beginPath();
      ctx.arc(node.x, node.y, node.id === lit ? r + 2 : r, 0, 2 * Math.PI);
      ctx.fillStyle = color;
      ctx.fill();
      ctx.strokeStyle = tokens["--color-bg"];
      ctx.lineWidth = 1.5 / Math.max(globalScale, 0.5);
      ctx.stroke();

      // Label
      // Small graphs always have names; large ones name the notes with many links.
      const links = neighbours.get(node.id)?.size ?? 0;
      const named = globalScale >= LABEL_MIN_SCALE || near || neighbours.size <= NAMED_NOTES || links >= HUB_LINKS;
      if (named && !isMuted) {
        const label = node.label as string;
        const fontSize = 11 / globalScale;
        ctx.font = `500 ${fontSize}px "IBM Plex Sans Variable", -apple-system, sans-serif`;
        ctx.textAlign = "center";
        ctx.textBaseline = "top";
        ctx.globalAlpha = 0.85;
        ctx.fillStyle = tokens["--color-fg-secondary"];
        ctx.fillText(label, node.x, node.y + r + 3);
      }
      ctx.globalAlpha = 1.0;
    },
    [lit, neighbours, tokens, palette]
  );

  // Links of the lit note stand out
  const linkColor = useCallback(
    (link: any) => {
      const base = tokens["--color-border-strong"];
      if (!lit) return base;
      return endpointId(link.source) === lit || endpointId(link.target) === lit
        ? tokens["--color-accent"]
        : withAlpha(tokens["--color-fg-tertiary"], 0.08);
    },
    [lit, tokens]
  );

  if (graph.nodes.length === 0) {
    return (
      <div className="view graph-shell">
        <ViewHeader title="Graph" subtitle="How your notes link to each other" />
        <div className="view-body vault-graph-empty">
          <EmptyState
            icon={Waypoints}
            title={vaultPath ? "No notes yet" : "No notes folder yet"}
            description={
              vaultPath
                ? "Write [[Another note]] inside a note to link two notes. The links show up here."
                : "Choose a notes folder in Settings to see how your notes link to each other."
            }
          />
        </div>
      </div>
    );
  }

  return (
    <div className="view graph-shell">
      <ViewHeader
        compact
        bordered
        title="Graph"
        subtitle={
          <span className="graph-stats">
            {filteredData.nodes.length} notes, {filteredData.links.length} links
            {activeTag ? ` with #${activeTag}` : ""}
          </span>
        }
        actions={
          <div className="graph-actions">
            <SearchField
              size="sm"
              className="graph-find"
              value={query}
              onChange={setQuery}
              onSubmit={findNote}
              placeholder={noMatch ? "No such note" : "Find a note"}
              aria-label="Find a note"
              aria-invalid={noMatch}
            />
            {unlinked > 0 && (
              <Button
                size="sm"
                variant={hideUnlinked ? "secondary" : "ghost"}
                aria-pressed={hideUnlinked}
                onClick={() => setHideUnlinked((v) => !v)}
              >
                Hide unlinked ({unlinked})
              </Button>
            )}
            <IconButton size="sm" label="Zoom out" icon={<Minus size={14} />} onClick={() => zoomBy(1 / 1.4)} />
            <IconButton size="sm" label="Zoom in" icon={<Plus size={14} />} onClick={() => zoomBy(1.4)} />
            <IconButton
              size="sm"
              label="Fit all"
              icon={<Maximize2 size={14} />}
              onClick={() => fgRef.current?.zoomToFit?.(400, 56)}
            />
          </div>
        }
        tabs={
          allTags.length > 0 ? (
            <div
              className="graph-tag-pills"
              role="toolbar"
              aria-label="Filter by tag"
              onWheel={(e) => {
                // The strip has no visible scrollbar: let a plain mouse wheel scroll it sideways.
                if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) e.currentTarget.scrollLeft += e.deltaY;
              }}
            >
              <button
                type="button"
                className={cx("graph-tag-pill", !activeTag && "active")}
                aria-pressed={!activeTag}
                onClick={() => setActiveTag(null)}
              >
                All
              </button>
              {allTags.map((tag) => (
                <button
                  key={tag}
                  type="button"
                  className={cx("graph-tag-pill", activeTag === tag && "active")}
                  aria-pressed={activeTag === tag}
                  onClick={() => setActiveTag(tag)}
                >
                  #{tag}
                </button>
              ))}
            </div>
          ) : undefined
        }
      />
      <div
        className="graph-canvas"
        ref={containerRef}
        onKeyDown={(e) => {
          if (e.key === "Escape") setFocused(null);
        }}
      >
        {focused && labels.has(focused) ? (
          <aside className="graph-card" aria-label="Linked notes">
            <header className="graph-card-head">
              <strong title={labels.get(focused)}>{labels.get(focused)}</strong>
              <IconButton size="sm" label="Close" icon={<X size={14} />} onClick={() => setFocused(null)} />
            </header>
            {neighbours.has(focused) ? (
              <ul className="graph-card-links">
                {[...neighbours.get(focused)!].map((id) => (
                  <li key={id}>
                    <button type="button" onClick={() => focusNote(id)}>
                      {labels.get(id) ?? id}
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="graph-card-none">No links yet.</p>
            )}
            <Button size="sm" variant="primary" onClick={() => open(focused)}>
              Open note
            </Button>
          </aside>
        ) : (
          <p className="graph-hint">Click a note to open it, right-click to see its links.</p>
        )}
        <ForceGraph2D
          ref={fgRef}
          graphData={filteredData as any}
          nodeCanvasObject={nodeCanvasObject}
          nodeLabel="label"
          linkColor={linkColor as any}
          linkWidth={1}
          linkDirectionalParticleWidth={3}
          linkDirectionalParticleSpeed={0.02}
          linkDirectionalParticleColor={() => tokens["--color-accent"]}
          backgroundColor={tokens["--color-bg"]}
          onNodeClick={(node: any) => open(node.id)}
          onNodeRightClick={(node: any) => focusNote(node.id)}
          onNodeHover={(node: any) => setHovered(node?.id ?? null)}
          onBackgroundClick={() => setFocused(null)}
          enableNodeDrag
          enablePanInteraction
          enableZoomInteraction
          width={dimensions.width}
          height={dimensions.height}
          cooldownTicks={160}
          onEngineStop={() => {
            if (fittedRef.current || !fgRef.current?.zoomToFit) return;
            fittedRef.current = true;
            const fg = fgRef.current;
            fg.zoomToFit(400, 56);
            // Never zoom out so far that the labels disappear: big vaults stay pannable instead.
            window.setTimeout(() => {
              if (typeof fg.zoom === "function" && fg.zoom() < LABEL_MIN_SCALE) fg.zoom(LABEL_MIN_SCALE, 300);
            }, 420);
          }}
        />
      </div>
    </div>
  );
}
