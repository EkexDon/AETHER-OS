/** The system's file dialogs. Paths come back the common way (see `paths.ts`). */
import { open as openNative, save as saveNative, type OpenDialogOptions, type SaveDialogOptions } from "@tauri-apps/plugin-dialog";
import { toSlashes } from "./paths";

/** Ask for one file or folder, `null` when cancelled. */
export async function open(options: OpenDialogOptions & { multiple?: false }): Promise<string | null> {
  const picked = (await openNative(options)) as unknown;
  return typeof picked === "string" ? toSlashes(picked) : null;
}

/** Ask where to save, `null` when cancelled. */
export async function save(options: SaveDialogOptions): Promise<string | null> {
  const picked = await saveNative(options);
  return typeof picked === "string" ? toSlashes(picked) : null;
}
