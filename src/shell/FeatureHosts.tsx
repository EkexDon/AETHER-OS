import type { ComponentType } from "react";
import { AgentHost } from "../components/agent/AgentHost";
import { OnboardingHost } from "../components/onboarding/OnboardingHost";
import { VaultTasksQuickAddHost } from "../components/vaulttasks/VaultTasksStatusItem";
import { PluginHostBootstrap } from "../components/plugins/PluginHostBootstrap";
import { TemplatesDialogs } from "../components/templates/TemplatesDialogs";
import { StudyDialogs } from "../components/study/StudyDialogs";
import { QuitConfirmHost } from "./QuitConfirmHost";
import { FilesHost } from "../components/files/FilesHost";
import { ProjectDialogs } from "../components/projects/NewProjectDialogs";
import { PlayerHost } from "../components/finder/Player";
import { QuickLook } from "../components/finder/QuickLook";
import { TimerHost } from "../components/tools/ToolsView";
import { CreateHost } from "./CreateHost";
import { ConfirmHost } from "../ui";
import { ShellErrorBoundary } from "./ErrorBoundary";

/** A feature component that must live for the whole session but has no place in the layout. */
export interface FeatureHost {
  /** `"<feature>.<name>"`, used as the error-boundary label. */
  id: string;
  component: ComponentType;
}

/**
 * Always-mounted feature hosts: they own overlays (portaled to
 * `document.body`), background start-up work or event subscriptions.
 * Rendered once by `App`, outside the view host, so switching views never
 * remounts them. Each host is isolated: a crash hides only that host.
 */
export const FEATURE_HOSTS: FeatureHost[] = [
  { id: "onboarding.host", component: OnboardingHost },
  { id: "agent.host", component: AgentHost },
  { id: "vaulttasks.quickAdd", component: VaultTasksQuickAddHost },
  { id: "plugins.bootstrap", component: PluginHostBootstrap },
  { id: "templates.dialogs", component: TemplatesDialogs },
  { id: "study.dialogs", component: StudyDialogs },
  { id: "projects.dialogs", component: ProjectDialogs },
  { id: "files.quickLook", component: QuickLook },
  { id: "files.player", component: PlayerHost },
  { id: "tools.timer", component: TimerHost },
  { id: "shell.create", component: CreateHost },
  { id: "shell.confirm", component: ConfirmHost },
  { id: "shell.quitConfirm", component: QuitConfirmHost },
  { id: "files.host", component: FilesHost },
];

/** The slot `App` renders once; see {@link FEATURE_HOSTS}. */
export function FeatureHosts({ hosts = FEATURE_HOSTS }: { hosts?: FeatureHost[] }) {
  return (
    <>
      {hosts.map(({ id, component: Host }) => (
        <ShellErrorBoundary key={id} fallback={null} label={id}>
          <Host />
        </ShellErrorBoundary>
      ))}
    </>
  );
}
