import { ArrowDownToLine, ArrowUpFromLine, RefreshCw, X } from "lucide-react";
import type { RepoStatus } from "../../types";
import { useProjectsStore } from "../../lib/projects/store";
import { Button, IconButton, Spinner } from "../../ui";

/** Pull, push and look for news; the one that is due stands out. */
export function RemoteActions({ path, status, compact }: { path: string; status: RepoStatus; compact?: boolean }) {
  const job = useProjectsStore((s) => s.jobs[path]);
  const { sync, cancel } = useProjectsStore.getState();
  if (job) {
    return (
      <span className="git-job" role="status">
        <Spinner size={14} />
        <span>
          {job.label}
          {job.percent !== null && ` ${job.percent}%`}
        </span>
        <IconButton size="sm" label="Stop" icon={<X size={14} />} onClick={() => cancel(path)} />
      </span>
    );
  }
  const { ahead, behind } = status;
  return (
    <span className="git-remote">
      <IconButton
        size={compact ? "sm" : "md"}
        label="Look for news on the server"
        icon={<RefreshCw size={14} />}
        onClick={() => void sync(path, "fetch")}
      />
      <Button
        size="sm"
        variant={behind > 0 ? "primary" : "secondary"}
        iconLeft={<ArrowDownToLine size={14} />}
        onClick={() => void sync(path, "pull")}
      >
        {behind > 0 ? `Pull ${behind}` : "Pull"}
      </Button>
      <Button
        size="sm"
        variant={ahead > 0 && behind === 0 ? "primary" : "secondary"}
        iconLeft={<ArrowUpFromLine size={14} />}
        disabled={status.unborn}
        onClick={() => void sync(path, "push")}
      >
        {ahead > 0 ? `Push ${ahead}` : "Push"}
      </Button>
    </span>
  );
}
