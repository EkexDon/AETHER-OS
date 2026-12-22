/**
 * Mock handlers for `commands/templates_commands.rs`, plus daily notes that
 * use the configured template like `engine::templates::daily_content`.
 */
import type { StarterResult, TemplateInfo, TemplateSettings } from "../../types/templates";
import { renderTemplate } from "../templates/render";
import book from "../templates/starters/book-article.md?raw";
import daily from "../templates/starters/daily.md?raw";
import decision from "../templates/starters/decision.md?raw";
import meeting from "../templates/starters/meeting.md?raw";
import project from "../templates/starters/project.md?raw";
import weekly from "../templates/starters/weekly-review.md?raw";
import { argString, basename, localDate, registerReset, type MockArgs, type MockHandlerMap } from "./runtime";
import { mockVault } from "./vaultStore";

const STARTERS: [string, string][] = [
  ["Meeting", meeting],
  ["Daily note", daily],
  ["Project", project],
  ["Weekly review", weekly],
  ["Book or article", book],
  ["Decision", decision],
];

const defaults = (): TemplateSettings => ({ folder: "Templates", daily_template: null });
let settings = defaults();
registerReset(() => {
  settings = defaults();
});

function cleanRel(input: string): string {
  const parts = input.trim().replace(/\\/g, "/").replace(/\/+$/, "").split("/");
  if (parts.some((p) => !p || p.startsWith("."))) {
    throw new Error(`path must stay inside the vault: ${input}`);
  }
  return parts.join("/");
}

const absolute = (rel: string) => `${mockVault.root}/${rel}`;

function list(): TemplateInfo[] {
  const base = `${absolute(settings.folder)}/`;
  return mockVault
    .list()
    .filter((n) => n.path.startsWith(base))
    .map((n) => {
      const name = n.path.slice(base.length).replace(/\.md$/i, "");
      return { path: `${settings.folder}/${name}.md`, name };
    })
    .sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()));
}

function create(name: string, content: string): boolean {
  const rel = `${settings.folder}/${name}.md`;
  if (mockVault.hasFile(absolute(rel))) return false;
  mockVault.create(rel, content);
  return true;
}

/** Run `open` and fill the note it newly created from the daily template. */
function dailyFromTemplate(open: () => string, finish: (path: string) => void = () => {}): string {
  const before = new Set(mockVault.list().map((n) => n.path));
  const path = open();
  const template = settings.daily_template;
  if (!before.has(path) && template && mockVault.hasFile(absolute(template))) {
    const title = basename(path).replace(/\.md$/i, "");
    mockVault.write(path, renderTemplate(mockVault.read(absolute(template)), { title, now: new Date() }).text);
    finish(path);
  }
  return path;
}

export const templatesHandlers: MockHandlerMap = {
  cmd_templates_get_settings: () => settings,
  cmd_templates_set_settings: (args: MockArgs) => {
    const next = args.settings as TemplateSettings;
    settings = {
      folder: cleanRel(next.folder),
      daily_template: next.daily_template ? cleanRel(next.daily_template) : null,
    };
    return settings;
  },
  cmd_templates_list: () => list(),
  cmd_templates_read: (args) => mockVault.read(absolute(cleanRel(argString(args, "path")))),
  cmd_templates_save: (args): TemplateInfo => {
    const name = argString(args, "name").trim().replace(/\.md$/i, "").trim();
    if (!name || name.startsWith(".") || /[/\\:*?"<>|]/.test(name)) {
      throw new Error('template names must not be empty, start with a dot or contain / \\ : * ? " < > |');
    }
    if (!create(name, argString(args, "content"))) throw new Error(`a template named "${name}" already exists`);
    return { path: `${settings.folder}/${name}.md`, name };
  },
  cmd_templates_install_starters: (): StarterResult => {
    const result: StarterResult = { created: [], skipped: [] };
    for (const [name, content] of STARTERS) {
      (create(name, content) ? result.created : result.skipped).push(name);
    }
    return result;
  },
  cmd_daily_note: () => dailyFromTemplate(() => mockVault.dailyNote(localDate(new Date()))),
  cmd_append_daily: (args) => {
    const text = argString(args, "text");
    // Create first, so the appended line lands after the template.
    dailyFromTemplate(() => mockVault.dailyNote(localDate(new Date())));
    return mockVault.appendDaily(text);
  },
};
