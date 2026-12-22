/** "Insert template" and "Save note as template", opened by commands. */
import { useEffect, useState } from "react";
import { FileText, LayoutTemplate, Save } from "lucide-react";
import { Button, EmptyState, Input, ListRow, Modal, Spinner, useToast } from "../../ui";
import { getVaultNotes, readTemplate, saveTemplate } from "../../lib/ipc";
import { useAetherStore } from "../../lib/store";
import { useTemplatesStore } from "../../lib/templatesStore";
import { insertTemplate, noteAsTemplate } from "../../lib/templates/apply";
import { activeNoteEditor } from "../../lib/writing/editorBridge";
import type { TemplateInfo } from "../../types";
import { useTemplates } from "./useTemplates";

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function TemplatesDialogs() {
  const toast = useToast();
  const dialog = useTemplatesStore((s) => s.dialog);
  const setDialog = useTemplatesStore((s) => s.setDialog);
  const { templates, error, install, installing } = useTemplates(dialog === "insert");
  const [name, setName] = useState("");
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const close = () => setDialog(null);

  useEffect(() => {
    setFailure(null);
    setBusy(false);
    if (dialog === "saveAs") setName(activeNoteEditor()?.path.split("/").pop()?.replace(/\.md$/i, "") ?? "");
  }, [dialog]);

  const insert = async (template: TemplateInfo) => {
    try {
      const { droppedProperties } = insertTemplate(await readTemplate(template.path));
      close();
      if (droppedProperties) toast.info("Template inserted", { description: "This note keeps its own properties." });
    } catch (e) {
      setFailure(message(e));
    }
  };

  const save = async () => {
    const active = activeNoteEditor();
    if (!name.trim() || busy) return;
    if (!active) return setFailure("Open a note first.");
    setBusy(true);
    try {
      const saved = await saveTemplate(name.trim(), noteAsTemplate(active.markdown(), active.path));
      useAetherStore.getState().setVaultNotes(await getVaultNotes());
      toast.success("Template saved", { description: saved.path });
      close();
    } catch (e) {
      setFailure(message(e));
      setBusy(false);
    }
  };

  return (
    <>
      <Modal open={dialog === "insert"} onClose={close} title="Insert template" description="Inserts at the caret of the open note." icon={LayoutTemplate} size="sm" position="top">
        {(failure ?? error) && <p className="ui-field-error" role="alert">{failure ?? error}</p>}
        {templates === null ? (
          <Spinner label="Loading templates" />
        ) : templates.length === 0 ? (
          <EmptyState icon={LayoutTemplate} title="No templates yet" description="Start with a set of ready-made ones."
            action={<Button variant="primary" loading={installing} onClick={() => void install()}>Create starter templates</Button>} />
        ) : (
          templates.map((t) => <ListRow key={t.path} icon={<FileText size={14} />} title={t.name} onClick={() => void insert(t)} />)
        )}
      </Modal>

      <Modal open={dialog === "saveAs"} onClose={close} title="Save note as template" icon={Save} size="sm" position="top"
        footer={
          <>
            <Button variant="ghost" onClick={close}>Cancel</Button>
            <Button variant="primary" loading={busy} disabled={!name.trim()} onClick={() => void save()}>Save template</Button>
          </>
        }>
        <div className="ui-field">
          <label className="ui-field-label" htmlFor="template-name">Template name</label>
          <Input id="template-name" autoFocus value={name} invalid={!!failure} onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                void save();
              }
            }} />
          {failure ? <span className="ui-field-error" role="alert">{failure}</span> : <span className="ui-field-hint">A heading with the note’s name becomes {"{{title}}"}.</span>}
        </div>
      </Modal>
    </>
  );
}
