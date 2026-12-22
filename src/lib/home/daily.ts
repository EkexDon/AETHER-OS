/** Where the daily note of a day lives, following the vault settings. */
import type { VaultPrefs } from "../../types";

const DEFAULTS: VaultPrefs = { daily_folder: "daily", daily_filename_pattern: "YYYY-MM-DD" };

/** File name of the daily note: `YYYY`, `MM` and `DD` in `pattern` are replaced. */
export function previewDailyName(pattern: string, date: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pattern
    .replace(/YYYY/g, String(date.getFullYear()))
    .replace(/MM/g, pad(date.getMonth() + 1))
    .replace(/DD/g, pad(date.getDate()))}.md`;
}

/** Is `path` the daily note of `date`? */
export function isDailyNote(path: string, date: Date, prefs: VaultPrefs | null = null): boolean {
  const { daily_folder, daily_filename_pattern } = prefs ?? DEFAULTS;
  const rel = [daily_folder, previewDailyName(daily_filename_pattern, date)].filter(Boolean).join("/");
  return path.replace(/\\/g, "/").endsWith(`/${rel}`);
}
