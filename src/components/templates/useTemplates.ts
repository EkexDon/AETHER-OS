import { useCallback, useEffect, useState } from "react";
import { installStarterTemplates, listTemplates } from "../../lib/ipc";
import type { TemplateInfo } from "../../types";
import { useAetherStore } from "../../lib/store";
import { getVaultNotes } from "../../lib/ipc";

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** The template list while `enabled`, and the starter button's action. */
export function useTemplates(enabled: boolean) {
  const [templates, setTemplates] = useState<TemplateInfo[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [installing, setInstalling] = useState(false);

  const reload = useCallback(async () => {
    try {
      setTemplates(await listTemplates());
      setError(null);
    } catch (e) {
      setTemplates([]);
      setError(message(e));
    }
  }, []);

  useEffect(() => {
    if (enabled) {
      setTemplates(null);
      void reload();
    }
  }, [enabled, reload]);

  const install = async () => {
    setInstalling(true);
    try {
      await installStarterTemplates();
      await reload();
      useAetherStore.getState().setVaultNotes(await getVaultNotes());
    } catch (e) {
      setError(message(e));
    } finally {
      setInstalling(false);
    }
  };

  return { templates, error, reload, install, installing };
}
