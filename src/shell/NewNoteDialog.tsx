import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { FilePlus2 } from "lucide-react";
import { useAetherStore } from "../lib/store";
import { createNote, getVaultNotes, readTemplate } from "../lib/ipc";
import { Button, Input, Modal, Select } from "../ui";
import { TemplatePreview } from "../components/templates/TemplatePreview";
import { useTemplates } from "../components/templates/useTemplates";
import { renderTemplate } from "../lib/templates/render";
import { useTemplatesStore } from "../lib/templatesStore";
import { setPendingCursor } from "../lib/writing/editorBridge";

/** "New note" dialog behind the ⌘N command: creates the note and opens it. */
export function NewNoteDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const setVaultNotes = useAetherStore((s) => s.setVaultNotes);
  const selectNote = useAetherStore((s) => s.selectNote);
  const setView = useAetherStore((s) => s.setView);
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const fromTemplate = useTemplatesStore((s) => s.fromTemplate);
  const { templates, error: listError, install, installing } = useTemplates(open);
  const [template, setTemplate] = useState("");
  const [source, setSource] = useState<string | null>(null);

  // "New note from template…" starts with the first template picked.
  useEffect(() => {
    if (open && fromTemplate && !template && templates?.length) setTemplate(templates[0].path);
  }, [open, fromTemplate, templates, template]);

  useEffect(() => {
    setSource(null);
    if (!template) return;
    let stale = false;
    readTemplate(template)
      .then((text) => !stale && setSource(text))
      .catch((e) => !stale && setError(e instanceof Error ? e.message : String(e)));
    return () => {
      stale = true;
    };
  }, [template]);

  const title = name.trim().split("/").pop()?.replace(/\.md$/i, "") ?? "";
  const preview = useMemo(
    () => (source === null ? null : renderTemplate(source, { title: title || "Untitled", now: new Date() }).text),
    [source, title]
  );

  useEffect(() => {
    if (open) {
      setName("");
      setError(null);
      setSaving(false);
      setTemplate("");
    } else {
      useTemplatesStore.getState().setFromTemplate(false);
    }
  }, [open]);

  const create = async () => {
    const trimmed = name.trim();
    if (!trimmed || saving || (template && source === null)) return;
    setSaving(true);
    setError(null);
    try {
      const rendered = source === null ? null : renderTemplate(source, { title, now: new Date() });
      const content = rendered?.text ?? `# ${trimmed}\n\n`;
      const path = await createNote(trimmed, content);
      // The caret goes to the template's {{cursor}}, else to the end: start typing.
      setPendingCursor(path, rendered?.cursor ?? content.length);
      setVaultNotes(await getVaultNotes());
      selectNote(path);
      setView("editor");
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="New note"
      description="Creates a Markdown file in your notes folder and opens it."
      icon={FilePlus2}
      size="sm"
      position="top"
      initialFocusRef={inputRef as RefObject<HTMLElement>}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" onClick={() => void create()} loading={saving} disabled={!name.trim() || (!!template && source === null)}>
            Create note
          </Button>
        </>
      }
    >
      <div className="ui-field">
        <label className="ui-field-label" htmlFor="new-note-name">
          Name
        </label>
        <Input
          id="new-note-name"
          ref={inputRef}
          value={name}
          placeholder="e.g. Project kickoff"
          invalid={!!error}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              void create();
            }
          }}
        />
        {error ? (
          <span className="ui-field-error">{error}</span>
        ) : (
          <span className="ui-field-hint">Use slashes for folders, e.g. “projects/kickoff”.</span>
        )}
      </div>
      {listError ? (
        <span className="ui-field-error">{listError}</span>
      ) : templates?.length === 0 ? (
        <div className="template-empty">
          <span className="ui-field-hint">No templates yet.</span>
          <Button size="sm" loading={installing} onClick={() => void install()}>
            Create starter templates
          </Button>
        </div>
      ) : (
        <div className="ui-field">
          <label className="ui-field-label" htmlFor="new-note-template">
            Template
          </label>
          <Select
            id="new-note-template"
            value={template}
            disabled={!templates}
            onChange={(e) => {
              setError(null);
              setTemplate(e.target.value);
            }}
            options={[{ value: "", label: "None" }, ...(templates ?? []).map((t) => ({ value: t.path, label: t.name }))]}
          />
          {preview !== null && <TemplatePreview text={preview} />}
        </div>
      )}
    </Modal>
  );
}
