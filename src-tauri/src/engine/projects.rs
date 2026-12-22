//! Finding code projects: what makes a folder a project, its language, and
//! where people usually keep their code.

use serde::Serialize;
use std::collections::HashSet;
use std::path::{Path, PathBuf};

/// Files that make a folder a project, with the language they stand for.
/// Earlier entries win when a folder has several.
const MANIFESTS: &[(&str, &str)] = &[
    ("Cargo.toml", "rust"),
    ("tsconfig.json", "typescript"),
    ("package.json", "javascript"),
    ("pyproject.toml", "python"),
    ("requirements.txt", "python"),
    ("setup.py", "python"),
    ("go.mod", "go"),
    ("pom.xml", "java"),
    ("build.gradle.kts", "kotlin"),
    ("build.gradle", "java"),
    ("Package.swift", "swift"),
    ("pubspec.yaml", "dart"),
    ("composer.json", "php"),
    ("Gemfile", "ruby"),
    ("mix.exs", "elixir"),
    ("CMakeLists.txt", "c++"),
    ("Makefile", "c"),
];

/// Source files that tell the language of a repository without a manifest.
const EXTENSIONS: &[(&str, &str)] = &[
    ("py", "python"),
    ("ipynb", "python"),
    ("java", "java"),
    ("c", "c"),
    ("cpp", "c++"),
    ("cc", "c++"),
    ("cs", "c#"),
    ("hs", "haskell"),
    ("tex", "latex"),
    ("sh", "shell"),
    ("html", "html"),
];

/// Folders that never hold projects of their own.
const SKIP: &[&str] = &["node_modules", "target", "dist", "build", "venv", "vendor"];

/// Levels below a code folder that are searched.
const MAX_DEPTH: u32 = 3;

/// Whether `path` is a project: a Git repository or a folder with a manifest.
pub fn is_project_dir(path: &Path) -> bool {
    path.join(".git").exists() || MANIFESTS.iter().any(|(file, _)| path.join(file).is_file())
}

/// The main language of a project, `unknown` when nothing gives it away.
pub fn detect_language(path: &Path) -> &'static str {
    if let Some((_, language)) = MANIFESTS.iter().find(|(file, _)| path.join(file).is_file()) {
        return language;
    }
    let Ok(entries) = std::fs::read_dir(path) else {
        return "unknown";
    };
    let extensions: Vec<String> = entries
        .filter_map(|e| e.ok())
        .take(500)
        .filter_map(|e| e.path().extension()?.to_str().map(str::to_ascii_lowercase))
        .collect();
    EXTENSIONS
        .iter()
        .find(|(ext, _)| extensions.iter().any(|e| e == ext))
        .map_or("unknown", |(_, language)| language)
}

/// All projects below `dir`; a project is not searched for more inside it.
pub fn scan_directory(dir: &Path) -> Vec<PathBuf> {
    let mut found = Vec::new();
    scan(dir, 0, &mut found);
    found
}

fn scan(dir: &Path, depth: u32, found: &mut Vec<PathBuf>) {
    if is_project_dir(dir) {
        found.push(dir.to_path_buf());
        return;
    }
    if depth >= MAX_DEPTH {
        return;
    }
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };
    for entry in entries.filter_map(|e| e.ok()) {
        let name = entry.file_name().to_string_lossy().to_string();
        if name.starts_with('.') || SKIP.contains(&name.as_str()) || !entry.path().is_dir() {
            continue;
        }
        scan(&entry.path(), depth + 1, found);
    }
}

/// A folder that holds projects, offered during setup.
#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct CodeFolder {
    pub path: String,
    pub name: String,
    pub project_count: usize,
}

/// Where code usually lives, relative to the home folder.
const CODE_FOLDERS: &[&str] = &[
    "Developer",
    "Projects",
    "projects",
    "Code",
    "code",
    "dev",
    "src",
    "repos",
    "git",
    "workspace",
    "Documents/GitHub",
    "Documents/Projects",
    "Documents/Code",
    "IdeaProjects",
    "PycharmProjects",
    "Desktop/Projects",
];

/// The usual code folders of `home` that exist and hold projects, the
/// fullest first.
pub fn detect_code_folders(home: &Path) -> Vec<CodeFolder> {
    let mut seen = HashSet::new();
    let mut folders: Vec<CodeFolder> = CODE_FOLDERS
        .iter()
        .filter_map(|relative| std::fs::canonicalize(home.join(relative)).ok())
        // One folder under two spellings on a case-insensitive disk.
        .filter(|path| path.is_dir() && seen.insert(path.clone()))
        // A project itself is no folder of projects.
        .filter(|path| !is_project_dir(path))
        .map(|path| CodeFolder {
            project_count: scan_directory(&path).len(),
            name: path
                .file_name()
                .map(|n| n.to_string_lossy().to_string())
                .unwrap_or_default(),
            path: path.to_string_lossy().to_string(),
        })
        .filter(|folder| folder.project_count > 0)
        .collect();
    folders.sort_by(|a, b| {
        b.project_count
            .cmp(&a.project_count)
            .then_with(|| a.path.cmp(&b.path))
    });
    folders
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A folder below `root` with these files in it.
    fn folder(root: &Path, path: &str, files: &[&str]) -> PathBuf {
        let dir = root.join(path);
        std::fs::create_dir_all(&dir).expect("folder");
        for file in files {
            std::fs::write(dir.join(file), "").expect("file");
        }
        dir
    }

    #[test]
    fn knows_projects_by_git_or_manifest() {
        let root = tempfile::tempdir().expect("tempdir");
        let project =
            |files: &[&str], name: &str| is_project_dir(&folder(root.path(), name, files));
        assert!(project(&["package.json"], "js"));
        assert!(project(&["pom.xml"], "java"));
        assert!(project(&["requirements.txt"], "py"));
        assert!(!project(&["notes.md", "main.py"], "plain"));
        folder(root.path(), "repo/.git", &[]);
        assert!(is_project_dir(&root.path().join("repo")));
    }

    #[test]
    fn tells_the_language() {
        let root = tempfile::tempdir().expect("tempdir");
        let language =
            |files: &[&str], name: &str| detect_language(&folder(root.path(), name, files));
        assert_eq!(language(&["Cargo.toml", "package.json"], "a"), "rust");
        assert_eq!(language(&["package.json"], "b"), "javascript");
        assert_eq!(
            language(&["package.json", "tsconfig.json"], "c"),
            "typescript"
        );
        assert_eq!(language(&["requirements.txt"], "d"), "python");
        assert_eq!(language(&["go.mod"], "e"), "go");
        assert_eq!(language(&["README.md", "Main.JAVA"], "f"), "java");
        assert_eq!(language(&["thesis.tex"], "g"), "latex");
        assert_eq!(language(&["README.md"], "h"), "unknown");
        assert_eq!(detect_language(Path::new("/not/here")), "unknown");
    }

    #[test]
    fn finds_projects_but_not_what_is_inside_them() {
        let root = tempfile::tempdir().expect("tempdir");
        let app = folder(root.path(), "uni/semester-3/app", &["Cargo.toml"]);
        folder(
            root.path(),
            "uni/semester-3/app/crates/core",
            &["Cargo.toml"],
        );
        for ignored in ["node_modules", "target", "dist", ".cache"] {
            folder(root.path(), &format!("{ignored}/x"), &["package.json"]);
        }
        folder(root.path(), "a/b/c/too-deep", &["package.json"]);
        assert_eq!(scan_directory(root.path()), vec![app]);
    }

    #[test]
    fn offers_the_folders_that_hold_code() {
        let home = tempfile::tempdir().expect("tempdir");
        folder(home.path(), "Developer/one", &["Cargo.toml"]);
        folder(home.path(), "Documents/GitHub/two", &["package.json"]);
        folder(home.path(), "Documents/GitHub/three", &["go.mod"]);
        folder(home.path(), "repos", &["notes.md"]);
        folder(home.path(), "src", &["Makefile"]);
        let found = detect_code_folders(home.path());
        let names: Vec<_> = found
            .iter()
            .map(|f| (f.name.as_str(), f.project_count))
            .collect();
        assert_eq!(names, vec![("GitHub", 2), ("Developer", 1)]);
        assert!(detect_code_folders(Path::new("/not/here")).is_empty());
    }
}
