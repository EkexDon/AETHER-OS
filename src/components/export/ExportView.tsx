import { useEffect, useState, type ReactNode } from "react";
import {
  ExternalLink,
  FileCode2,
  FolderOpen,
  Globe,
  History,
  PackageOpen,
  Printer,
  Share,
  Trash2,
  type LucideIcon,
} from "lucide-react";
import { Badge, Button, Card, EmptyState, IconButton, Kbd, ListRow, Select, Spinner, ViewHeader, useToast } from "../../ui";
import { useAetherStore } from "../../lib/store";
import { useExportStore } from "../../lib/exportStore";
import { exportOpenPath, exportPrintDocument } from "../../lib/ipc";
import { formatBytes, formatRelative, kindLabel, plural } from "../../lib/export/format";
import { loadFlowOptions } from "../../lib/export/options";
import { printDocument } from "../../lib/export/print";
import { joinPath } from "../../lib/export/scope";
import type { ExportFlow, ExportKind, RecentExport } from "../../types";
import { ExportWizard } from "./ExportWizard";

const KIND_ICONS: Record<ExportKind, LucideIcon> = {
  html: FileCode2,
  site: Globe,
  bundle: PackageOpen,
};

interface FlowCardProps {
  icon: LucideIcon;
  title: string;
  description: string;
  features: string[];
  /** Shortcut of the flow's command, shown in the card corner. */
  shortcut: string;
  featured?: boolean;
  children: ReactNode;
}

function FlowCard({ icon: Icon, title, description, features, shortcut, featured, children }: FlowCardProps) {
  return (
    <Card padding="none" raised={featured} className={featured ? "export-flow is-featured" : "export-flow"}>
      <div className="export-flow-main">
        <div className="export-flow-top">
          <span className="export-flow-icon" aria-hidden="true">
            <Icon size={18} strokeWidth={1.75} />
          </span>
          <Kbd shortcut={shortcut} />
        </div>
        <h2 className="export-flow-title">{title}</h2>
        <p className="export-flow-description">{description}</p>
        <ul className="export-flow-features" aria-label={`${title} features`}>
          {features.map((f) => (
            <li key={f}>{f}</li>
          ))}
        </ul>
        <div className="export-flow-actions">{children}</div>
      </div>
    </Card>
  );
}

function recentOpenTarget(r: RecentExport): string | null {
  if (r.kind === "site") return joinPath(r.path, "index.html");
  if (r.kind === "html") return r.path;
  return null;
}

/** Export & publishing workspace. */
export function ExportView() {
  const toast = useToast();
  const selectedNotePath = useAetherStore((s) => s.selectedNotePath);
  const { wizard, openWizard, closeWizard, recents, recentsStatus, recentsError, loadRecents, clearRecents } =
    useExportStore();

  useEffect(() => {
    void loadRecents();
  }, [loadRecents]);

  const notes = useAetherStore((s) => s.vaultNotes);
  const [picked, setPicked] = useState<string | null>(null);
  const [printing, setPrinting] = useState(false);
  // The note to hand in: the one picked here, else the one open in the editor.
  const pdfNote = notes.find((n) => n.path === (picked ?? selectedNotePath))?.path ?? "";

  const open = (flow: ExportFlow) => {
    openWizard(flow, flow === "html" && selectedNotePath ? { kind: "note", value: selectedNotePath } : null);
  };

  const printNote = async () => {
    if (!pdfNote) return;
    setPrinting(true);
    try {
      const doc = await exportPrintDocument(pdfNote, loadFlowOptions("html"));
      await printDocument(doc);
    } catch (e) {
      toast.error("Could not make the PDF", { description: e instanceof Error ? e.message : String(e) });
    } finally {
      setPrinting(false);
    }
  };

  const openPath = async (path: string, reveal: boolean) => {
    try {
      await exportOpenPath(path, reveal);
    } catch (e) {
      toast.error(reveal ? "Could not reveal the export" : "Could not open the export", {
        description: e instanceof Error ? e.message : String(e),
      });
    }
  };

  const clear = async () => {
    try {
      await clearRecents();
      toast.success("Recent exports cleared", { description: "The exported files were not touched." });
    } catch (e) {
      toast.error("Could not clear recent exports", { description: e instanceof Error ? e.message : String(e) });
    }
  };

  return (
    <div className="view is-column export-view">
      <ViewHeader
        title="Export"
        subtitle="Made on this computer. Nothing is uploaded."
      />
      <div className="view-body export-body">
        <section className="export-flows" aria-label="Export formats">
          <FlowCard
            featured
            icon={Printer}
            title="Note as PDF"
            description="For handing in or printing. Your computer’s print window opens — choose “Save as PDF” there and pick the folder."
            features={["A4 pages", "Images included", "Code highlighted"]}
            shortcut="mod+alt+p"
          >
            <Select
              className="export-pdf-note"
              aria-label="Note to save as PDF"
              value={pdfNote}
              onChange={(e) => setPicked(e.target.value)}
              options={[
                { value: "", label: notes.length ? "Choose a note…" : "No notes yet", disabled: true },
                ...notes.map((n) => ({ value: n.path, label: n.name })),
              ]}
            />
            <Button
              variant="primary"
              iconLeft={<Printer size={14} />}
              loading={printing}
              disabled={!pdfNote}
              onClick={() => void printNote()}
            >
              Save as PDF…
            </Button>
          </FlowCard>
          <FlowCard
            icon={FileCode2}
            title="Note as web page"
            description="One HTML file with images and styles inside. Opens in any browser, easy to send."
            features={["Single file", "Light & dark"]}
            shortcut="mod+shift+e"
          >
            <Button variant="secondary" iconLeft={<FileCode2 size={14} />} onClick={() => open("html")}>
              Export HTML…
            </Button>
          </FlowCard>
          <FlowCard
            icon={Globe}
            title="Website"
            description="Your notes as a website with links, tags and search. Put it on GitHub Pages or any web host."
            features={["One page per note", "Backlinks", "Search"]}
            shortcut="mod+alt+w"
          >
            <Button variant="secondary" iconLeft={<Globe size={14} />} onClick={() => open("site")}>
              Publish site…
            </Button>
          </FlowCard>
          <FlowCard
            icon={PackageOpen}
            title="Zip of Markdown files"
            description="Notes and their attachments in one zip. Links keep working in other editors."
            features={["Folders kept", "Attachments"]}
            shortcut="mod+alt+z"
          >
            <Button variant="secondary" iconLeft={<PackageOpen size={14} />} onClick={() => open("bundle")}>
              Create zip…
            </Button>
          </FlowCard>
        </section>

        <section className="export-recents" aria-labelledby="export-recents-title">
          <div className="export-section-head">
            <h2 id="export-recents-title" className="ui-section-label">
              <History size={14} /> Recent exports
            </h2>
            {recents.length > 0 && (
              <Button variant="ghost" size="sm" iconLeft={<Trash2 size={14} />} onClick={() => void clear()}>
                Clear list
              </Button>
            )}
          </div>
          {recentsStatus === "loading" && recents.length === 0 ? (
            <div className="export-recents-loading">
              <Spinner size={14} label="Loading recent exports" />
            </div>
          ) : recentsStatus === "error" && recents.length === 0 ? (
            <div className="ui-notice ui-notice-danger" role="alert">
              {recentsError ?? "Could not load recent exports."}
            </div>
          ) : recents.length === 0 ? (
            <EmptyState
              size="sm"
              icon={Share}
              title="No exports yet"
              description="Files you export are listed here, so you can find them again."
            />
          ) : (
            <div className="export-recents-list" role="list">
              {recents.map((r) => {
                const Icon = KIND_ICONS[r.kind];
                const target = recentOpenTarget(r);
                return (
                  <ListRow
                    key={r.id}
                    role="listitem"
                    icon={<Icon size={14} />}
                    title={r.title}
                    description={`${kindLabel(r.kind)} · ${r.scope_label} · ${formatRelative(r.created_at)}`}
                    meta={
                      r.exists ? (
                        <span className="export-recent-meta tabular">
                          {plural(r.items, r.kind === "bundle" ? "note" : "page")} · {formatBytes(r.bytes)}
                        </span>
                      ) : (
                        <Badge variant="warning">Moved or deleted</Badge>
                      )
                    }
                    actions={
                      r.exists ? (
                        <>
                          {target && (
                            <IconButton
                              size="sm"
                              label={r.kind === "site" ? "Open site in browser" : "Open in browser"}
                              icon={<ExternalLink size={14} />}
                              onClick={() => void openPath(target, false)}
                            />
                          )}
                          <IconButton
                            size="sm"
                            label="Show in folder"
                            icon={<FolderOpen size={14} />}
                            onClick={() => void openPath(r.path, true)}
                          />
                        </>
                      ) : undefined
                    }
                  />
                );
              })}
            </div>
          )}
        </section>
      </div>
      {wizard && (
        <ExportWizard key={wizard.key} flow={wizard.flow} initialScope={wizard.scope} onClose={closeWizard} />
      )}
    </div>
  );
}
