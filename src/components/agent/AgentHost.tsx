import { useEffect, useRef } from "react";
import { describeAction } from "../../lib/agentActions";
import { openAgent } from "../../lib/intel/chat";
import { watchRoutines } from "../../lib/intel/routines";
import { useIntelStore } from "../../lib/intelStore";
import { isDesktopRuntime } from "../../lib/ipc";
import { useAetherStore } from "../../lib/store";
import { toast } from "../../ui/Toast";

/** The agent while nobody looks at it: its routines, and a word when it needs one. */
export function AgentHost() {
  const chatOpen = useAetherStore((s) => s.chatOpen);
  const waiting = useIntelStore((s) => s.approvals[0]);
  const working = useIntelStore((s) => s.live !== null);
  const wasWorking = useRef(false);

  useEffect(() => (isDesktopRuntime() ? watchRoutines() : undefined), []);

  useEffect(() => {
    if (!waiting || chatOpen) return;
    const run = useIntelStore.getState().runs.find((r) => r.id === waiting);
    if (!run) return;
    const id = toast.info("The agent needs your OK", {
      description: describeAction(run.action),
      duration: 0,
      action: { label: "Show", onClick: () => openAgent() },
    });
    return () => toast.dismiss(id);
  }, [waiting, chatOpen]);

  useEffect(() => {
    if (wasWorking.current && !working && !chatOpen) {
      toast.success("The agent is done", { action: { label: "Show", onClick: () => openAgent() } });
    }
    wasWorking.current = working;
  }, [working, chatOpen]);
  return null;
}
