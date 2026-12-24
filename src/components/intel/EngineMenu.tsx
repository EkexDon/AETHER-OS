import { ChevronDown, Settings2 } from "lucide-react";
import { modelLabel, providerProblem } from "../../lib/aiProviders";
import type { AiProvider } from "../../types";
import { useShellStore } from "../../shell/shellStore";
import { Button, Popover, SegmentedControl, Select, cx } from "../../ui";
import { TokenMeter } from "./TokenMeter";

/** The model that answers, as one chip; its menu holds the rest of the engine room. */
export function EngineMenu(props: {
  provider: AiProvider;
  onProvider: (provider: AiProvider) => void;
  model: string;
  models: string[];
  onModel: (model: string) => void;
  /** Ollama runs, or the key is saved. */
  ready: boolean;
  /** Whether the model is known to follow the action format. */
  actsReliably: boolean;
  tokens: number;
  threshold: number;
  autoCompact: boolean;
  compacting: boolean;
  onCompact?: () => void;
}) {
  const { provider, model, ready } = props;
  const problem = ready ? null : providerProblem(provider);
  const label = modelLabel(model).split("/").pop();
  return (
    <Popover
      placement="top-start"
      width={292}
      aria-label="Model"
      trigger={
        <button type="button" className={cx("agent-chip", !ready && "is-off")} aria-label={`Model: ${label}${problem ? `. ${problem}` : ""}`}>
          <span className="agent-chip-dot" aria-hidden="true" />
          <span className="agent-chip-text">{label}</span>
          <ChevronDown size={12} aria-hidden="true" />
        </button>
      }
    >
      {(close) => (
        <div className="engine-menu">
          <SegmentedControl<AiProvider>
            aria-label="AI provider"
            fullWidth
            size="sm"
            value={provider}
            onChange={props.onProvider}
            options={[
              { value: "ollama", label: "This computer" },
              { value: "claude", label: "Claude" },
              { value: "openrouter", label: "OpenRouter" },
            ]}
          />
          <Select aria-label="Model" value={model} onChange={(e) => props.onModel(e.target.value)} options={props.models.map((m) => ({ value: m, label: modelLabel(m) }))} />
          {problem && <p className="engine-problem">{problem}</p>}
          {!props.actsReliably && <p className="engine-problem">This model answers, but often fails to take actions.</p>}
          <div className="engine-memory">
            <span>Conversation length</span>
            <TokenMeter
              tokens={props.tokens}
              threshold={props.threshold}
              autoCompact={props.autoCompact}
              compacting={props.compacting}
              onCompact={props.onCompact}
            />
          </div>
          <div className="engine-actions">
            <Button size="sm" variant="ghost" disabled={!props.onCompact} loading={props.compacting} onClick={props.onCompact}>
              Shorten it now
            </Button>
            <Button
              size="sm"
              variant="ghost"
              iconLeft={<Settings2 size={14} />}
              onClick={() => {
                close();
                useShellStore.getState().openSettings("ai");
              }}
            >
              Settings
            </Button>
          </div>
        </div>
      )}
    </Popover>
  );
}
