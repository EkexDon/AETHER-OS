# Files and Media

Your own folders inside AETHER, without the detour through Finder or Explorer.

## Use

- **First time**: *Open my folders* asks in a dialog of your computer. *Settings → Data & Privacy → Access* takes it back.
- **Go around**: places on the left, the path on top, back and forward. *Add a folder…* puts a folder of yours on the list.
- **Look**: Space opens Quick Look for pictures, films, songs, PDFs, Markdown and text; arrows go to the next file.
- **Do**: Enter or double-click opens, F2 renames, ⌘C / ⌘X / ⌘V copy and move, ⌘D duplicates, Delete (⌘⌫ on the Mac) moves to the trash. Drag files onto a folder, a place or a part of the path; with ⌥ they are copied. Moves have an *Undo*.
- **Change**: *Edit* in Quick Look changes a text file; when another program changed it meanwhile, nothing is overwritten. The right-click menu also makes text files and ZIPs.
- **Read beside** opens a PDF, picture or text next to what you do (tab *Reading*), and remembers the last ones.
- **Find**: the field on the right searches names below the folder.
- **Media**: photos by month, films, music and PDFs from Pictures, Movies, Music, Documents, Desktop and Downloads. Music keeps playing while you work; the player sits in the toolbar and listens to the media keys.

## Rules

Hidden folders, keys, system folders and AETHER's own data are never shown or touched. Nothing is replaced and nothing is deleted for good.

## Where things are

| What | Where |
| --- | --- |
| Engine and commands | `src-tauri/src/engine/file_manager.rs`, `commands/file_manager_commands.rs` (`cmd_fm_*`) |
| State | `src/lib/finder/{store,player,format}.ts` |
| Views | `src/components/finder/` |
| Access and added folders | `<app data>/files/settings.json` |
