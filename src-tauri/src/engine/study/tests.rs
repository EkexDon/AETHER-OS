use super::*;

fn at(s: &str) -> DateTime<FixedOffset> {
    DateTime::parse_from_rfc3339(s).unwrap()
}

fn later(now: DateTime<FixedOffset>, days: i64) -> DateTime<FixedOffset> {
    now + Duration::days(days)
}

const NOW: &str = "2026-03-10T12:00:00+01:00";

struct Setup {
    dir: tempfile::TempDir,
    vault: VaultReader,
    engine: StudyEngine,
}

impl Setup {
    fn new(notes: &[(&str, &str)]) -> Self {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("vault");
        std::fs::create_dir_all(&root).unwrap();
        for (name, text) in notes {
            std::fs::write(root.join(name), text).unwrap();
        }
        let vault = VaultReader::new(&dir.path().join("config")).unwrap();
        vault.set_vault_path(root.to_str().unwrap()).unwrap();
        let engine = StudyEngine::new(&dir.path().join("study")).unwrap();
        Self { dir, vault, engine }
    }

    fn root(&self) -> PathBuf {
        self.dir.path().join("vault")
    }

    fn queue(&self, now: DateTime<FixedOffset>) -> StudyQueue {
        self.engine.queue(&self.vault, None, now).unwrap()
    }

    fn rate(&self, id: &str, r: Rating, now: DateTime<FixedOffset>) -> CardState {
        self.engine.rate(&self.vault, id, r, now).unwrap()
    }

    fn reopen(&self) -> StudyEngine {
        StudyEngine::new(&self.dir.path().join("study")).unwrap()
    }
}

#[test]
fn study_day_rolls_over_at_four() {
    let d = |s| study_day(at(s)).to_string();
    assert_eq!(d("2026-03-10T03:59:00+01:00"), "2026-03-09");
    assert_eq!(d("2026-03-10T04:00:00+01:00"), "2026-03-10");
}

#[test]
fn learning_steps_then_review() {
    let s = StudySettings::default();
    let now = at(NOW);
    let new = CardState::default();
    let i = preview(&new, &s, now);
    assert_eq!((i.again, i.hard, i.good), (60, 330, 600));
    assert!(i.easy >= 86_400);
    let first = schedule(&new, Rating::Good, &s, now);
    assert_eq!((first.phase, first.step), (Phase::Learning, 1));
    let second = schedule(&first, Rating::Good, &s, now);
    assert_eq!(second.phase, Phase::Review);
    assert!(second.due_day.unwrap() > study_day(now));
}

#[test]
fn review_buttons_are_ordered_and_again_relearns() {
    let s = StudySettings::default();
    let now = at(NOW);
    let mut state = schedule(&CardState::default(), Rating::Easy, &s, now);
    let mut when = now;
    for _ in 0..4 {
        when = later(when, (state.due_day.unwrap() - study_day(when)).num_days());
        let i = preview(&state, &s, when);
        assert!(
            i.again < i.hard && i.hard < i.good && i.good < i.easy,
            "{i:?}"
        );
        assert_eq!(i.again, 600);
        state = schedule(&state, Rating::Good, &s, when);
    }
    let lapsed = schedule(&state, Rating::Again, &s, later(when, 400));
    assert_eq!((lapsed.phase, lapsed.lapses), (Phase::Relearning, 1));
    assert_eq!(
        schedule(&lapsed, Rating::Good, &s, later(when, 400)).phase,
        Phase::Review
    );
}

#[test]
fn rate_undo_and_persistence() {
    let t = Setup::new(&[("A.md", "q1 :: a\n\nq2 :: a")]);
    let now = at(NOW);
    let first = t.queue(now).cards[0].id.clone();
    t.rate(&first, Rating::Easy, now);
    assert_eq!(t.queue(now).cards.len(), 1);
    let o = t.engine.overview(&t.vault, now).unwrap();
    assert_eq!((o.reviews_today, o.streak, o.total_due), (1, 1, 1));
    assert_eq!(t.reopen().overview(&t.vault, now).unwrap().reviews_today, 1);

    assert_eq!(t.engine.undo(now).unwrap(), Some(first.clone()));
    assert_eq!(t.engine.undo(now).unwrap(), None);
    assert_eq!(t.queue(now).cards.len(), 2);
    assert_eq!(t.reopen().overview(&t.vault, now).unwrap().reviews_today, 0);
}

#[test]
fn again_card_comes_back_after_others_then_learns_ahead() {
    let t = Setup::new(&[("A.md", "q1 :: a\n\nq2 :: a")]);
    let now = at(NOW);
    let first = t.queue(now).cards[0].id.clone();
    t.rate(&first, Rating::Again, now);
    let q = t.queue(now);
    assert_ne!(q.cards[0].id, first);
    assert_eq!(q.cards[1].id, first);
}

#[test]
fn daily_limits_and_suspend() {
    let t = Setup::new(&[("A.md", "q1 :: a\n\nq2 :: a\n\nq3 :: a")]);
    let now = at(NOW);
    t.engine
        .set_settings(StudySettings {
            new_per_day: 2,
            ..StudySettings::default()
        })
        .unwrap();
    assert_eq!(t.queue(now).cards.len(), 2);
    let id = t.queue(now).cards[0].id.clone();
    t.rate(&id, Rating::Easy, now);
    assert_eq!(t.queue(now).cards.len(), 1);
    // The next day the limit is fresh.
    assert_eq!(t.queue(later(now, 1)).cards.len(), 2);
    let other = t.queue(now).cards[0].id.clone();
    t.engine.set_suspended(&other, true).unwrap();
    assert!(t.queue(now).cards.iter().all(|c| c.id != other));
    let o = t.engine.overview(&t.vault, now).unwrap();
    assert_eq!(o.decks[0].suspended, 1);
    t.engine.set_suspended(&other, false).unwrap();
    assert!(t.queue(now).cards.iter().any(|c| c.id == other));
}

#[test]
fn progress_survives_rename_move_and_answer_edits() {
    let t = Setup::new(&[("A.md", "q :: old")]);
    let now = at(NOW);
    let id = t.queue(now).cards[0].id.clone();
    t.rate(&id, Rating::Easy, now);
    std::fs::remove_file(t.root().join("A.md")).unwrap();
    std::fs::create_dir(t.root().join("sub")).unwrap();
    std::fs::write(
        t.root().join("sub/B.md"),
        "# Title\n\ntext\n\nq :: new answer",
    )
    .unwrap();
    let cards = t.engine.browse(&t.vault, None, now).unwrap();
    assert_eq!((cards[0].id.clone(), cards[0].reps), (id, 1));
}

#[test]
fn duplicates_are_deterministic() {
    let t = Setup::new(&[("B.md", "q :: 2"), ("A.md", "q :: 1\n\nq :: 1b")]);
    let cards = t.engine.browse(&t.vault, None, at(NOW)).unwrap();
    let ids: Vec<&str> = cards.iter().map(|c| c.id.as_str()).collect();
    assert_eq!(ids[1], format!("{}-2", ids[0]));
    assert_eq!(ids[2], format!("{}-3", ids[0]));
    assert_eq!(cards[2].note_name, "B");
}

#[test]
fn corrupt_files_are_tolerated() {
    let t = Setup::new(&[("A.md", "q1 :: a\n\nq2 :: a")]);
    let now = at(NOW);
    let ids: Vec<String> = t.queue(now).cards.iter().map(|c| c.id.clone()).collect();
    t.rate(&ids[0], Rating::Easy, now);
    let log = t.dir.path().join("study/reviews.jsonl");
    let mut text = std::fs::read_to_string(&log).unwrap();
    text.push_str("garbage\n{\"type\":\"review\",");
    std::fs::write(&log, text).unwrap();
    std::fs::write(t.dir.path().join("study/states.json"), "{not json").unwrap();
    let engine = t.reopen();
    // States are rebuilt from the log, the damaged file is kept.
    assert_eq!(engine.queue(&t.vault, None, now).unwrap().cards.len(), 1);
    assert!(std::fs::read_dir(t.dir.path().join("study"))
        .unwrap()
        .any(|e| e
            .unwrap()
            .file_name()
            .to_string_lossy()
            .starts_with("states.corrupt-")));
    // Appending after a torn line keeps the new entry.
    engine.rate(&t.vault, &ids[1], Rating::Easy, now).unwrap();
    assert_eq!(t.reopen().overview(&t.vault, now).unwrap().reviews_today, 2);
}

#[test]
fn settings_are_validated() {
    let t = Setup::new(&[]);
    for retention in [0.5, 0.99, f64::NAN] {
        assert!(t
            .engine
            .set_settings(StudySettings {
                retention,
                ..StudySettings::default()
            })
            .is_err());
    }
}

fn card(front: &str, back: &str) -> NewCard {
    NewCard {
        front: front.into(),
        back: back.into(),
    }
}

#[test]
fn adds_to_default_note_and_under_heading() {
    let t = Setup::new(&[(
        "N.md",
        "# N\n\n## Flashcards\n\nold :: 1\n\n## After\ntext\n",
    )]);
    let added = t
        .engine
        .add_cards(&t.vault, None, &[card("Ü?", "ja 🎉")])
        .unwrap();
    assert!(added.note_path.ends_with("Flashcards.md"));
    t.engine
        .add_cards(&t.vault, None, &[card("two", "a\n\nb")])
        .unwrap();
    let text = std::fs::read_to_string(t.root().join("Flashcards.md")).unwrap();
    assert_eq!(
        text,
        "# Flashcards\n\n#flashcards\n\nÜ? :: ja 🎉\n\ntwo\n?\na\nb\n"
    );

    t.engine
        .add_cards(&t.vault, Some("N.md"), &[card("new", "2")])
        .unwrap();
    let text = std::fs::read_to_string(t.root().join("N.md")).unwrap();
    assert_eq!(
        text,
        "# N\n\n## Flashcards\n\nold :: 1\n\nnew :: 2\n\n## After\ntext\n"
    );
}

#[test]
fn refuses_unsafe_or_useless_writes() {
    let t = Setup::new(&[
        ("Off.md", "---\nstudy: false\n---\n"),
        ("Open.md", "```\ncode\n"),
    ]);
    std::fs::write(t.dir.path().join("outside.md"), "x").unwrap();
    let add = |path: &str| t.engine.add_cards(&t.vault, Some(path), &[card("q", "a")]);
    for path in ["../outside.md", "Off.md", "Open.md", "missing.md"] {
        assert!(add(path).is_err(), "{path}");
    }
    #[cfg(unix)]
    {
        std::os::unix::fs::symlink(
            t.dir.path().join("outside.md"),
            t.root().join("Flashcards.md"),
        )
        .unwrap();
        assert!(t
            .engine
            .add_cards(&t.vault, None, &[card("q", "a")])
            .is_err());
    }
    assert!(t
        .engine
        .add_cards(&t.vault, None, &[card(" ", "a")])
        .is_err());
    assert_eq!(
        std::fs::read_to_string(t.dir.path().join("outside.md")).unwrap(),
        "x"
    );
    assert_eq!(
        std::fs::read_to_string(t.root().join("Open.md")).unwrap(),
        "```\ncode\n"
    );
}
