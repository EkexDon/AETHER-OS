import { ArrowUpRight, Download, RotateCw } from "lucide-react";
import { useUpdateStore } from "../../lib/updateStore";
import type { UpdateInfo } from "../../types";
import { Button } from "../../ui";

/** The one next step towards a new version: update, watch, restart — or the release page when the app cannot replace itself. */
export function UpdateAction({ update, onOpenRelease }: { update: UpdateInfo; onOpenRelease: () => void }) {
  const phase = useUpdateStore((s) => s.phase);
  const percent = useUpdateStore((s) => s.percent);
  const error = useUpdateStore((s) => s.error);
  const download = useUpdateStore((s) => s.download);
  const install = useUpdateStore((s) => s.install);

  if (!update.can_install && phase === "idle") {
    return (
      <Button size="sm" variant="primary" iconRight={<ArrowUpRight size={14} />} onClick={onOpenRelease}>
        Open release page
      </Button>
    );
  }
  if (phase === "downloading") {
    const label = percent === null ? "Downloading…" : `Downloading… ${percent} %`;
    return (
      <div className="update-progress">
        <div
          className="update-progress-bar"
          role="progressbar"
          aria-label="Downloading the update"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={percent ?? undefined}
        >
          <span style={{ width: `${percent ?? 0}%` }} />
        </div>
        <span className="ob-muted">{label}</span>
      </div>
    );
  }
  return (
    <>
      {phase === "idle" ? (
        <Button size="sm" variant="primary" iconLeft={<Download size={14} />} onClick={() => void download()}>
          Update now
        </Button>
      ) : (
        <Button size="sm" variant="primary" iconLeft={<RotateCw size={14} />} loading={phase === "installing"} onClick={() => void install()}>
          Restart to finish
        </Button>
      )}
      <Button size="sm" variant="ghost" iconRight={<ArrowUpRight size={14} />} onClick={onOpenRelease}>
        Release page
      </Button>
      {error && (
        <p className="ui-field-error update-error" role="alert">
          {error}
        </p>
      )}
    </>
  );
}
