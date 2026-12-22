/** Small pure helpers for the Study screens. */
import type { StudyDayCount } from "../../types/study";

/** Compact interval label: `<1m`, `10m`, `3h`, `4d`, `2.5mo`, `1.2y`. */
export function formatInterval(seconds: number): string {
  if (seconds < 60) return "<1m";
  if (seconds < 3600) return `${Math.round(seconds / 60)}m`;
  if (seconds < 86_400) return `${Math.round(seconds / 3600)}h`;
  const days = seconds / 86_400;
  const short = (n: number) => String(Math.round(n * 10) / 10);
  if (days < 30) return `${Math.round(days)}d`;
  if (days < 365) return `${short(days / 30.4)}mo`;
  return `${short(days / 365)}y`;
}

/** Intensity 0–4 of a heatmap cell relative to the busiest day. */
export function heatLevel(count: number, max: number): number {
  if (count <= 0 || max <= 0) return 0;
  return Math.min(4, Math.ceil((count / max) * 4));
}

/** Empty cells before the first day so that rows are weekdays (Monday first). */
export function heatOffset(days: StudyDayCount[]): number {
  if (!days.length) return 0;
  return (new Date(`${days[0].day}T12:00:00`).getDay() + 6) % 7;
}

/** Short weekday of a `YYYY-MM-DD` day. */
export function weekday(day: string): string {
  return new Date(`${day}T12:00:00`).toLocaleDateString("en-US", { weekday: "short" });
}

/** One-line plain text of a Markdown card side. */
export function plainLine(markdown: string): string {
  return markdown
    .replace(/```[\s\S]*?(```|$)/g, " [code] ")
    .replace(/!\[\[[^\]]*\]\]|!\[[^\]]*\]\([^)]*\)/g, " [image] ")
    .replace(/\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, "$1")
    .replace(/\*\*|`/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** Question and answer guessed from selected text: `term - meaning`, `term: meaning` or two lines. */
export function splitCardText(text: string): { front: string; back: string } {
  const value = text.trim();
  const match = /^([^\n]+?)\s*(?::::?|\s[–—-]\s|:\s|\n)\s*([\s\S]+)$/.exec(value);
  return match ? { front: match[1].trim(), back: match[2].trim() } : { front: value, back: "" };
}
