use crate::engine::fs_guard::UiPath as _;
use std::fs;
use std::path::PathBuf;

use chrono::TimeZone;
use tempfile::TempDir;

use super::*;

struct Fixture {
    _config: TempDir,
    _dir: TempDir,
    root: PathBuf,
    vault: VaultReader,
}

impl Fixture {
    fn new(files: &[(&str, &str)]) -> Self {
        let config = tempfile::tempdir().unwrap();
        let dir = tempfile::tempdir().unwrap();
        let root = crate::engine::fs_guard::canonicalize(dir.path()).unwrap();
        let vault = VaultReader::new(config.path()).unwrap();
        vault.set_vault_path(root.to_str().unwrap()).unwrap();
        let f = Self {
            _config: config,
            _dir: dir,
            root,
            vault,
        };
        for (rel, content) in files {
            f.write(rel, content);
        }
        f
    }

    fn write(&self, rel: &str, content: &str) {
        let path = self.root.join(rel);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, content).unwrap();
    }

    fn read(&self, rel: &str) -> String {
        fs::read_to_string(self.root.join(rel)).unwrap_or_else(|e| panic!("{rel}: {e}"))
    }

    fn has(&self, rel: &str) -> bool {
        self.root.join(rel).exists()
    }

    fn rename(&self, rel: &str, name: &str) -> FileChange {
        rename(&self.vault, rel, name).unwrap()
    }

    fn move_to(&self, rel: &str, folder: &str) -> FileChange {
        move_to(&self.vault, rel, folder).unwrap()
    }

    fn abs(&self, rel: &str) -> String {
        self.root.join(rel).ui()
    }
}

#[test]
fn rename_rewrites_every_wikilink_form_and_keeps_the_rest() {
    let body = "[[Old]] [[old|The alias]] [[Old#A heading]] [[Old^abc]] [[Old#^abc|x]]\n\
                ![[Old]] ![[Old#part]] [[ Old ]] [[Old.md]] [[notes/Old]]\n\
                | [[Old\\|in table]] |\n\
                [[Older]] [[Other]] [[#Old]] \\[[Old]] Old\n";
    let f = Fixture::new(&[("notes/Old.md", "self: [[Old#x]]\n"), ("index.md", body)]);
    let change = f.rename("notes/Old.md", "Neu Über 🚀");
    assert_eq!(
        f.read("index.md"),
        "[[Neu Über 🚀]] [[Neu Über 🚀|The alias]] [[Neu Über 🚀#A heading]] [[Neu Über 🚀^abc]] [[Neu Über 🚀#^abc|x]]\n\
         ![[Neu Über 🚀]] ![[Neu Über 🚀#part]] [[ Neu Über 🚀 ]] [[Neu Über 🚀.md]] [[notes/Neu Über 🚀]]\n\
         | [[Neu Über 🚀\\|in table]] |\n\
         [[Older]] [[Other]] [[#Old]] \\[[Old]] Old\n"
    );
    // The renamed note links to itself.
    assert_eq!(f.read("notes/Neu Über 🚀.md"), "self: [[Neu Über 🚀#x]]\n");
    assert_eq!(change.updated_links, 12);
    assert_eq!(change.updated_notes.len(), 2);
    assert_eq!(change.to, f.abs("notes/Neu Über 🚀.md"));
    assert_eq!(
        change.moved,
        vec![PathChange {
            from: f.abs("notes/Old.md"),
            to: f.abs("notes/Neu Über 🚀.md")
        }]
    );
    assert!(!f.has("notes/Old.md"));
}

#[test]
fn code_and_front_matter_stay_byte_identical_with_crlf_and_bom() {
    let body = "\u{feff}---\r\nrelated: \"[[Old]]\"\r\n---\r\n\
                `[[Old]]` and ``a ` [[Old]]`` but [[Old]]\r\n\
                ```md\r\n[[Old]] [x](Old.md)\r\n```\r\n\
                ~~~~\r\n~~~\r\n[[Old]]\r\n~~~~\r\n\
                > ```\r\n> [[Old]]\r\n> ```\r\n\
                - item\r\n  ```\r\n  [[Old]]\r\n  ```\r\n\
                a ` lonely tick\r\n\r\n[[Old]] ` end";
    let f = Fixture::new(&[("Old.md", ""), ("n.md", body)]);
    let change = f.rename("Old.md", "New");
    let expected = body
        .replace("but [[Old]]", "but [[New]]")
        .replace("\r\n\r\n[[Old]] `", "\r\n\r\n[[New]] `");
    assert_eq!(f.read("n.md"), expected);
    assert_eq!(change.updated_links, 2);
}

#[test]
fn markdown_links_follow_including_encoding() {
    let f = Fixture::new(&[
        ("folder/Old Note.md", ""),
        (
            "index.md",
            "[a](folder/Old%20Note.md) [b](<folder/Old Note.md> \"t\") [c](folder/Old%20Note.md#h)\n\
             [d](folder/Old%20Note) [e](https://x.de/folder/Old%20Note.md) [f](folder/Other.md)\n\
             [ref]: folder/Old%20Note.md\n",
        ),
        ("folder/sib.md", "[g](./Old%20Note.md) [h](Old%20Note.md)\n"),
    ]);
    f.rename("folder/Old Note.md", "Grüße (neu)");
    assert_eq!(
        f.read("index.md"),
        "[a](folder/Grüße%20%28neu%29.md) [b](<folder/Grüße (neu).md> \"t\") [c](folder/Grüße%20%28neu%29.md#h)\n\
         [d](folder/Grüße%20%28neu%29) [e](https://x.de/folder/Old%20Note.md) [f](folder/Other.md)\n\
         [ref]: folder/Grüße%20%28neu%29.md\n"
    );
    assert_eq!(
        f.read("folder/sib.md"),
        "[g](./Grüße%20%28neu%29.md) [h](Grüße%20%28neu%29.md)\n"
    );
}

#[test]
fn links_to_an_equally_named_note_elsewhere_are_left_alone() {
    let f = Fixture::new(&[
        ("Plan.md", "root"),
        ("work/deep/Plan.md", "deep"),
        ("index.md", "[[Plan]] [[deep/Plan]] [[work/deep/Plan|w]]\n"),
    ]);
    let change = f.rename("work/deep/Plan.md", "Roadmap");
    assert_eq!(
        f.read("index.md"),
        "[[Plan]] [[deep/Roadmap]] [[work/deep/Roadmap|w]]\n"
    );
    assert_eq!(change.updated_links, 2);

    // And the other way round: the shallow one is renamed.
    let f = Fixture::new(&[
        ("Plan.md", "root"),
        ("work/Plan.md", "deep"),
        ("index.md", "[[Plan]] [[work/Plan]]\n"),
    ]);
    f.rename("Plan.md", "Master");
    assert_eq!(f.read("index.md"), "[[Master]] [[work/Plan]]\n");
}

#[test]
fn a_new_name_never_hijacks_links_to_another_note() {
    let f = Fixture::new(&[
        ("a/Topic.md", ""),
        ("Draft.md", ""),
        ("index.md", "[[Topic]] [[Draft]]\n"),
    ]);
    f.rename("Draft.md", "Topic");
    assert_eq!(f.read("index.md"), "[[a/Topic]] [[Topic]]\n");

    let f = Fixture::new(&[
        ("a/Topic.md", ""),
        ("b/Draft.md", ""),
        ("index.md", "[[Topic]] [[Draft]]\n"),
    ]);
    f.rename("b/Draft.md", "Topic");
    assert_eq!(f.read("index.md"), "[[a/Topic]] [[b/Topic]]\n");
}

#[test]
fn moving_a_note_keeps_its_own_relative_links_working() {
    let f = Fixture::new(&[
        (
            "a/n.md",
            "![i](img.png) [s](sib.md) [[sib]] ![[img.png]] ![p](pic.png)\n",
        ),
        ("a/sib.md", "[n](n.md)\n"),
        ("a/img.png", "x"),
        ("attachments/pic.png", "x"),
        ("b/c/keep.md", ""),
    ]);
    let change = f.move_to("a/n.md", "b/c");
    assert_eq!(
        f.read("b/c/n.md"),
        "![i](../../a/img.png) [s](../../a/sib.md) [[sib]] ![[a/img.png]] ![p](pic.png)\n"
    );
    assert_eq!(f.read("a/sib.md"), "[n](../b/c/n.md)\n");
    assert_eq!(change.updated_links, 4);
}

#[test]
fn folder_rename_changes_path_style_links_only() {
    let f = Fixture::new(&[
        ("Alt/One.md", "[[Two]] [[Alt/Two]] [t](Two.md) ![](img/a.png)\n"),
        ("Alt/Two.md", ""),
        ("Alt/img/a.png", "x"),
        (
            "index.md",
            "[[One]] [[Alt/One|o]] [x](Alt/Two.md) ![[Alt/img/a.png]] ![](Alt/img/a.png) `[[Alt/One]]`\n",
        ),
    ]);
    let change = f.rename("Alt", "Neu");
    assert_eq!(
        f.read("index.md"),
        "[[One]] [[Neu/One|o]] [x](Neu/Two.md) ![[Neu/img/a.png]] ![](Neu/img/a.png) `[[Alt/One]]`\n"
    );
    assert_eq!(
        f.read("Neu/One.md"),
        "[[Two]] [[Neu/Two]] [t](Two.md) ![](img/a.png)\n"
    );
    assert_eq!(change.updated_links, 5);
    assert_eq!(change.moved.len(), 2);
    assert!(!f.has("Alt"));
}

#[test]
fn case_only_renames_work_and_update_links() {
    let f = Fixture::new(&[("note.md", "n"), ("i.md", "[[note]] [x](note.md)\n")]);
    f.rename("note.md", "Note");
    let names: Vec<String> = fs::read_dir(&f.root)
        .unwrap()
        .map(|e| e.unwrap().file_name().into_string().unwrap())
        .collect();
    assert!(names.contains(&"Note.md".to_owned()), "{names:?}");
    assert!(!names.contains(&"note.md".to_owned()));
    // Links resolve case-insensitively, so their text stays.
    assert_eq!(f.read("i.md"), "[[note]] [x](note.md)\n");
}

#[test]
fn collisions_bad_names_and_escapes_are_refused_without_changes() {
    let f = Fixture::new(&[
        ("a.md", "A"),
        ("B.md", "B"),
        ("dir/a.md", "other"),
        (".obsidian/x.md", ""),
        ("pic.png", ""),
        ("i.md", "[[a]]"),
    ]);
    let err = rename(&f.vault, "a.md", "b").unwrap_err().to_string();
    assert!(err.contains("\"B.md\" already exists"), "{err}");
    assert!(move_to(&f.vault, "a.md", "dir").is_err());
    for bad in [
        "", "  ", "x/y", "x\\y", "a:b", "a*", "a?", "a\"", "a<", "a>", "a|", ".hid", "end.",
        "end ", "CON", "com1", "Nul.txt", "a[1]", "a#b",
    ] {
        assert!(rename(&f.vault, "a.md", bad).is_err(), "{bad:?}");
    }
    assert!(validate_name("Console").is_ok());
    for path in ["../x.md", ".obsidian/x.md", "pic.png", "missing.md", ""] {
        assert!(rename(&f.vault, path, "z").is_err(), "{path}");
    }
    assert!(move_to(&f.vault, "a.md", "../..").is_err());
    assert!(move_to(&f.vault, "a.md", ".obsidian").is_err());
    assert!(move_to(&f.vault, "dir", "dir").is_err());
    assert_eq!((f.read("a.md"), f.read("B.md")), ("A".into(), "B".into()));
    assert_eq!(f.read("i.md"), "[[a]]");
}

#[cfg(unix)]
#[test]
fn symlinks_are_not_followed_out_of_the_vault() {
    let outside = tempfile::tempdir().unwrap();
    fs::write(outside.path().join("o.md"), "[[a]]").unwrap();
    let f = Fixture::new(&[("a.md", "")]);
    std::os::unix::fs::symlink(outside.path(), f.root.join("out")).unwrap();
    std::os::unix::fs::symlink(outside.path().join("o.md"), f.root.join("link.md")).unwrap();
    assert!(rename(&f.vault, "out/o.md", "z").is_err());
    assert!(rename(&f.vault, "link.md", "z").is_err());
    assert!(move_to(&f.vault, "a.md", "out").is_err());
    let change = f.rename("a.md", "b");
    assert_eq!(
        fs::read_to_string(outside.path().join("o.md")).unwrap(),
        "[[a]]"
    );
    assert_eq!(change.skipped_notes, vec![f.abs("link.md")]);

    std::os::unix::fs::symlink(outside.path(), f.root.join(".trash")).unwrap();
    assert!(trash(&f.vault, "b.md", chrono::Local::now()).is_err());
    assert!(empty_trash(&f.vault).is_err());
    assert!(outside.path().join("o.md").exists());
}

#[test]
fn unreadable_notes_are_reported_and_untouched() {
    let f = Fixture::new(&[("a.md", "")]);
    fs::write(
        f.root.join("latin1.md"),
        [b'[', b'[', b'a', b']', b']', 0xfc],
    )
    .unwrap();
    let change = f.rename("a.md", "b");
    assert_eq!(change.skipped_notes, vec![f.abs("latin1.md")]);
    assert_eq!(fs::read(f.root.join("latin1.md")).unwrap()[5], 0xfc);
}

#[test]
fn duplicate_and_folders() {
    let f = Fixture::new(&[("d/n.md", "\u{feff}a\r\n")]);
    assert_eq!(duplicate(&f.vault, "d/n.md").unwrap(), f.abs("d/n copy.md"));
    assert_eq!(
        duplicate(&f.vault, "d/n.md").unwrap(),
        f.abs("d/n copy 2.md")
    );
    assert_eq!(f.read("d/n copy 2.md"), "\u{feff}a\r\n");
    assert!(duplicate(&f.vault, "d").is_err());

    assert_eq!(create_folder(&f.vault, "D/Neu/Tief").unwrap(), "d/Neu/Tief");
    assert!(create_folder(&f.vault, "d/neu").is_err());
    assert!(create_folder(&f.vault, "../x").is_err());
    assert!(create_folder(&f.vault, ".git").is_err());
    fs::create_dir_all(f.root.join(".obsidian/plugins")).unwrap();
    assert_eq!(
        list_folders(&f.vault).unwrap(),
        vec!["d", "d/Neu", "d/Neu/Tief"]
    );
}

#[test]
fn trash_and_restore_notes_and_folders() {
    let f = Fixture::new(&[("p/q/n.md", "n"), ("p/q/m.md", "m")]);
    let now = chrono::Local.with_ymd_and_hms(2026, 3, 4, 5, 6, 7).unwrap();
    let one = trash(&f.vault, "p/q/n.md", now).unwrap();
    assert_eq!(one.trash_name, "20260304-050607-n.md");
    let folder = trash(&f.vault, "p", now).unwrap();
    assert!(folder.is_folder);
    assert_eq!(folder.notes, vec![f.abs("p/q/m.md")]);
    assert!(!f.has("p"));

    let list = list_trash(&f.vault).unwrap();
    assert_eq!(list.len(), 2);
    let n = list
        .iter()
        .find(|e| e.trash_name == one.trash_name)
        .unwrap();
    assert_eq!(
        (n.name.as_str(), n.original_path.as_str()),
        ("n.md", "p/q/n.md")
    );

    // The folder of the note is recreated; then the folder itself collides.
    assert_eq!(
        restore(&f.vault, &one.trash_name).unwrap().path,
        f.abs("p/q/n.md")
    );
    let err = restore(&f.vault, &folder.trash_name)
        .unwrap_err()
        .to_string();
    assert!(err.contains("already exists"), "{err}");
    assert!(f.has(&format!(".trash/{}", folder.trash_name)));
    fs::remove_dir_all(f.root.join("p")).unwrap();
    restore(&f.vault, &folder.trash_name).unwrap();
    assert_eq!(f.read("p/q/m.md"), "m");
    assert!(list_trash(&f.vault).unwrap().is_empty());
}

#[test]
fn entries_without_manifest_are_listed_and_restored_to_the_root() {
    // As earlier versions wrote them.
    let f = Fixture::new(&[
        (".trash/20250102-030405-2024-01-01.md", "daily"),
        (".trash/20250102-030405-dup.md", "one"),
        (".trash/20250102-030405-2-dup.md", "two"),
    ]);
    let mut names: Vec<String> = list_trash(&f.vault)
        .unwrap()
        .into_iter()
        .map(|e| {
            assert!(e.trashed_at.unwrap().starts_with("2025-01-02T03:04:05"));
            e.original_path
        })
        .collect();
    names.sort();
    assert_eq!(names, vec!["2024-01-01.md", "dup.md", "dup.md"]);
    restore(&f.vault, "20250102-030405-2024-01-01.md").unwrap();
    assert_eq!(f.read("2024-01-01.md"), "daily");
}

#[test]
fn empty_trash_deletes_only_inside_the_trash() {
    let f = Fixture::new(&[("d/n.md", "n"), ("keep.md", "k"), (".trash/.hidden", "")]);
    trash(&f.vault, "d", chrono::Local::now()).unwrap();
    for bad in ["..", "../keep.md", ".aether-manifest.json", ""] {
        assert!(restore(&f.vault, bad).is_err(), "{bad}");
    }
    assert_eq!(empty_trash(&f.vault).unwrap(), 1);
    assert!(list_trash(&f.vault).unwrap().is_empty());
    assert_eq!(fs::read_dir(f.root.join(".trash")).unwrap().count(), 0);
    assert_eq!(f.read("keep.md"), "k");
}

#[test]
fn a_note_moves_to_a_new_folder_and_name_with_its_links() {
    let f = Fixture::new(&[
        ("Idea.md", "content"),
        ("Hub.md", "See [[Idea]] and [[Idea#Part|this]]."),
    ]);
    let change = move_note(
        &f.vault,
        &f.root.join("Idea.md"),
        &f.root.join("deep/nested/Idea v2.md"),
    )
    .unwrap();
    assert_eq!(change.to, f.abs("deep/nested/Idea v2.md"));
    assert_eq!(change.updated_links, 2);
    assert_eq!(f.read("deep/nested/Idea v2.md"), "content");
    assert_eq!(
        f.read("Hub.md"),
        "See [[Idea v2]] and [[Idea v2#Part|this]]."
    );

    for bad in ["../out.md", ".hidden/x.md", "x.txt", "Hub.md"] {
        assert!(
            move_note(
                &f.vault,
                &f.root.join("deep/nested/Idea v2.md"),
                &f.root.join(bad)
            )
            .is_err(),
            "{bad}"
        );
    }
    assert!(f.has("deep/nested/Idea v2.md"));
}
