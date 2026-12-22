import { cx } from "../ui";

/** The agent's face: a small, slowly turning light. `active` while it works. */
export function AgentOrb({ size = 18, active }: { size?: number; active?: boolean }) {
  return <span className={cx("agent-orb", active && "is-active")} style={{ width: size, height: size }} aria-hidden="true" />;
}
