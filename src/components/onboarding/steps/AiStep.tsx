import { useEffect, useState } from "react";
import { ArrowUpRight, Cpu, KeyRound, RefreshCw, ScanSearch, Sparkles } from "lucide-react";
import type { AiProvider, SystemProfile } from "../../../types";
import { KEY_PROVIDERS, PROVIDER_NAMES, listProviderModels, providerReady, type KeyProvider } from "../../../lib/aiProviders";
import { getSystemProfile } from "../../../lib/ipc";
import { openExternalUrl } from "../../../lib/onboarding/external";
import { useHomeStore } from "../../../lib/homeStore";
import { useAetherStore } from "../../../lib/store";
import { useOnboardingStore } from "../../../lib/onboardingStore";
import {
  EMBEDDING_MODEL,
  EMBEDDING_MODEL_SIZE_GB,
  MODEL_CHOICES,
  isModelInstalled,
  ollamaInstallCommand,
  recommendModel,
} from "../../../lib/onboarding/models";
import { refreshHealth } from "../../../lib/onboarding/vaultActions";
import { Badge, Button, Input, SegmentedControl, Select, useToast } from "../../../ui";
import { CopyCommand } from "../CopyCommand";
import { PullModelControl } from "../PullModelControl";

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

const KEY_INTRO: Record<KeyProvider, string> = {
  claude: "Claude, straight from Anthropic, with your own API key. Your question and the notes it needs are sent there. Anthropic bills it by use, apart from a claude.ai plan.",
  openrouter: "One key from openrouter.ai opens GPT, Gemini, Claude and many more. Your question and the notes it needs are sent there.",
};

/** Where the agent thinks: on this computer (Ollama), or in the cloud with a key for Claude or OpenRouter. */
export function AiStep() {
  const provider = useAetherStore((s) => s.provider);
  const [place, setPlace] = useState<AiProvider>(provider);
  return (
    <>
      <SegmentedControl<AiProvider>
        aria-label="Where the agent runs"
        fullWidth
        value={place}
        onChange={setPlace}
        options={[
          { value: "ollama", label: "On this computer" },
          { value: "claude", label: "Claude" },
          { value: "openrouter", label: "OpenRouter" },
        ]}
      />
      {place === "ollama" ? <LocalAi /> : <CloudAi key={place} place={place} />}
    </>
  );
}

function LocalAi() {
  const toast = useToast();
  const health = useAetherStore((s) => s.health);
  const provider = useAetherStore((s) => s.provider);
  const defaultModel = useAetherStore((s) => s.modelByProvider.ollama);
  const vaultPath = useAetherStore((s) => s.vaultPath);
  const indexing = useAetherStore((s) => s.indexing);
  const lastIndex = useHomeStore((s) => s.lastIndex);
  const installed = useOnboardingStore((s) => s.installedModels);
  const refreshModels = useOnboardingStore((s) => s.refreshModels);
  const [profile, setProfile] = useState<SystemProfile | null>(null);
  const [checking, setChecking] = useState(false);
  const [choice, setChoice] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    getSystemProfile()
      .then((p) => alive && setProfile(p))
      .catch(() => undefined);
    void refreshModels();
    return () => {
      alive = false;
    };
  }, [refreshModels]);

  const online = !!health?.ollama_online;
  const recommendation = recommendModel(profile);
  const active = provider === "ollama" && isModelInstalled(installed, defaultModel) ? defaultModel : null;
  const selected = choice ?? active ?? recommendation.name;
  const choices = [
    ...MODEL_CHOICES.map((m) => ({ value: m.name, label: `${m.label} · ${m.sizeGb} GB${m.name === recommendation.name ? " · recommended" : ""}` })),
    ...(installed ?? [])
      .filter((name) => !MODEL_CHOICES.some((m) => isModelInstalled([name], m.name)) && !isModelInstalled([name], EMBEDDING_MODEL))
      .map((name) => ({ value: name, label: name })),
  ];

  const useModel = (name: string) => {
    const aether = useAetherStore.getState();
    aether.setModelForProvider("ollama", name);
    aether.setProvider("ollama");
  };
  const pick = (name: string) => {
    setChoice(name);
    if (isModelInstalled(installed, name)) useModel(name);
  };
  const recheck = async () => {
    setChecking(true);
    try {
      const h = await refreshHealth();
      await refreshModels();
      if (!h.ollama_online) toast.info("Ollama is not running yet", { description: "Start it, then check again." });
    } catch (e) {
      toast.error("Could not check Ollama", { description: errorText(e) });
    } finally {
      setChecking(false);
    }
  };

  if (!online) {
    const install = ollamaInstallCommand(profile?.os);
    return (
      <div className="ob-local">
        <p>Free and private: models run in Ollama, a small program that starts once on this computer.</p>
        <CopyCommand label="Install" command={install.install} />
        <CopyCommand label="Start" command={install.start} />
        <Button size="sm" iconLeft={<RefreshCw size={14} />} loading={checking} onClick={() => void recheck()}>
          Check again
        </Button>
      </div>
    );
  }

  const hasSearch = isModelInstalled(installed, EMBEDDING_MODEL);
  return (
    <ul className="ob-rows">
      <li className="ob-row">
        <Sparkles size={18} aria-hidden="true" />
        <span className="ob-row-text">
          <strong>The model that answers</strong>
          <Select aria-label="Local model" size="sm" value={selected} onChange={(e) => pick(e.target.value)} options={choices} />
        </span>
        {active === selected ? (
          <Badge variant="success">Ready</Badge>
        ) : (
          <PullModelControl model={selected} installed={isModelInstalled(installed, selected)} disabled={!online} onInstalled={useModel} compact />
        )}
      </li>
      <li className="ob-row">
        <ScanSearch size={18} aria-hidden="true" />
        <span className="ob-row-text">
          <strong>Search by meaning</strong>
          <span>“ideas about sleep” finds your note on circadian rhythm.</span>
        </span>
        {!hasSearch ? (
          <PullModelControl model={EMBEDDING_MODEL} installed={false} sizeLabel={`${Math.round(EMBEDDING_MODEL_SIZE_GB * 1000)} MB`} compact />
        ) : lastIndex ? (
          <Badge variant="success">Ready</Badge>
        ) : (
          <Button size="sm" loading={indexing} disabled={!vaultPath} onClick={() => void useHomeStore.getState().runIndex()}>
            Read my notes
          </Button>
        )}
      </li>
      {profile && (
        <li className="ob-fact">
          <Cpu size={14} aria-hidden="true" /> {recommendation.label} suits this computer: {recommendation.reason}
        </li>
      )}
    </ul>
  );
}

function CloudAi({ place }: { place: KeyProvider }) {
  const toast = useToast();
  const { placeholder, keysUrl, saveKey } = KEY_PROVIDERS[place];
  const name = PROVIDER_NAMES[place];
  const configured = useAetherStore((s) => providerReady(place, s.health));
  const provider = useAetherStore((s) => s.provider);
  const [key, setKey] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      await saveKey(key.trim());
      await refreshHealth();
      // Ask once with the new key, so a wrong one shows here and not in the first chat.
      const models = await listProviderModels(place);
      const aether = useAetherStore.getState();
      if (place === "claude" && models.length > 0 && !models.includes(aether.modelByProvider.claude)) aether.setModelForProvider("claude", models[0]);
      aether.setProvider(place);
      setKey("");
      toast.success(`${name} connected`);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setSaving(false);
    }
  };
  return (
    <form
      className="ob-local"
      onSubmit={(e) => {
        e.preventDefault();
        if (key.trim()) void save();
      }}
    >
      <p>{KEY_INTRO[place]}</p>
      <div className="ob-path">
        <Input
          type="password"
          aria-label={`${name} API key`}
          iconLeft={<KeyRound size={14} />}
          value={key}
          onChange={(e) => setKey(e.target.value)}
          placeholder={configured ? "•••••••• (saved)" : placeholder}
          autoComplete="off"
          spellCheck={false}
          invalid={!!error}
        />
        <Button type="submit" loading={saving} disabled={!key.trim()}>
          Connect
        </Button>
      </div>
      {error && (
        <p className="ui-field-error" role="alert">
          {error}
        </p>
      )}
      {configured && !error && <Badge variant="success">{provider === place ? "Ready" : "Key saved"}</Badge>}
      {!configured && (
        <Button size="sm" variant="ghost" iconRight={<ArrowUpRight size={14} />} onClick={() => void openExternalUrl(keysUrl).catch((e: unknown) => setError(errorText(e)))}>
          Get a key
        </Button>
      )}
    </form>
  );
}
