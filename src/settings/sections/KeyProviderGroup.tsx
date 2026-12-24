import { useEffect, useState, type ReactNode } from "react";
import { ArrowUpRight, Check, Cloud } from "lucide-react";
import { KEY_PROVIDERS, PROVIDER_NAMES, listProviderModels, modelLabel, providerReady, type KeyProvider } from "../../lib/aiProviders";
import { isDesktopRuntime } from "../../lib/ipc";
import { openExternalUrl } from "../../lib/onboarding/external";
import { refreshHealth } from "../../lib/onboarding/vaultActions";
import { useAetherStore } from "../../lib/store";
import { Badge, Button, Input, Select, useToast } from "../../ui";
import { SettingsGroup, SettingsRow } from "../layout";

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** One provider that works with the person's own key: the key, a test and the model to use. */
export function KeyProviderGroup({ provider, note }: { provider: KeyProvider; note: ReactNode }) {
  const toast = useToast();
  const { placeholder, keysUrl, host, saveKey } = KEY_PROVIDERS[provider];
  const name = PROVIDER_NAMES[provider];
  const configured = useAetherStore((s) => providerReady(provider, s.health));
  const model = useAetherStore((s) => s.modelByProvider[provider]);
  const setModelForProvider = useAetherStore((s) => s.setModelForProvider);

  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState<"save" | "test" | "remove" | null>(null);
  const [saved, setSaved] = useState(false);
  const [message, setMessage] = useState<{ text: string; bad: boolean } | null>(null);
  const [models, setModels] = useState<string[] | null>(null);
  const [modelDraft, setModelDraft] = useState(model);
  const desktop = isDesktopRuntime();

  useEffect(() => {
    if (!desktop || !configured) return;
    let alive = true;
    listProviderModels(provider)
      .then((list) => alive && setModels(list))
      .catch(() => alive && setModels(null));
    return () => {
      alive = false;
    };
  }, [desktop, configured, provider]);

  /** Ask the provider with the stored key; its models are the proof. */
  const connect = async () => {
    const list = await listProviderModels(provider);
    setModels(list);
    // A key may not cover the model chosen before.
    if (provider === "claude" && list.length > 0 && !list.includes(model)) setModelForProvider(provider, list[0]);
    setMessage({ text: `Connected — ${list.length} models available.`, bad: false });
  };

  const run = async (what: "save" | "test" | "remove", work: () => Promise<void>) => {
    setBusy(what);
    setMessage(null);
    try {
      await work();
    } catch (e) {
      setMessage({ text: errorText(e), bad: true });
    } finally {
      setBusy(null);
    }
  };

  const save = () =>
    run("save", async () => {
      if (!draft.trim()) return;
      await saveKey(draft.trim());
      setDraft("");
      await refreshHealth();
      await connect();
      setSaved(true);
      window.setTimeout(() => setSaved(false), 2000);
      // Nothing could answer until now: the new key is what they want to use.
      const aether = useAetherStore.getState();
      if (!providerReady(aether.provider, aether.health)) aether.setProvider(provider);
    });

  const remove = () =>
    run("remove", async () => {
      await saveKey(null);
      await refreshHealth();
      setModels(null);
      const aether = useAetherStore.getState();
      if (aether.provider === provider) aether.setProvider("ollama");
      toast.success(`${name} key removed`);
    });

  const openKeys = () =>
    void openExternalUrl(keysUrl).catch((e: unknown) => toast.error("Could not open the page", { description: errorText(e) }));

  const useDraftModel = () => {
    if (modelDraft.trim()) setModelForProvider(provider, modelDraft.trim());
  };
  const options = models && [...(models.includes(model) ? [] : [model]), ...models].map((m) => ({ value: m, label: modelLabel(m) }));

  return (
    <SettingsGroup title={`Cloud — ${name}`}>
      <SettingsRow
        label="Connection"
        hint={note}
        control={
          <div className="obs-inline">
            <Badge variant={configured ? "success" : "neutral"} dot icon={<Cloud size={14} />}>
              {configured ? "Key configured" : "No key"}
            </Badge>
            {configured ? (
              <Button size="sm" variant="ghost" onClick={() => void remove()} disabled={busy !== null}>
                Remove key
              </Button>
            ) : (
              <Button size="sm" variant="ghost" iconRight={<ArrowUpRight size={14} />} onClick={openKeys}>
                Get a key
              </Button>
            )}
          </div>
        }
      />
      <SettingsRow label="API key" hint="Stays in the app's private folder on this computer." stacked htmlFor={`settings-${provider}-key`}>
        <div className="ui-field-row">
          <Input
            id={`settings-${provider}-key`}
            type="password"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder={configured ? "•••••••• (saved)" : placeholder}
            autoComplete="off"
            spellCheck={false}
            invalid={!!message?.bad}
            onKeyDown={(e) => {
              if (e.key === "Enter") void save();
            }}
          />
          <Button variant="secondary" onClick={() => void run("test", connect)} loading={busy === "test"} disabled={busy !== null || !configured} iconLeft={<Cloud size={14} />}>
            Test
          </Button>
          <Button variant="primary" onClick={() => void save()} loading={busy === "save"} disabled={busy !== null || !draft.trim()} iconLeft={saved ? <Check size={14} /> : undefined}>
            {saved ? "Saved" : "Save key"}
          </Button>
        </div>
        {message && (
          <p role={message.bad ? "alert" : "status"} className={message.bad ? "ui-field-error settings-inline-error" : "ui-field-hint settings-inline-hint"}>
            {message.text}
          </p>
        )}
      </SettingsRow>
      <SettingsRow
        label={provider === "claude" ? "Claude model" : "Default cloud model"}
        hint={configured ? `Your questions and the notes they need are sent to ${host}.` : `Save a key to choose from ${name}'s models.`}
        htmlFor={`settings-${provider}-model`}
        control={
          options ? (
            <Select
              id={`settings-${provider}-model`}
              size="sm"
              className="settings-select"
              value={model}
              onChange={(e) => setModelForProvider(provider, e.target.value)}
              options={options}
            />
          ) : (
            <div className="obs-inline">
              <Input
                id={`settings-${provider}-model`}
                size="sm"
                value={modelDraft}
                onChange={(e) => setModelDraft(e.target.value)}
                spellCheck={false}
                className="settings-select"
                onKeyDown={(e) => {
                  if (e.key === "Enter") useDraftModel();
                }}
              />
              <Button size="sm" variant="secondary" disabled={!modelDraft.trim() || modelDraft.trim() === model} onClick={useDraftModel}>
                Use
              </Button>
            </div>
          )
        }
      />
    </SettingsGroup>
  );
}
