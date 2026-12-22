import { create } from "zustand";
import { Button } from "./Button";
import { Modal } from "./Modal";

export interface ConfirmOptions {
  title: string;
  description?: string;
  /** Label of the button that goes ahead, e.g. "Delete". */
  action: string;
  /** For steps that remove something. */
  danger?: boolean;
}

interface ConfirmState {
  current: (ConfirmOptions & { settle: (ok: boolean) => void }) | null;
}

const useConfirmStore = create<ConfirmState>(() => ({ current: null }));

/** Ask before a step that is hard to take back. Resolves to whether to go ahead. */
export function confirmAction(options: ConfirmOptions): Promise<boolean> {
  useConfirmStore.getState().current?.settle(false);
  return new Promise((resolve) => {
    useConfirmStore.setState({
      current: {
        ...options,
        settle: (ok) => {
          useConfirmStore.setState({ current: null });
          resolve(ok);
        },
      },
    });
  });
}

/** Shows the question of {@link confirmAction}; mounted once by the shell. */
export function ConfirmHost() {
  const current = useConfirmStore((s) => s.current);
  if (!current) return null;
  const { title, description, action, danger, settle } = current;
  return (
    <Modal
      open
      size="sm"
      title={title}
      description={description}
      onClose={() => settle(false)}
      footer={
        <>
          <Button variant="ghost" onClick={() => settle(false)}>
            Cancel
          </Button>
          <Button variant={danger ? "danger" : "primary"} autoFocus onClick={() => settle(true)}>
            {action}
          </Button>
        </>
      }
    />
  );
}
