//! Things the agent does by itself at a set time, such as a morning overview.
//!
//! This is only their memory (`<app data>/routines.json`). When one is due is
//! decided in the interface (`src/lib/intel/routines.ts`), where the agent runs.

use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde::{Deserialize, Serialize};

use crate::engine::error::AetherError;

const MAX_ROUTINES: usize = 20;

/// What came of the last run.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct RoutineResult {
    /// RFC 3339.
    pub at: String,
    pub text: String,
    #[serde(default)]
    pub failed: bool,
    /// The person has seen it and put it away.
    #[serde(default)]
    pub seen: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Routine {
    /// Empty for a new one.
    #[serde(default)]
    pub id: String,
    pub name: String,
    /// What to do, in words.
    pub ask: String,
    /// `HH:MM`, local time.
    pub time: String,
    /// 1 = Monday … 7 = Sunday; empty = every day.
    #[serde(default)]
    pub days: Vec<u8>,
    /// Also append the result to this note.
    #[serde(default)]
    pub note: Option<String>,
    #[serde(default = "yes")]
    pub enabled: bool,
    /// Day (`YYYY-MM-DD`) it ran last, so it runs once a day.
    #[serde(default)]
    pub last_day: Option<String>,
    #[serde(default)]
    pub result: Option<RoutineResult>,
}

fn yes() -> bool {
    true
}

impl Routine {
    fn checked(mut self) -> Result<Self, AetherError> {
        let wrong = |what: &str| Err(AetherError::Message(what.to_owned()));
        self.name = self.name.trim().chars().take(80).collect();
        self.ask = self.ask.trim().chars().take(2_000).collect();
        if self.name.is_empty() || self.ask.is_empty() {
            return wrong("A routine needs a name and something to do.");
        }
        let time = self.time.trim().split_once(':').and_then(|(h, m)| {
            let (h, m) = (h.parse::<u8>().ok()?, m.parse::<u8>().ok()?);
            (h < 24 && m < 60).then(|| format!("{h:02}:{m:02}"))
        });
        let Some(time) = time else {
            return wrong("The time of a routine is written like 08:00.");
        };
        self.time = time;
        if self.days.iter().any(|d| !(1..=7).contains(d)) {
            return wrong("Days are numbers from 1 (Monday) to 7 (Sunday).");
        }
        self.days.sort_unstable();
        self.days.dedup();
        if self.days.len() == 7 {
            self.days.clear();
        }
        self.note = self.note.filter(|n| !n.trim().is_empty());
        Ok(self)
    }
}

pub struct Routines {
    path: PathBuf,
    lock: Mutex<()>,
}

impl Routines {
    pub fn new(data_dir: &Path) -> Self {
        Self {
            path: data_dir.join("routines.json"),
            lock: Mutex::new(()),
        }
    }

    fn read(&self) -> Result<Vec<Routine>, AetherError> {
        match std::fs::read_to_string(&self.path) {
            Ok(text) => serde_json::from_str(&text)
                .map_err(|e| AetherError::Message(format!("The routines cannot be read: {e}"))),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(Vec::new()),
            Err(e) => Err(e.into()),
        }
    }

    fn write(&self, routines: &[Routine]) -> Result<(), AetherError> {
        let text = serde_json::to_string_pretty(routines)
            .map_err(|e| AetherError::InvalidInput(format!("routines: {e}")))?;
        let tmp = self.path.with_extension("json.tmp");
        std::fs::write(&tmp, text)?;
        std::fs::rename(&tmp, &self.path)?;
        Ok(())
    }

    pub fn list(&self) -> Result<Vec<Routine>, AetherError> {
        let _guard = self.lock.lock().unwrap_or_else(|p| p.into_inner());
        self.read()
    }

    /// Add a routine (empty id) or replace the one with its id.
    pub fn save(&self, routine: Routine) -> Result<Routine, AetherError> {
        let mut routine = routine.checked()?;
        let _guard = self.lock.lock().unwrap_or_else(|p| p.into_inner());
        let mut all = self.read()?;
        if routine.id.is_empty() {
            if all.len() >= MAX_ROUTINES {
                return Err(AetherError::Message(format!(
                    "There are {MAX_ROUTINES} routines already. Remove one first."
                )));
            }
            routine.id = uuid::Uuid::new_v4().simple().to_string()[..8].to_owned();
            all.push(routine.clone());
        } else {
            let slot = all.iter_mut().find(|r| r.id == routine.id);
            *slot.ok_or_else(|| {
                AetherError::Message(format!("There is no routine with the id {}.", routine.id))
            })? = routine.clone();
        }
        self.write(&all)?;
        Ok(routine)
    }

    pub fn remove(&self, id: &str) -> Result<Routine, AetherError> {
        let _guard = self.lock.lock().unwrap_or_else(|p| p.into_inner());
        let mut all = self.read()?;
        let at = all.iter().position(|r| r.id == id).ok_or_else(|| {
            AetherError::Message(format!("There is no routine with the id {id}."))
        })?;
        let removed = all.remove(at);
        self.write(&all)?;
        Ok(removed)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn routine(name: &str, time: &str) -> Routine {
        serde_json::from_value(serde_json::json!({ "name": name, "ask": "Do it", "time": time }))
            .expect("routine")
    }

    #[test]
    fn routines_are_kept_changed_and_removed() {
        let dir = tempfile::tempdir().expect("dir");
        let store = Routines::new(dir.path());
        assert!(store.list().expect("empty").is_empty());
        let mut morning = store.save(routine(" Morning ", "8:00")).expect("save");
        assert_eq!(
            (morning.name.as_str(), morning.time.as_str()),
            ("Morning", "08:00")
        );
        assert!(morning.enabled && morning.id.len() == 8);

        morning.days = vec![5, 1, 1];
        morning.enabled = false;
        store.save(morning.clone()).expect("change");
        let kept = Routines::new(dir.path()).list().expect("list");
        assert_eq!(kept.len(), 1);
        assert_eq!(kept[0].days, [1, 5]);
        assert!(!kept[0].enabled);

        assert_eq!(store.remove(&morning.id).expect("remove").name, "Morning");
        assert!(store.remove(&morning.id).is_err());
        assert!(store.save(morning).is_err(), "gone");
    }

    #[test]
    fn nonsense_is_refused() {
        let dir = tempfile::tempdir().expect("dir");
        let store = Routines::new(dir.path());
        for time in ["", "25:00", "8", "08:60", "morning"] {
            assert!(store.save(routine("A", time)).is_err(), "{time}");
        }
        assert!(store.save(routine("  ", "08:00")).is_err());
        let mut odd = routine("A", "08:00");
        odd.days = vec![0];
        assert!(store.save(odd).is_err());
        let mut daily = routine("A", "08:00");
        daily.days = (1..=7).collect();
        assert!(store.save(daily).expect("daily").days.is_empty());
    }

    #[test]
    fn a_broken_file_is_not_overwritten() {
        let dir = tempfile::tempdir().expect("dir");
        std::fs::write(dir.path().join("routines.json"), "{oops").expect("write");
        let store = Routines::new(dir.path());
        assert!(store.list().is_err());
        assert!(store.save(routine("A", "08:00")).is_err());
        let text = std::fs::read_to_string(dir.path().join("routines.json")).expect("read");
        assert_eq!(text, "{oops");
    }
}
