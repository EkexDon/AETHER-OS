import { useFilesStore } from "../../lib/files/store";
import { MoveDialog } from "./MoveDialog";
import { NameDialog } from "./NameDialog";
import { TrashDialog } from "./TrashDialog";

/** Always mounted: the dialogs of the `files` feature. */
export function FilesHost() {
  const dialog = useFilesStore((s) => s.dialog);
  const close = () => useFilesStore.getState().openDialog(null);
  if (!dialog) return null;
  if (dialog.kind === "move") return <MoveDialog path={dialog.path} isDir={dialog.isDir} onClose={close} />;
  if (dialog.kind === "trash") return <TrashDialog onClose={close} />;
  return <NameDialog dialog={dialog} onClose={close} />;
}
