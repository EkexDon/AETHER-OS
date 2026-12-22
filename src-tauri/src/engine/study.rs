//! Study: flashcards that live in the user's Markdown notes, scheduled with
//! FSRS-5 spaced repetition.
//!
//! The notes are the source of truth for card *content*; this engine only
//! keeps progress, in the app data folder `study/`:
//!
//! * `states.json` — scheduling state per card id (written atomically)
//! * `reviews.jsonl` — append-only review log (ratings and undos)
//! * `settings.json` — daily limits, retention, learning steps
//!
//! Cards are identified by a hash of their question, so progress survives
//! moving, renaming and editing notes. A study day starts at 04:00 local time.

pub mod fsrs;
pub mod parser;

use std::collections::{BTreeMap, HashMap, HashSet};
use std::io::{Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard};
use std::time::SystemTime;

use chrono::{DateTime, Duration, FixedOffset, NaiveDate};
use serde::{Deserialize, Serialize};

use crate::engine::error::AetherError;
use crate::engine::intel::approvals::resolve_existing_note;
use crate::engine::sync::folder_sync::write_atomic;
use crate::engine::vault_reader::VaultReader;
use fsrs::{Memory, Rating};
use parser::{CardKind, ParsedCard};

/// Hour of the day at which "tomorrow" begins.
const ROLLOVER_HOUR: i64 = 4;
/// Learning cards due within this window are shown early when nothing else
/// is left.
const LEARN_AHEAD_SECS: i64 = 20 * 60;
/// Larger notes are not scanned for cards.
const MAX_NOTE_BYTES: u64 = 2 * 1024 * 1024;
const MAX_QUEUE: usize = 500;
const HEATMAP_DAYS: i64 = 84;
const FORECAST_DAYS: i64 = 7;
/// Note that receives cards added without a target note.
pub const DEFAULT_NOTE: &str = "Flashcards.md";
const HEADING: &str = "## Flashcards";

fn json<T>(result: serde_json::Result<T>) -> Result<T, AetherError> {
    result.map_err(|e| AetherError::InvalidInput(format!("study data could not be encoded: {e}")))
}

fn invalid(msg: impl Into<String>) -> AetherError {
    AetherError::InvalidInput(msg.into())
}

/// The study day `now` belongs to.
pub fn study_day(now: DateTime<FixedOffset>) -> NaiveDate {
    (now.naive_local() - Duration::hours(ROLLOVER_HOUR)).date()
}

/// Where a card is in its life.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Phase {
    /// Never rated.
    #[default]
    New,
    /// Going through the learning steps.
    Learning,
    /// Scheduled in days.
    Review,
    /// Lapsed; going through the relearning steps.
    Relearning,
}

/// Progress of one card.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct CardState {
    /// Life-cycle phase.
    pub phase: Phase,
    /// Index into the (re)learning steps.
    pub step: u32,
    /// FSRS memory state, absent until the first rating.
    pub memory: Option<Memory>,
    /// Number of ratings.
    pub reps: u32,
    /// Times a review card was forgotten.
    pub lapses: u32,
    /// Due time (unix seconds).
    pub due: i64,
    /// Study day on which the card is due.
    pub due_day: Option<NaiveDate>,
    /// Study day of the last rating.
    pub last_day: Option<NaiveDate>,
    /// Excluded from study until unsuspended.
    pub suspended: bool,
}

/// User settings of the Study workspace.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct StudySettings {
    /// New cards introduced per day.
    pub new_per_day: u32,
    /// Reviews shown per day.
    pub reviews_per_day: u32,
    /// Desired recall probability (0.80–0.97).
    pub retention: f64,
    /// Learning steps for new cards, minutes.
    pub learning_steps: Vec<u32>,
    /// Steps for forgotten cards, minutes.
    pub relearning_steps: Vec<u32>,
}

impl Default for StudySettings {
    fn default() -> Self {
        Self {
            new_per_day: 15,
            reviews_per_day: 150,
            retention: 0.90,
            learning_steps: vec![1, 10],
            relearning_steps: vec![10],
        }
    }
}

impl StudySettings {
    /// Reject values the scheduler cannot work with.
    pub fn validated(self) -> Result<Self, AetherError> {
        if !(0.80..=0.97).contains(&self.retention) {
            return Err(invalid("retention must be between 80 % and 97 %"));
        }
        if self.new_per_day > 9999 || self.reviews_per_day > 9999 {
            return Err(invalid("daily limits must be at most 9999"));
        }
        for steps in [&self.learning_steps, &self.relearning_steps] {
            if steps.len() > 8 || steps.iter().any(|&m| m == 0 || m > 1440) {
                return Err(invalid("use up to 8 steps of 1 to 1440 minutes"));
            }
        }
        Ok(self)
    }
}

/// The state after rating `state` with `rating` at `now`.
pub fn schedule(
    state: &CardState,
    rating: Rating,
    settings: &StudySettings,
    now: DateTime<FixedOffset>,
) -> CardState {
    let today = study_day(now);
    let elapsed = state
        .last_day
        .map_or(0, |d| (today - d).num_days().max(0) as u32);
    let memory = match state.memory {
        Some(m) => fsrs::next(m, rating, elapsed),
        None => fsrs::initial(rating),
    };
    let mut next = CardState {
        memory: Some(memory),
        reps: state.reps + 1,
        last_day: Some(today),
        ..state.clone()
    };
    let days_for = |r: Rating| {
        let m = match state.memory {
            Some(m) => fsrs::next(m, r, elapsed),
            None => fsrs::initial(r),
        };
        fsrs::interval_days(m.stability, settings.retention)
    };
    let graduate = |next: &mut CardState, days: u32| {
        let days = days.min(fsrs::MAX_INTERVAL_DAYS);
        next.phase = Phase::Review;
        next.step = 0;
        next.due = now.timestamp() + i64::from(days) * 86_400;
        next.due_day = Some(today + Duration::days(i64::from(days)));
    };
    let wait = |next: &mut CardState, phase: Phase, step: usize, secs: i64| {
        next.phase = phase;
        next.step = step as u32;
        next.due = now.timestamp() + secs;
        next.due_day = Some(study_day(now + Duration::seconds(secs)));
    };

    if state.phase == Phase::Review {
        // Keep the three passing intervals strictly ordered.
        let good = days_for(Rating::Good);
        let hard = days_for(Rating::Hard).min(good);
        let good = good.max(hard + 1);
        let easy = days_for(Rating::Easy).max(good + 1);
        match rating {
            Rating::Again => {
                next.lapses += 1;
                match settings.relearning_steps.first() {
                    Some(&m) => wait(&mut next, Phase::Relearning, 0, i64::from(m) * 60),
                    None => graduate(&mut next, days_for(Rating::Again)),
                }
            }
            Rating::Hard => graduate(&mut next, hard),
            Rating::Good => graduate(&mut next, good),
            Rating::Easy => graduate(&mut next, easy),
        }
        return next;
    }

    let (phase, steps) = if state.phase == Phase::Relearning {
        (Phase::Relearning, &settings.relearning_steps)
    } else {
        (Phase::Learning, &settings.learning_steps)
    };
    let step = (state.step as usize).min(steps.len().saturating_sub(1));
    let secs = |i: usize| i64::from(steps[i]) * 60;
    match rating {
        Rating::Again if !steps.is_empty() => wait(&mut next, phase, 0, secs(0)),
        Rating::Hard if !steps.is_empty() => {
            let delay = match (step, steps.len()) {
                (0, 1) => secs(0) * 3 / 2,
                (0, _) => (secs(0) + secs(1)) / 2,
                _ => secs(step),
            };
            wait(&mut next, phase, step, delay);
        }
        Rating::Good if step + 1 < steps.len() => wait(&mut next, phase, step + 1, secs(step + 1)),
        Rating::Easy => {
            let good = days_for(Rating::Good);
            graduate(&mut next, days_for(Rating::Easy).max(good + 1));
        }
        _ => graduate(&mut next, days_for(rating)),
    }
    next
}

/// Seconds until the card would be due for each answer button.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub struct Intervals {
    /// "Again".
    pub again: i64,
    /// "Hard".
    pub hard: i64,
    /// "Good".
    pub good: i64,
    /// "Easy".
    pub easy: i64,
}

fn preview(state: &CardState, settings: &StudySettings, now: DateTime<FixedOffset>) -> Intervals {
    let secs = |r| schedule(state, r, settings, now).due - now.timestamp();
    Intervals {
        again: secs(Rating::Again),
        hard: secs(Rating::Hard),
        good: secs(Rating::Good),
        easy: secs(Rating::Easy),
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct Review {
    ts: i64,
    day: NaiveDate,
    card: String,
    rating: Rating,
    prev: CardState,
    next: CardState,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "lowercase")]
enum LogLine {
    Review(Box<Review>),
    Undo,
}

#[derive(Default, Serialize, Deserialize)]
struct StatesFile {
    cards: BTreeMap<String, CardState>,
}

struct Data {
    states: BTreeMap<String, CardState>,
    /// Effective reviews (undone ones removed), oldest first.
    reviews: Vec<Review>,
    settings: StudySettings,
}

/// A card together with where it was found.
#[derive(Debug, Clone)]
struct Card {
    parsed: ParsedCard,
    note_path: String,
    note_name: String,
}

type NoteCache = HashMap<String, (SystemTime, u64, Vec<ParsedCard>)>;

/// A card as handed to the UI.
#[derive(Debug, Clone, Serialize)]
pub struct StudyCard {
    /// Card identity.
    pub id: String,
    /// Deck name.
    pub deck: String,
    /// Question (Markdown).
    pub front: String,
    /// Answer (Markdown).
    pub back: String,
    /// Card flavour.
    pub kind: CardKind,
    /// Absolute path of the note.
    pub note_path: String,
    /// Note name without `.md`.
    pub note_name: String,
    /// Zero-based line of the card.
    pub line: usize,
    /// Life-cycle phase.
    pub phase: Phase,
    /// Study day the card is due, when scheduled.
    pub due_day: Option<NaiveDate>,
    /// Suspended by the user.
    pub suspended: bool,
    /// Ratings so far.
    pub reps: u32,
    /// Times forgotten.
    pub lapses: u32,
    /// What each answer button would do.
    pub intervals: Intervals,
}

/// The cards to study now.
#[derive(Debug, Clone, Serialize)]
pub struct StudyQueue {
    /// In study order; the first one is shown.
    pub cards: Vec<StudyCard>,
    /// Learning cards that come back later than the learn-ahead window.
    pub later: usize,
}

/// Counts of one deck.
#[derive(Debug, Clone, Default, Serialize)]
pub struct DeckSummary {
    /// Deck name.
    pub name: String,
    /// All cards.
    pub total: usize,
    /// Never studied.
    pub new: usize,
    /// In (re)learning and due today.
    pub learning: usize,
    /// Reviews due today.
    pub due: usize,
    /// Suspended.
    pub suspended: usize,
}

/// Number of something on one day.
#[derive(Debug, Clone, Serialize)]
pub struct DayCount {
    /// Study day.
    pub day: NaiveDate,
    /// Count.
    pub count: usize,
}

/// Everything the overview screen shows.
#[derive(Debug, Clone, Serialize)]
pub struct StudyOverview {
    /// Decks by name.
    pub decks: Vec<DeckSummary>,
    /// Cards in all notes.
    pub total_cards: usize,
    /// New cards still to be introduced today.
    pub new_today: usize,
    /// Learning cards due today.
    pub learning: usize,
    /// Reviews still to do today.
    pub due: usize,
    /// Sum of the three above.
    pub total_due: usize,
    /// Ratings given today.
    pub reviews_today: usize,
    /// Consecutive study days up to today (or yesterday).
    pub streak: usize,
    /// Scheduled cards for the next 7 days, today first.
    pub forecast: Vec<DayCount>,
    /// Ratings per day for the last 12 weeks, oldest first.
    pub heatmap: Vec<DayCount>,
}

/// Where cards were written.
#[derive(Debug, Clone, Serialize)]
pub struct AddedCards {
    /// Note that received them.
    pub note_path: String,
    /// Number of cards written.
    pub added: usize,
}

/// A card to be written into a note.
#[derive(Debug, Clone, Deserialize)]
pub struct NewCard {
    /// Question.
    pub front: String,
    /// Answer.
    pub back: String,
}

/// Flashcard scheduler and progress store.
pub struct StudyEngine {
    dir: PathBuf,
    data: Mutex<Data>,
    cache: Mutex<NoteCache>,
}

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(std::sync::PoisonError::into_inner)
}

fn read_reviews(path: &Path) -> Result<Vec<Review>, AetherError> {
    let bytes = match std::fs::read(path) {
        Ok(b) => b,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(e) => return Err(e.into()),
    };
    let mut out = Vec::new();
    // Corrupt lines (torn writes, manual edits) are skipped.
    for line in bytes.split(|b| *b == b'\n') {
        match serde_json::from_slice::<LogLine>(line) {
            Ok(LogLine::Review(r)) => out.push(*r),
            Ok(LogLine::Undo) => {
                out.pop();
            }
            Err(_) => {}
        }
    }
    Ok(out)
}

impl StudyEngine {
    /// Open (or create) the store in `dir`.
    pub fn new(dir: &Path) -> Result<Self, AetherError> {
        std::fs::create_dir_all(dir)?;
        let reviews = read_reviews(&dir.join("reviews.jsonl"))?;
        let states_path = dir.join("states.json");
        let states = match std::fs::read(&states_path) {
            Ok(bytes) => match serde_json::from_slice::<StatesFile>(&bytes) {
                Ok(file) => file.cards,
                Err(_) => {
                    // Keep the damaged file and rebuild from the log.
                    let stamp = chrono::Utc::now().timestamp();
                    std::fs::rename(
                        &states_path,
                        dir.join(format!("states.corrupt-{stamp}.json")),
                    )?;
                    reviews
                        .iter()
                        .map(|r| (r.card.clone(), r.next.clone()))
                        .collect()
                }
            },
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => BTreeMap::new(),
            Err(e) => return Err(e.into()),
        };
        let settings = std::fs::read(dir.join("settings.json"))
            .ok()
            .and_then(|b| serde_json::from_slice::<StudySettings>(&b).ok())
            .and_then(|s| s.validated().ok())
            .unwrap_or_default();
        Ok(Self {
            dir: dir.to_path_buf(),
            data: Mutex::new(Data {
                states,
                reviews,
                settings,
            }),
            cache: Mutex::new(HashMap::new()),
        })
    }

    fn save_states(&self, states: &BTreeMap<String, CardState>) -> Result<(), AetherError> {
        let bytes = json(serde_json::to_vec(&StatesFile {
            cards: states.clone(),
        }))?;
        write_atomic(&self.dir.join("states.json"), &bytes, None)
    }

    fn append_log(&self, line: &LogLine) -> Result<(), AetherError> {
        let mut file = std::fs::OpenOptions::new()
            .read(true)
            .append(true)
            .create(true)
            .open(self.dir.join("reviews.jsonl"))?;
        let mut out = Vec::new();
        // A torn last line must not swallow the new entry.
        if file.metadata()?.len() > 0 {
            file.seek(SeekFrom::End(-1))?;
            let mut last = [0u8];
            file.read_exact(&mut last)?;
            if last[0] != b'\n' {
                out.push(b'\n');
            }
        }
        out.extend(json(serde_json::to_vec(line))?);
        out.push(b'\n');
        file.write_all(&out)?;
        Ok(())
    }

    /// Every card in the vault, ordered by note path and line.
    fn collect(&self, vault: &VaultReader) -> Result<Vec<Card>, AetherError> {
        let Some(vault_path) = vault.detect_vault_path() else {
            return Err(AetherError::Vault("no vault path configured".into()));
        };
        let mut notes = vault.scan_vault(&vault_path)?;
        notes.sort_by(|a, b| a.path.cmp(&b.path));
        let mut cache = lock(&self.cache);
        let mut fresh = NoteCache::new();
        let mut cards = Vec::new();
        for note in notes {
            let Ok(meta) = std::fs::metadata(&note.path) else {
                continue;
            };
            if meta.len() > MAX_NOTE_BYTES {
                continue;
            }
            let modified = meta.modified().unwrap_or(SystemTime::UNIX_EPOCH);
            let parsed = match cache.remove(&note.path) {
                Some((m, len, cards)) if m == modified && len == meta.len() => cards,
                // `read_note` rejects links that lead out of the vault;
                // unreadable (non UTF-8) notes hold no cards.
                _ => match vault.read_note(&note.path) {
                    Ok(content) => parser::parse_note(&content, &note.name),
                    Err(_) => continue,
                },
            };
            cards.extend(parsed.iter().map(|p| Card {
                parsed: p.clone(),
                note_path: note.path.clone(),
                note_name: note.name.clone(),
            }));
            fresh.insert(note.path, (modified, meta.len(), parsed));
        }
        *cache = fresh;
        // Identical questions get a suffix in path/line order.
        let mut seen: HashMap<String, u32> = HashMap::new();
        for card in &mut cards {
            let n = seen.entry(card.parsed.id.clone()).or_insert(0);
            *n += 1;
            if *n > 1 {
                card.parsed.id = format!("{}-{n}", card.parsed.id);
            }
        }
        Ok(cards)
    }

    fn view(card: &Card, data: &Data, now: DateTime<FixedOffset>) -> StudyCard {
        let state = data
            .states
            .get(&card.parsed.id)
            .cloned()
            .unwrap_or_default();
        let p = &card.parsed;
        StudyCard {
            id: p.id.clone(),
            deck: p.deck.clone(),
            front: p.front.clone(),
            back: p.back.clone(),
            kind: p.kind,
            note_path: card.note_path.clone(),
            note_name: card.note_name.clone(),
            line: p.line,
            phase: state.phase,
            due_day: state.due_day,
            suspended: state.suspended,
            reps: state.reps,
            lapses: state.lapses,
            intervals: preview(&state, &data.settings, now),
        }
    }

    /// `(new left, reviews left)` for today.
    fn remaining(data: &Data, today: NaiveDate) -> (usize, usize) {
        let done = |phase| {
            data.reviews
                .iter()
                .rev()
                .take_while(|r| r.day >= today)
                .filter(|r| r.prev.phase == phase)
                .count()
        };
        (
            (data.settings.new_per_day as usize).saturating_sub(done(Phase::New)),
            (data.settings.reviews_per_day as usize).saturating_sub(done(Phase::Review)),
        )
    }

    /// Cards to study now, optionally restricted to one deck.
    pub fn queue(
        &self,
        vault: &VaultReader,
        deck: Option<&str>,
        now: DateTime<FixedOffset>,
    ) -> Result<StudyQueue, AetherError> {
        let cards = self.collect(vault)?;
        let data = lock(&self.data);
        let today = study_day(now);
        let (new_left, reviews_left) = Self::remaining(&data, today);
        let (mut learning, mut ahead, mut reviews, mut new) =
            (Vec::new(), Vec::new(), Vec::new(), Vec::new());
        let mut later = 0;
        for card in cards
            .iter()
            .filter(|c| deck.map_or(true, |d| c.parsed.deck == d))
        {
            let state = data.states.get(&card.parsed.id);
            if state.is_some_and(|s| s.suspended) {
                continue;
            }
            match state {
                None => new.push(card),
                Some(s) if s.phase == Phase::New => new.push(card),
                Some(s) if s.phase == Phase::Review => {
                    if s.due_day.map_or(true, |d| d <= today) {
                        reviews.push((s.due_day, card));
                    }
                }
                Some(s) => {
                    if s.due <= now.timestamp() {
                        learning.push((s.due, card));
                    } else if s.due <= now.timestamp() + LEARN_AHEAD_SECS {
                        ahead.push((s.due, card));
                    } else if s.due_day.map_or(true, |d| d <= today) {
                        later += 1;
                    }
                }
            }
        }
        learning.sort_by_key(|(due, c)| (*due, c.parsed.id.clone()));
        ahead.sort_by_key(|(due, c)| (*due, c.parsed.id.clone()));
        reviews.sort_by_key(|(day, c)| (*day, c.parsed.id.clone()));
        reviews.truncate(reviews_left);
        // Both directions of a pair are not introduced back to back.
        new.sort_by_key(|c| c.parsed.kind == CardKind::Reverse);
        new.truncate(new_left);

        let mut order: Vec<&Card> = learning.into_iter().map(|(_, c)| c).collect();
        // Spread new cards evenly between the reviews.
        let every = reviews.len() / (new.len() + 1) + 1;
        let mut new = new.into_iter();
        for (i, (_, card)) in reviews.into_iter().enumerate() {
            order.push(card);
            if (i + 1) % every == 0 {
                order.extend(new.next());
            }
        }
        order.extend(new);
        order.extend(ahead.into_iter().map(|(_, c)| c));
        Ok(StudyQueue {
            cards: order
                .into_iter()
                .take(MAX_QUEUE)
                .map(|c| Self::view(c, &data, now))
                .collect(),
            later,
        })
    }

    /// Deck counts, streak, forecast and history.
    pub fn overview(
        &self,
        vault: &VaultReader,
        now: DateTime<FixedOffset>,
    ) -> Result<StudyOverview, AetherError> {
        let cards = self.collect(vault)?;
        let data = lock(&self.data);
        let today = study_day(now);
        let (new_left, reviews_left) = Self::remaining(&data, today);
        let mut decks: BTreeMap<&str, DeckSummary> = BTreeMap::new();
        let mut forecast = vec![0usize; FORECAST_DAYS as usize];
        let (mut new, mut learning, mut due) = (0, 0, 0);
        for card in &cards {
            let deck = decks
                .entry(&card.parsed.deck)
                .or_insert_with(|| DeckSummary {
                    name: card.parsed.deck.clone(),
                    ..DeckSummary::default()
                });
            deck.total += 1;
            let state = data.states.get(&card.parsed.id);
            if state.is_some_and(|s| s.suspended) {
                deck.suspended += 1;
                continue;
            }
            let Some(s) = state.filter(|s| s.phase != Phase::New) else {
                deck.new += 1;
                new += 1;
                continue;
            };
            let in_days = s.due_day.map_or(0, |d| (d - today).num_days().max(0));
            if let Some(slot) = forecast.get_mut(in_days as usize) {
                *slot += 1;
            }
            if in_days == 0 {
                if s.phase == Phase::Review {
                    deck.due += 1;
                    due += 1;
                } else {
                    deck.learning += 1;
                    learning += 1;
                }
            }
        }
        let new_today = new.min(new_left);
        let due = due.min(reviews_left);

        let mut per_day: HashMap<NaiveDate, usize> = HashMap::new();
        for r in &data.reviews {
            *per_day.entry(r.day).or_default() += 1;
        }
        let studied: HashSet<NaiveDate> = per_day.keys().copied().collect();
        let mut day = if studied.contains(&today) {
            today
        } else {
            today - Duration::days(1)
        };
        let mut streak = 0;
        while studied.contains(&day) {
            streak += 1;
            day -= Duration::days(1);
        }
        let count = |day| per_day.get(&day).copied().unwrap_or(0);
        Ok(StudyOverview {
            decks: decks.into_values().collect(),
            total_cards: cards.len(),
            new_today,
            learning,
            due,
            total_due: new_today + learning + due,
            reviews_today: count(today),
            streak,
            forecast: forecast
                .into_iter()
                .enumerate()
                .map(|(i, count)| DayCount {
                    day: today + Duration::days(i as i64),
                    count,
                })
                .collect(),
            heatmap: (0..HEATMAP_DAYS)
                .rev()
                .map(|back| {
                    let day = today - Duration::days(back);
                    DayCount {
                        day,
                        count: count(day),
                    }
                })
                .collect(),
        })
    }

    /// All cards of a deck (or of the whole vault).
    pub fn browse(
        &self,
        vault: &VaultReader,
        deck: Option<&str>,
        now: DateTime<FixedOffset>,
    ) -> Result<Vec<StudyCard>, AetherError> {
        let cards = self.collect(vault)?;
        let data = lock(&self.data);
        Ok(cards
            .iter()
            .filter(|c| deck.map_or(true, |d| c.parsed.deck == d))
            .map(|c| Self::view(c, &data, now))
            .collect())
    }

    /// Record an answer and schedule the card.
    pub fn rate(
        &self,
        vault: &VaultReader,
        id: &str,
        rating: Rating,
        now: DateTime<FixedOffset>,
    ) -> Result<CardState, AetherError> {
        if !self.collect(vault)?.iter().any(|c| c.parsed.id == id) {
            return Err(invalid("this card is no longer in your notes"));
        }
        let mut data = lock(&self.data);
        let prev = data.states.get(id).cloned().unwrap_or_default();
        let next = schedule(&prev, rating, &data.settings, now);
        let review = Review {
            ts: now.timestamp(),
            day: study_day(now),
            card: id.to_owned(),
            rating,
            prev,
            next: next.clone(),
        };
        self.append_log(&LogLine::Review(Box::new(review.clone())))?;
        data.reviews.push(review);
        data.states.insert(id.to_owned(), next.clone());
        self.save_states(&data.states)?;
        Ok(next)
    }

    /// Take back today's most recent rating; returns its card id.
    pub fn undo(&self, now: DateTime<FixedOffset>) -> Result<Option<String>, AetherError> {
        let mut data = lock(&self.data);
        let today = study_day(now);
        if data.reviews.last().map_or(true, |r| r.day < today) {
            return Ok(None);
        }
        self.append_log(&LogLine::Undo)?;
        let Some(review) = data.reviews.pop() else {
            return Ok(None);
        };
        let suspended = data.states.get(&review.card).is_some_and(|s| s.suspended);
        let restored = CardState {
            suspended,
            ..review.prev
        };
        if restored == CardState::default() {
            data.states.remove(&review.card);
        } else {
            data.states.insert(review.card.clone(), restored);
        }
        self.save_states(&data.states)?;
        Ok(Some(review.card))
    }

    /// Exclude a card from study, or bring it back.
    pub fn set_suspended(&self, id: &str, suspended: bool) -> Result<(), AetherError> {
        let mut data = lock(&self.data);
        let mut state = data.states.get(id).cloned().unwrap_or_default();
        state.suspended = suspended;
        if state == CardState::default() {
            data.states.remove(id);
        } else {
            data.states.insert(id.to_owned(), state);
        }
        self.save_states(&data.states)
    }

    /// Current settings.
    pub fn settings(&self) -> StudySettings {
        lock(&self.data).settings.clone()
    }

    /// Validate and persist new settings.
    pub fn set_settings(&self, settings: StudySettings) -> Result<StudySettings, AetherError> {
        let settings = settings.validated()?;
        let mut data = lock(&self.data);
        write_atomic(
            &self.dir.join("settings.json"),
            &json(serde_json::to_vec_pretty(&settings))?,
            None,
        )?;
        data.settings = settings.clone();
        Ok(settings)
    }

    /// Append cards to `note_path`, or to `Flashcards.md` when `None`.
    pub fn add_cards(
        &self,
        vault: &VaultReader,
        note_path: Option<&str>,
        cards: &[NewCard],
    ) -> Result<AddedCards, AetherError> {
        if cards.is_empty() {
            return Err(invalid("there are no cards to add"));
        }
        let snippets = cards
            .iter()
            .map(card_markdown)
            .collect::<Result<Vec<_>, _>>()?;
        let root = vault.vault_root()?;
        let Some(vault_path) = vault.detect_vault_path() else {
            return Err(AetherError::Vault("no vault path configured".into()));
        };
        // Serialise concurrent appends.
        let _guard = lock(&self.data);
        let (target, shown, existing) = match note_path {
            Some(input) => {
                let notes = vault.scan_vault(&vault_path)?;
                let target = resolve_existing_note(&root, input, &notes)?;
                let text = std::fs::read_to_string(&target)?;
                (target, input.to_owned(), Some(text))
            }
            None => {
                let shown = Path::new(&vault_path).join(DEFAULT_NOTE);
                let shown = shown.to_string_lossy().into_owned();
                if std::fs::symlink_metadata(&shown).is_ok() {
                    let target = resolve_existing_note(&root, DEFAULT_NOTE, &[])?;
                    let text = std::fs::read_to_string(&target)?;
                    (target, shown, Some(text))
                } else {
                    (root.join(DEFAULT_NOTE), shown, None)
                }
            }
        };
        let block = snippets.join("\n\n");
        let content = match (&existing, note_path) {
            (None, _) => format!("# Flashcards\n\n#flashcards\n\n{block}\n"),
            (Some(text), None) => append_block(text, &block),
            (Some(text), Some(_)) => insert_under_heading(text, &block),
        };
        let name = target
            .file_stem()
            .map(|s| s.to_string_lossy().into_owned())
            .unwrap_or_default();
        // Refuse to write cards nobody would ever see (excluded note, open
        // code fence, unclosed comment).
        let before = existing
            .as_deref()
            .map_or(0, |t| parser::parse_note(t, &name).len());
        if parser::parse_note(&content, &name).len() < before + cards.len() {
            return Err(invalid(
                "cards added to this note would not be recognised (study: false, or an unclosed code block or comment)",
            ));
        }
        write_atomic(&target, content.as_bytes(), None)?;
        Ok(AddedCards {
            note_path: shown,
            added: cards.len(),
        })
    }
}

/// Markdown for one new card; refuses text that would not parse back.
fn card_markdown(card: &NewCard) -> Result<String, AetherError> {
    // Blank lines end a card, a lone `?` would split it.
    let tidy = |s: &str| {
        s.lines()
            .map(str::trim_end)
            .filter(|l| !l.is_empty() && !matches!(l.trim(), "?" | "??"))
            .collect::<Vec<_>>()
            .join("\n")
            .trim()
            .to_owned()
    };
    let front = tidy(&card.front);
    let front = front.trim_start_matches('#').trim_start().to_owned();
    let back = tidy(&card.back);
    if front.is_empty() || back.is_empty() {
        return Err(invalid("a card needs a question and an answer"));
    }
    let one_line = format!("{front} :: {back}");
    let ok = |s: &str| {
        let parsed = parser::parse_note(s, "n");
        parsed.len() == 1 && parsed[0].kind == CardKind::Basic
    };
    if !front.contains('\n') && !back.contains('\n') && ok(&one_line) {
        return Ok(one_line);
    }
    let multi = format!("{front}\n?\n{back}");
    if ok(&multi) {
        return Ok(multi);
    }
    Err(invalid(format!(
        "this question or answer cannot be written as a card: {front}"
    )))
}

fn append_block(text: &str, block: &str) -> String {
    let base = text.trim_end_matches(['\n', '\r']);
    if base.is_empty() {
        return format!("{block}\n");
    }
    format!("{base}\n\n{block}\n")
}

/// Put `block` at the end of the `## Flashcards` section, creating it at the
/// end of the note if there is none. Existing text is preserved.
fn insert_under_heading(text: &str, block: &str) -> String {
    let lines: Vec<&str> = text.split_inclusive('\n').collect();
    let mut fenced = false;
    let mut section = None;
    let mut end = text.len();
    let mut offset = 0;
    for line in &lines {
        let t = line.trim();
        if t.starts_with("```") || t.starts_with("~~~") {
            fenced = !fenced;
        } else if !fenced {
            if section.is_none() && t == HEADING {
                section = Some(offset);
            } else if section.is_some() && (t.starts_with("# ") || t.starts_with("## ")) {
                end = offset;
                break;
            }
        }
        offset += line.len();
    }
    if section.is_none() {
        return append_block(text, &format!("{HEADING}\n\n{block}"));
    }
    let head = append_block(&text[..end], block);
    if end == text.len() {
        head
    } else {
        format!("{head}\n{}", &text[end..])
    }
}

#[cfg(test)]
mod tests;
