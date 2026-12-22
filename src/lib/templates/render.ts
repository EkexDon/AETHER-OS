/**
 * Note template variables. The Rust twin in `src-tauri/src/engine/templates.rs`
 * (used for daily notes) is checked against the same golden fixture in
 * `__fixtures__/`.
 */

/** Values a template is rendered with. */
export interface TemplateContext {
  title: string;
  /** The day and time `{{date}}` / `{{time}}` refer to (local time). */
  now: Date;
}

/** The rendered template and where the caret belongs. */
export interface RenderedTemplate {
  text: string;
  /** UTF-16 offset of the first `{{cursor}}` in `text`, or `null`. */
  cursor: number | null;
}

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

const pad = (n: number, width = 2) => String(n).padStart(width, "0");

/** ISO 8601 week number and the year that week belongs to. */
export function isoWeek(date: Date): { year: number; week: number } {
  const d = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
  d.setUTCDate(d.getUTCDate() + 4 - (d.getUTCDay() || 7));
  const year = d.getUTCFullYear();
  const week = Math.ceil(((d.getTime() - Date.UTC(year, 0, 1)) / 86_400_000 + 1) / 7);
  return { year, week };
}

/** Moment-style formatting: `YYYY GGGG MMMM MM DD dddd HH mm WW`; `[text]` is literal. */
export function formatDate(date: Date, format: string): string {
  return format.replace(/\[([^\]]*)\]|YYYY|GGGG|MMMM|MM|dddd|DD|HH|mm|WW/g, (token, literal?: string) => {
    if (literal !== undefined) return literal;
    switch (token) {
      case "YYYY": return pad(date.getFullYear(), 4);
      case "GGGG": return pad(isoWeek(date).year, 4);
      case "MMMM": return MONTHS[date.getMonth()];
      case "MM": return pad(date.getMonth() + 1);
      case "dddd": return WEEKDAYS[date.getDay()];
      case "DD": return pad(date.getDate());
      case "HH": return pad(date.getHours());
      case "mm": return pad(date.getMinutes());
      default: return pad(isoWeek(date).week);
    }
  });
}

function addDays(date: Date, days: number): Date {
  const next = new Date(date);
  next.setDate(next.getDate() + days);
  return next;
}

function variable(name: string, { title, now }: TemplateContext): string | null {
  if (name === "title") return title;
  if (name === "date") return formatDate(now, "YYYY-MM-DD");
  if (name === "time") return formatDate(now, "HH:mm");
  if (name === "yesterday") return formatDate(addDays(now, -1), "YYYY-MM-DD");
  if (name === "tomorrow") return formatDate(addDays(now, 1), "YYYY-MM-DD");
  if (name.startsWith("date:") && name.length > 5) return formatDate(now, name.slice(5));
  return null;
}

/** Fill in every known `{{variable}}`; unknown ones stay exactly as written. */
export function renderTemplate(source: string, context: TemplateContext): RenderedTemplate {
  let text = "";
  let cursor: number | null = null;
  let last = 0;
  for (const match of source.matchAll(/\{\{([^{}\n]*)\}\}/g)) {
    text += source.slice(last, match.index);
    last = match.index + match[0].length;
    if (match[1] === "cursor") cursor ??= text.length;
    else text += variable(match[1], context) ?? match[0];
  }
  return { text: text + source.slice(last), cursor };
}
