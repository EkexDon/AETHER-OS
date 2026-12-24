/** Update check types — mirror `engine/updater.rs`. */

/** Result of `cmd_check_for_updates`. */
export interface UpdateInfo {
  current: string;
  latest: string;
  update_available: boolean;
  /** Release page on github.com. */
  url: string;
  /** Release notes (Markdown). */
  notes: string;
  /** RFC 3339 publication time. */
  published_at: string | null;
  /** The app can download and install it itself; otherwise only the release page helps. */
  can_install: boolean;
}

/** Payload of `update-progress`, in bytes. */
export interface UpdateProgress {
  received: number;
  total: number;
}
