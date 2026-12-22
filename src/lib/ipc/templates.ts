/** `templates` commands (`src-tauri/src/commands/templates_commands.rs`). */
import type { StarterResult, TemplateInfo, TemplateSettings } from "../../types/templates";
import { call } from "./core";

export const getTemplateSettings = () => call<TemplateSettings>("cmd_templates_get_settings");
/** Store settings; resolves to the validated values. */
export const setTemplateSettings = (settings: TemplateSettings) =>
  call<TemplateSettings>("cmd_templates_set_settings", { settings });
export const listTemplates = () => call<TemplateInfo[]>("cmd_templates_list");
export const readTemplate = (path: string) => call<string>("cmd_templates_read", { path });
/** Save a new template; rejects when the name is taken. */
export const saveTemplate = (name: string, content: string) =>
  call<TemplateInfo>("cmd_templates_save", { name, content });
/** Create the starter templates that do not exist yet. */
export const installStarterTemplates = () => call<StarterResult>("cmd_templates_install_starters");
