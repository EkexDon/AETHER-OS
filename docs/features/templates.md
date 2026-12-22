# Note templates

Templates are ordinary Markdown files in a vault folder (default `Templates/`).

## Use

- **New note** (`mod+N`): pick a template; a preview shows the filled-in text.
- Commands: **New note from template…**, **Insert template into note** (at the caret; a
  template's properties are only taken over when the note has none), **Save note as
  template** (the heading with the note's name becomes `{{title}}`; never overwrites).
- **Settings → Templates**: folder, template for new daily notes, and **Create starter
  templates** (Meeting, Daily note, Project, Weekly review, Book or article, Decision;
  existing files are kept).

Variables: `{{title}}`, `{{date}}`, `{{time}}`, `{{date:FORMAT}}` (`YYYY GGGG MMMM MM DD
dddd HH mm WW`, `[literal]`), `{{yesterday}}`, `{{tomorrow}}`, `{{cursor}}` (caret
position). Anything else stays as written. For daily notes `{{date}}` is the note's day.

Existing daily notes are never changed. A missing or unreadable daily template falls back
to the plain date heading.

## Data

Templates live in the vault. Settings are in `templates.json` in the app data folder.
Paths are resolved inside the vault; escapes and symlinks leading out are refused.

## IPC

| Command | Arguments | Result |
| --- | --- | --- |
| `cmd_templates_get_settings` | | `TemplateSettings` |
| `cmd_templates_set_settings` | `settings` | `TemplateSettings` |
| `cmd_templates_list` | | `TemplateInfo[]` |
| `cmd_templates_read` | `path` | `string` |
| `cmd_templates_save` | `name`, `content` | `TemplateInfo` |
| `cmd_templates_install_starters` | | `StarterResult` |
