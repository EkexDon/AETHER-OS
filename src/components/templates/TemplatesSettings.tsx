import { useEffect, useState } from "react";
import { Button, Input, Select, useToast } from "../../ui";
import { getTemplateSettings, setTemplateSettings } from "../../lib/ipc";
import { SettingsGroup, SettingsPage, SettingsRow } from "../../settings/layout";
import type { TemplateSettings } from "../../types";
import { useTemplates } from "./useTemplates";

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
const VARIABLES = "{{title}} {{date}} {{time}} {{date:dddd, DD MMMM YYYY}} {{date:WW}} {{yesterday}} {{tomorrow}} {{cursor}}";

export function TemplatesSettings() {
  const toast = useToast();
  const [settings, setSettings] = useState<TemplateSettings | null>(null);
  const [folder, setFolder] = useState("");
  const [failure, setFailure] = useState<string | null>(null);
  const { templates, error, reload, install, installing } = useTemplates(true);

  useEffect(() => {
    getTemplateSettings()
      .then((s) => {
        setSettings(s);
        setFolder(s.folder);
      })
      .catch((e) => setFailure(message(e)));
  }, []);

  const store = async (next: TemplateSettings) => {
    try {
      const stored = await setTemplateSettings(next);
      setSettings(stored);
      setFolder(stored.folder);
      setFailure(null);
      await reload();
      toast.success("Template settings saved");
    } catch (e) {
      setFailure(message(e));
    }
  };

  const daily = settings?.daily_template ?? "";
  const options = [{ value: "", label: "None (just a date heading)" }, ...(templates ?? []).map((t) => ({ value: t.path, label: t.name }))];
  if (daily && !options.some((o) => o.value === daily)) options.push({ value: daily, label: `${daily} (not in the folder)` });

  return (
    <SettingsPage title="Templates" description="Markdown files in your notes folder that new notes start from.">
      {(failure ?? error) && <p className="ui-field-error" role="alert">{failure ?? error}</p>}
      <SettingsGroup title="Folder">
        <SettingsRow label="Templates folder" hint="Relative to the notes folder."
          control={
            <form className="templates-folder" onSubmit={(e) => {
              e.preventDefault();
              if (settings) void store({ ...settings, folder });
            }}>
              <Input value={folder} onChange={(e) => setFolder(e.target.value)} aria-label="Templates folder" />
              <Button type="submit" disabled={!settings || !folder.trim() || folder === settings.folder}>Save</Button>
            </form>
          } />
        <SettingsRow label="Starter templates" hint={templates ? `${templates.length} templates in the folder. Existing files are never overwritten.` : "Loading…"}
          control={<Button loading={installing} onClick={() => void install()}>Create starter templates</Button>} />
      </SettingsGroup>
      <SettingsGroup title="Daily note">
        <SettingsRow label="Template for new daily notes" hint="Existing daily notes are never changed."
          control={
            <Select aria-label="Daily note template" value={daily} options={options} disabled={!settings}
              onChange={(e) => settings && void store({ ...settings, daily_template: e.target.value || null })} />
          } />
      </SettingsGroup>
      <SettingsGroup title="Variables" description="Filled in when a template is used.">
        <code className="templates-variables">{VARIABLES}</code>
      </SettingsGroup>
    </SettingsPage>
  );
}
