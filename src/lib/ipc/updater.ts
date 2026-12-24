/** Update commands (`src-tauri/src/commands/updater_commands.rs`). */
import type { QuitRequest, UpdateInfo, UpdateProgress } from "../../types";
import { call, listenSafe, type UnlistenFn } from "./core";

/** Compare the running version with the latest GitHub release (8 s timeout). */
export const checkForUpdates = () => call<UpdateInfo>("cmd_check_for_updates");
/** Download the newest version and check it against its published checksum. Resolves to its version. */
export const downloadUpdate = () => call<string>("cmd_download_update");
/**
 * Install the downloaded version and start it. Resolves to what would be
 * lost (unsaved files, running terminals) unless `confirmed`; otherwise the
 * app ends.
 */
export const installUpdate = (confirmed: boolean) => call<QuitRequest | null>("cmd_install_update", { confirmed });

/** Subscribe to the progress of {@link downloadUpdate}. */
export function onUpdateProgress(handler: (progress: UpdateProgress) => void): Promise<UnlistenFn> {
  return listenSafe<UpdateProgress>("update-progress", handler);
}
