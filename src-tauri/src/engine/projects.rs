//! Finding code projects: what makes a folder a project, its language, and
//! where people usually keep their code.

use serde::Serialize;
use std::collections::HashSet;
use std::path::{Path, PathBuf};

use crate::engine::error::AetherError;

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

/// Starter files per kind of project: (file, content). `{name}` is the
/// project's name. Every project gets a README and a `.gitignore` as well.
fn starter_files(template: &str) -> Option<(&'static str, Vec<(&'static str, &'static str)>)> {
    Some(match template {
        "empty" => ("", vec![]),
        "python" => (
            "__pycache__/\n.venv/\n*.pyc\n",
            vec![(
                "main.py",
                "def main():\n    print(\"Hello from {name}\")\n\n\nif __name__ == \"__main__\":\n    main()\n",
            ), ("requirements.txt", "")],
        ),
        "web" => (
            "node_modules/\ndist/\n",
            vec![
                ("index.html", "<!doctype html>\n<html lang=\"en\">\n  <head>\n    <meta charset=\"utf-8\" />\n    <meta name=\"viewport\" content=\"width=device-width, initial-scale=1\" />\n    <title>{name}</title>\n    <link rel=\"stylesheet\" href=\"style.css\" />\n  </head>\n  <body>\n    <h1>{name}</h1>\n    <script src=\"main.js\"></script>\n  </body>\n</html>\n"),
                ("style.css", "body {\n  font-family: system-ui, sans-serif;\n  margin: 4rem auto;\n  max-width: 40rem;\n}\n"),
                ("main.js", "console.log(\"Hello from {name}\");\n"),
            ],
        ),
        "java" => (
            "*.class\nout/\nbuild/\n",
            vec![("Main.java", "public class Main {\n    public static void main(String[] args) {\n        System.out.println(\"Hello from {name}\");\n    }\n}\n")],
        ),
        "c" => (
            "*.o\nmain\n",
            vec![
                ("main.c", "#include <stdio.h>\n\nint main(void) {\n    printf(\"Hello from {name}\\n\");\n    return 0;\n}\n"),
                ("Makefile", "CC = cc\nCFLAGS = -Wall -Wextra -g\n\nmain: main.c\n\t$(CC) $(CFLAGS) -o main main.c\n\nclean:\n\trm -f main\n"),
            ],
        ),
        "rust" => (
            "target/\n",
            vec![
                ("Cargo.toml", "[package]\nname = \"{crate}\"\nversion = \"0.1.0\"\nedition = \"2021\"\n\n[dependencies]\n"),
                ("src/main.rs", "fn main() {\n    println!(\"Hello from {name}\");\n}\n"),
            ],
        ),
        "latex" => (
            "*.aux\n*.log\n*.out\n*.toc\n*.bbl\n*.blg\n*.synctex.gz\n",
            vec![("main.tex", "\\documentclass{article}\n\\title{{name}}\n\\author{}\n\\begin{document}\n\\maketitle\n\n\\section{Introduction}\n\n\\end{document}\n")],
        ),
        _ => return None,
    })
}

/// Start a Git repository in `dir` with the branch `main`.
pub fn init_repository(dir: &Path) -> Result<(), AetherError> {
    let mut options = git2::RepositoryInitOptions::new();
    options.initial_head("main");
    git2::Repository::init_opts(dir, &options)
        .map(|_| ())
        .map_err(|e| AetherError::Message(format!("Git could not start here: {}", e.message())))
}

/// Create `parent/name` with starter files and an empty Git repository.
/// Nothing that exists is touched.
pub fn create_project(parent: &Path, name: &str, template: &str) -> Result<PathBuf, AetherError> {
    let name = name.trim();
    let valid = !name.is_empty()
        && name.chars().count() <= 100
        && !name.starts_with(['.', '-'])
        && !name.chars().any(|c| {
            c.is_control()
                || matches!(
                    c,
                    '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|' | '{' | '}'
                )
        });
    if !valid {
        return Err(AetherError::Message(
            "Choose a name without slashes or special characters.".into(),
        ));
    }
    let (ignored, files) = starter_files(template).ok_or_else(|| {
        AetherError::InvalidInput(format!("unknown project template: {template:?}"))
    })?;
    let dir = parent.join(name);
    if dir.exists() {
        return Err(AetherError::Message(format!(
            "There is already a folder “{name}”."
        )));
    }
    // Cargo allows letters, digits, `-` and `_`, starting with a letter.
    let mut package: String = name
        .to_lowercase()
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() { c } else { '-' })
        .collect();
    if !package.starts_with(|c: char| c.is_ascii_alphabetic()) {
        package.insert_str(0, "app-");
    }
    let fill = |text: &str| text.replace("{crate}", &package).replace("{name}", name);
    std::fs::create_dir(&dir)?;
    std::fs::write(dir.join("README.md"), format!("# {name}\n"))?;
    std::fs::write(dir.join(".gitignore"), format!("{ignored}.DS_Store\n"))?;
    for (file, content) in files {
        let path = dir.join(file);
        if let Some(folder) = path.parent() {
            std::fs::create_dir_all(folder)?;
        }
        std::fs::write(path, fill(content))?;
    }
    init_repository(&dir)?;
    Ok(dir)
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

    #[test]
    fn starts_projects_that_are_ready_to_work_in() {
        let root = tempfile::tempdir().expect("tempdir");
        for template in ["empty", "python", "web", "java", "c", "rust", "latex"] {
            let name = format!("My {template}");
            let dir = create_project(root.path(), &name, template).expect(template);
            assert!(dir.join(".git").is_dir() && dir.join(".gitignore").is_file());
            let readme = std::fs::read_to_string(dir.join("README.md")).expect("readme");
            assert_eq!(readme, format!("# {name}\n"));
        }
        let read = |path: &str| std::fs::read_to_string(root.path().join(path)).expect(path);
        assert!(read("My rust/Cargo.toml").contains("name = \"my-rust\""));
        assert!(read("My python/main.py").contains("Hello from My python"));
        assert!(read("My latex/main.tex").contains("\\title{My latex}"));
        assert_eq!(detect_language(&root.path().join("My java")), "java");
    }

    #[test]
    fn refuses_names_that_exist_or_leave_the_folder() {
        let root = tempfile::tempdir().expect("tempdir");
        folder(root.path(), "taken", &["mine.txt"]);
        for name in ["taken", "", "../out", ".git", "-rf", "a/b", "a:b", "{name}"] {
            assert!(
                create_project(root.path(), name, "empty").is_err(),
                "{name:?}"
            );
        }
        assert!(create_project(root.path(), "ok", "cobol").is_err());
        assert!(!root.path().join("ok").exists());
        assert!(root.path().join("taken/mine.txt").exists());
    }
}
