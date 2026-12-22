# Projects

Everything around a code project in one place, for exercises as well as for open source.

## Use

- **New project** (⌥⇧⌘N): a name, a kind (empty, Python, website, Java, C, Rust, LaTeX) and a folder. It comes with a README, a `.gitignore`, something that runs, and Git.
- **Clone**: an address or `owner/name`. With the GitHub program `gh` signed in, *Fork* makes your own copy first and sets up both remotes.
- **Project page**: branch and changes, fetch, pull and push, run commands read from the project (`package.json`, `Cargo.toml`, `Makefile` …), README, open issues, your tasks and notes about it.
- **Run** (F5) saves everything and starts the open file (Python, JavaScript, Java, C, Rust …) or the project in a terminal tab.
- **Editor**: files with new, rename and trash (right-click or keys), search in all files (⌥⇧⌘F), Git with diffs, language servers where installed. Each project keeps its open files.
- **Terminal**: opens in the project folder.

Git runs with your own `git`, so keys and passwords you already set up keep working. AETHER never asks for them.

## Where things are

| What | Where |
| --- | --- |
| Engines | `src-tauri/src/engine/{projects,git_repo,git_remote,github,project_search,workspace}.rs` |
| Commands | `commands/{project,git,remote,ide}_commands.rs` |
| Views | `src/components/projects/`, `src/components/Ide*.tsx` |
| Folders with projects | `<app data>/project_dirs.json` |
