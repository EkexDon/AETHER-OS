# Files: rename, move, duplicate, trash

Manage notes and folders from the vault sidebar. Links across the vault follow
renames and moves.

## How to use

- Right click, `Shift+F10`/menu key or the "…" button on a row: Open, Rename,
  Move to…, Duplicate, Copy wikilink, Pin, Move to trash. Folders: New note
  here, New folder, Rename, Move to…, Move to trash. Empty area: New note, New folder.
- `F2` renames inline, `Delete` moves to the trash. Drag a note or folder onto a
  folder or the empty area (vault root).
- "Trash" at the bottom of the sidebar: restore entries or empty the trash.
- Moving and trashing offer Undo in the toast.
- Command palette: rename, move, duplicate and trash the current note, new
  folder, open trash.

## Link updates

A link is rewritten only when its old text would no longer reach the same file:
`[[Name]]`, aliases, `#heading`, `^block`, embeds, `[[folder/Name]]`, relative
Markdown links (including `%20`) and reference definitions. Front matter, fenced
code and inline code are never changed; all other bytes stay as they were.
Indented (four-space) code blocks are not recognised as code. Notes that are not
valid UTF-8 are left untouched and reported.

## Data

Everything stays in the vault. Deleted items go to `<vault>/.trash/` as
`YYYYmmdd-HHMMSS-<name>`; `.trash/.aether-manifest.json` stores their original
location. Entries without a manifest line are restored to the vault root.
Existing files are never overwritten; names are compared ignoring case.

## IPC

| Command | Arguments | Result |
| --- | --- | --- |
| `cmd_files_rename` | `path`, `newName` | `FileChange` |
| `cmd_files_move` | `path`, `targetFolder` (`""` = root) | `FileChange` |
| `cmd_files_duplicate` | `path` | new path |
| `cmd_files_create_folder` | `relPath` | vault-relative path |
| `cmd_files_list_folders` | — | vault-relative folders |
| `cmd_files_trash` | `path` | `TrashedItem` |
| `cmd_files_list_trash` | — | `TrashEntry[]` |
| `cmd_files_restore` | `trashName` | `RestoredItem` |
| `cmd_files_empty_trash` | — | number of deleted entries |
