/** Note templates (`src-tauri/src/engine/templates.rs`). */

export interface TemplateSettings {
  /** Vault-relative templates folder. */
  folder: string;
  /** Vault-relative template for new daily notes. */
  daily_template: string | null;
}

export interface TemplateInfo {
  /** Vault-relative path. */
  path: string;
  /** Path below the templates folder without `.md`. */
  name: string;
}

export interface StarterResult {
  created: string[];
  skipped: string[];
}
