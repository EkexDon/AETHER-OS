import { CircleArrowUp } from "lucide-react";
import { useOnboardingStore } from "../../lib/onboardingStore";
import { useUpdateStore } from "../../lib/updateStore";
import { useShellStore } from "../../shell/shellStore";

/** "Update 0.6.0" once a newer version is known; hidden otherwise. */
export function UpdateStatusItem() {
  const update = useOnboardingStore((s) => s.update);
  const phase = useUpdateStore((s) => s.phase);
  const percent = useUpdateStore((s) => s.percent);
  const openSettings = useShellStore((s) => s.openSettings);
  if (!update?.update_available) return null;
  const state = phase === "downloading" ? `${percent ?? 0} %` : phase === "idle" ? "available" : "restart to finish";
  return (
    <button type="button" className="statusbar-item" onClick={() => openSettings("updates")}>
      <CircleArrowUp size={14} aria-hidden="true" />
      <span className="statusbar-strong">AETHER {update.latest}</span>
      <span className="statusbar-muted">· {state}</span>
    </button>
  );
}
