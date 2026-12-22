//! Desktop-notification scheduler for upcoming calendar events.
//!
//! Polls every 60s, fires a notification when an event's
//! pre-computed reminder trigger falls in the recent past and hasn't
//! already been delivered. Dedupe is by `(event_key, lead_minutes)`, where
//! the key is the event id, or `<id>@<date>` for one occurrence of a series. See `docs/CALENDAR_PLAN.md` §8.5 for
//! the rationale (no leaked timers, easy to reschedule, 60s
//! resolution is fine for a reminder).

use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tauri::AppHandle;
use tauri_plugin_notification::NotificationExt;

use crate::engine::calendar::{Calendar, CalendarEvent};
use crate::engine::error::AetherError;
use crate::engine::recurrence;

const SETTINGS_FILE: &str = "reminders.json";
const STATE_FILE: &str = "reminders_state.json";

/// User-configurable reminder behaviour.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct ReminderSettings {
    /// Master switch.
    pub enabled: bool,
    /// Lead times in minutes (e.g. `[15, 0]` = 15 min before + at start).
    pub lead_times_minutes: Vec<u32>,
}

impl Default for ReminderSettings {
    fn default() -> Self {
        Self {
            enabled: false,
            lead_times_minutes: vec![15, 0],
        }
    }
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
struct DeliveredState {
    /// `(event_key, lead_minutes)` tuples.
    delivered: Vec<(String, u32)>,
}

/// Owns reminder settings + the scheduler task.
pub struct CalendarNotifier {
    app: AppHandle,
    settings_path: PathBuf,
    state_path: PathBuf,
    delivered: Arc<Mutex<HashSet<(String, u32)>>>,
}

impl CalendarNotifier {
    /// Create the JSON files if missing, load both, and return a handle.
    pub fn new(app: &AppHandle, data_dir: &Path) -> Result<Self, AetherError> {
        let dir = data_dir.join("calendar");
        std::fs::create_dir_all(&dir)?;
        let settings_path = dir.join(SETTINGS_FILE);
        let state_path = dir.join(STATE_FILE);

        if !settings_path.exists() {
            let default = ReminderSettings::default();
            let json = serde_json::to_string_pretty(&default)
                .map_err(|e| AetherError::Vault(format!("settings serialize: {e}")))?;
            std::fs::write(&settings_path, json)?;
        }
        if !state_path.exists() {
            let json = serde_json::to_string_pretty(&DeliveredState::default())
                .map_err(|e| AetherError::Vault(format!("state serialize: {e}")))?;
            std::fs::write(&state_path, json)?;
        }

        let mut delivered = HashSet::new();
        if let Ok(content) = std::fs::read_to_string(&state_path) {
            if let Ok(parsed) = serde_json::from_str::<DeliveredState>(&content) {
                delivered.extend(parsed.delivered);
            }
        }

        Ok(Self {
            app: app.clone(),
            settings_path,
            state_path,
            delivered: Arc::new(Mutex::new(delivered)),
        })
    }

    /// Read settings from disk.
    pub fn settings(&self) -> ReminderSettings {
        match std::fs::read_to_string(&self.settings_path) {
            Ok(content) => serde_json::from_str(&content).unwrap_or_default(),
            Err(_) => ReminderSettings::default(),
        }
    }

    /// Persist settings to disk.
    pub fn set_settings(&self, settings: ReminderSettings) -> Result<(), AetherError> {
        let json = serde_json::to_string_pretty(&settings)
            .map_err(|e| AetherError::Vault(format!("settings serialize: {e}")))?;
        std::fs::write(&self.settings_path, json)?;
        Ok(())
    }

    /// Spawn the polling scheduler. Returns immediately; the task
    /// runs until the Tauri runtime shuts down.
    pub fn start(&self, calendar: Arc<Calendar>) -> Result<(), AetherError> {
        let app = self.app.clone();
        let state_path = self.state_path.clone();
        let settings_path = self.settings_path.clone();
        let delivered = Arc::clone(&self.delivered);

        // Initial prune: drop entries of deleted events and old occurrences.
        if let Ok(events) = calendar.list() {
            let ids: HashSet<String> = events.iter().map(|e| e.id.clone()).collect();
            let oldest = chrono::Local::now().date_naive() - chrono::Duration::days(30);
            let mut d = delivered
                .lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner);
            let before = d.len();
            d.retain(|(key, _)| keep_delivered(key, &ids, oldest));
            if d.len() != before {
                persist_state_inner(&state_path, &d);
            }
        }

        tauri::async_runtime::spawn(async move {
            let mut ticker = tokio::time::interval(Duration::from_secs(60));
            // First tick fires immediately; skip it so we don't
            // double-process anything right after startup.
            ticker.tick().await;

            loop {
                ticker.tick().await;

                let settings = match read_settings_static(&settings_path) {
                    Ok(s) => s,
                    Err(_) => continue,
                };
                if !settings.enabled {
                    continue;
                }

                let events = match calendar.list() {
                    Ok(e) => e,
                    Err(_) => continue,
                };

                let due = {
                    let mut d = delivered
                        .lock()
                        .unwrap_or_else(std::sync::PoisonError::into_inner);
                    let due = due_reminders(
                        &events,
                        &settings.lead_times_minutes,
                        chrono::Utc::now(),
                        &d,
                        &chrono::Local,
                    );
                    d.extend(due.iter().map(|r| (r.key.clone(), r.lead)));
                    due
                };
                if due.is_empty() {
                    continue;
                }
                for reminder in &due {
                    fire_notification(&app, reminder);
                }
                persist_state(&state_path, &delivered);
            }
        });
        Ok(())
    }

    /// No-op for the polling design — the next tick will re-evaluate.
    /// Documented for symmetry with the plan.
    pub fn reschedule(&self) {}

    /// Drop delivered entries for a deleted event.
    pub fn prune_delivered(&self, event_id: &str) {
        let mut d = self
            .delivered
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        d.retain(|(key, _)| base_id(key) != event_id);
        persist_state_inner(&self.state_path, &d);
    }
}

/// A notification that has to be shown now.
#[derive(Debug, Clone, PartialEq)]
struct Reminder {
    key: String,
    lead: u32,
    title: String,
    /// Local start time, `HH:MM`.
    time: String,
}

fn base_id(key: &str) -> &str {
    key.split_once('@').map_or(key, |(id, _)| id)
}

/// Whether a delivered entry is still needed.
fn keep_delivered(key: &str, ids: &HashSet<String>, oldest: chrono::NaiveDate) -> bool {
    ids.contains(base_id(key))
        && key
            .split_once('@')
            .and_then(|(_, date)| recurrence::parse_date(date))
            .map_or(true, |date| date >= oldest)
}

/// Reminders whose trigger time lies just before `now` and that were not
/// delivered yet. Series are expanded; all-day events have no time to
/// remind at.
fn due_reminders<Tz>(
    events: &[CalendarEvent],
    leads: &[u32],
    now: chrono::DateTime<chrono::Utc>,
    delivered: &HashSet<(String, u32)>,
    tz: &Tz,
) -> Vec<Reminder>
where
    Tz: chrono::TimeZone,
    Tz::Offset: std::fmt::Display,
{
    // Wider than the 60s tick so a late tick cannot skip a reminder.
    let window_start = now - chrono::Duration::seconds(120);
    let window_end = now + chrono::Duration::seconds(5);
    let max_lead = leads.iter().copied().max().unwrap_or(0);
    let today = now.with_timezone(tz).date_naive();
    let from = today - chrono::Duration::days(1);
    let to = today + chrono::Duration::days(i64::from(max_lead) / 1440 + 2);

    let mut due = Vec::new();
    for event in events.iter().filter(|e| !e.all_day) {
        let starts: Vec<(String, String)> = if event.recurrence.is_some() {
            recurrence::expand_in(event, from, to, tz)
                .into_iter()
                .map(|o| (format!("{}@{}", event.id, o.date), o.start))
                .collect()
        } else {
            vec![(event.id.clone(), event.start.clone())]
        };
        for (key, start) in starts {
            let Ok(start) = chrono::DateTime::parse_from_rfc3339(&start) else {
                continue;
            };
            for &lead in leads {
                let trigger =
                    start.with_timezone(&chrono::Utc) - chrono::Duration::minutes(i64::from(lead));
                if trigger >= window_start
                    && trigger <= window_end
                    && !delivered.contains(&(key.clone(), lead))
                {
                    due.push(Reminder {
                        key: key.clone(),
                        lead,
                        title: event.title.clone(),
                        time: start.with_timezone(tz).format("%H:%M").to_string(),
                    });
                }
            }
        }
    }
    due
}

fn fire_notification(app: &AppHandle, reminder: &Reminder) {
    let title = format!("Upcoming: {}", reminder.title);
    let body = if reminder.lead == 0 {
        format!("Starting now ({})", reminder.time)
    } else {
        format!("In {} minutes ({})", reminder.lead, reminder.time)
    };
    let _ = app
        .notification()
        .builder()
        .title(&title)
        .body(&body)
        .show()
        .map_err(|e| eprintln!("notification failed: {e}"));
}

fn persist_state(path: &Path, delivered: &Arc<Mutex<HashSet<(String, u32)>>>) {
    let d = delivered
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    persist_state_inner(path, &d);
}

fn persist_state_inner(path: &Path, delivered: &HashSet<(String, u32)>) {
    let state = DeliveredState {
        delivered: delivered.iter().cloned().collect(),
    };
    if let Ok(json) = serde_json::to_string_pretty(&state) {
        let _ = std::fs::write(path, json);
    }
}

fn read_settings_static(path: &Path) -> Result<ReminderSettings, AetherError> {
    let content = std::fs::read_to_string(path)?;
    serde_json::from_str(&content).map_err(|e| AetherError::Vault(format!("settings parse: {e}")))
}

// --- Test-only helpers ---------------------------------------------------

#[cfg(test)]
mod test_support {
    use super::*;

    /// Build a notifier-shaped object without an `AppHandle`. Tests
    /// only exercise the IO methods, none of which touch `app`.
    pub fn notifier_for_io(settings_path: PathBuf, state_path: PathBuf) -> TestNotifier {
        if !settings_path.exists() {
            std::fs::write(
                &settings_path,
                serde_json::to_string_pretty(&ReminderSettings::default()).unwrap(),
            )
            .unwrap();
        }
        if !state_path.exists() {
            std::fs::write(
                &state_path,
                serde_json::to_string_pretty(&DeliveredState::default()).unwrap(),
            )
            .unwrap();
        }
        TestNotifier {
            settings_path,
            state_path,
        }
    }

    pub struct TestNotifier {
        pub settings_path: PathBuf,
        #[allow(dead_code)]
        pub state_path: PathBuf,
    }

    impl TestNotifier {
        pub fn read_settings(&self) -> ReminderSettings {
            match std::fs::read_to_string(&self.settings_path) {
                Ok(content) => serde_json::from_str(&content).unwrap_or_default(),
                Err(_) => ReminderSettings::default(),
            }
        }
        pub fn write_settings(&self, settings: &ReminderSettings) -> Result<(), AetherError> {
            let json = serde_json::to_string_pretty(settings)
                .map_err(|e| AetherError::Vault(format!("settings serialize: {e}")))?;
            std::fs::write(&self.settings_path, json)?;
            Ok(())
        }
    }
}

#[cfg(test)]
mod tests {
    use super::test_support::{notifier_for_io, TestNotifier};
    use super::{ReminderSettings, SETTINGS_FILE, STATE_FILE};

    fn fresh_dir() -> (tempfile::TempDir, TestNotifier) {
        let dir = tempfile::tempdir().expect("temp dir");
        let cal_dir = dir.path().join("calendar");
        std::fs::create_dir_all(&cal_dir).expect("mkdir");
        let n = notifier_for_io(cal_dir.join(SETTINGS_FILE), cal_dir.join(STATE_FILE));
        (dir, n)
    }

    #[test]
    fn settings_round_trip() {
        let (_dir, n) = fresh_dir();
        let mut s = n.read_settings();
        s.enabled = true;
        s.lead_times_minutes = vec![30, 10, 0];
        n.write_settings(&s).expect("set");

        // Reopen the dir to simulate a fresh process.
        let dir2 = tempfile::tempdir().expect("temp dir");
        let cal_dir2 = dir2.path().join("calendar");
        std::fs::create_dir_all(&cal_dir2).expect("mkdir");
        // Copy the previously written settings file across.
        let src = n.settings_path.clone();
        let dst = cal_dir2.join(SETTINGS_FILE);
        std::fs::copy(&src, &dst).expect("copy");
        let dst_state = cal_dir2.join(STATE_FILE);
        std::fs::write(&dst_state, "{}").expect("write");

        let n2 = notifier_for_io(dst, dst_state);
        let s2 = n2.read_settings();
        assert!(s2.enabled);
        assert_eq!(s2.lead_times_minutes, vec![30, 10, 0]);
    }

    #[test]
    fn default_settings_disabled() {
        let (_dir, n) = fresh_dir();
        let s = n.read_settings();
        assert!(!s.enabled);
        assert_eq!(s.lead_times_minutes, vec![15, 0]);
    }

    #[test]
    fn lead_times_persisted() {
        let (_dir, n) = fresh_dir();
        n.write_settings(&ReminderSettings {
            enabled: true,
            lead_times_minutes: vec![60, 5],
        })
        .expect("set");
        let content = std::fs::read_to_string(&n.settings_path).expect("read");
        assert!(content.contains("60"));
        assert!(content.contains("5"));
    }

    #[test]
    fn a_series_reminds_once_per_occurrence_and_old_state_stays_valid() {
        use chrono::{TimeZone, Utc};
        use std::collections::HashSet;

        let event = super::CalendarEvent {
            id: "s".to_owned(),
            title: "Standup".to_owned(),
            start: "2026-01-05T09:00:00+00:00".to_owned(),
            end: "2026-01-05T09:15:00+00:00".to_owned(),
            recurrence: serde_json::from_str(r#"{"freq":"weekly"}"#).expect("rule"),
            exceptions: vec!["2026-01-19".to_owned()],
            ..Default::default()
        };
        let events = [event];
        let mut delivered: HashSet<(String, u32)> = HashSet::new();
        let at = |day| {
            Utc.with_ymd_and_hms(2026, 1, day, 8, 45, 30)
                .single()
                .expect("time")
        };

        for day in [5, 12] {
            let due = super::due_reminders(&events, &[15], at(day), &delivered, &Utc);
            assert_eq!(due.len(), 1, "day {day}");
            assert_eq!(due[0].key, format!("s@2026-01-{day:02}"));
            delivered.insert((due[0].key.clone(), due[0].lead));
            assert!(super::due_reminders(&events, &[15], at(day), &delivered, &Utc).is_empty());
        }
        assert!(super::due_reminders(&events, &[15], at(19), &delivered, &Utc).is_empty());

        // A state file written before repeats existed: plain ids.
        let old: super::DeliveredState =
            serde_json::from_str(r#"{"delivered":[["s",15]]}"#).expect("old state");
        let ids: HashSet<String> = ["s".to_owned()].into();
        let oldest = chrono::NaiveDate::from_ymd_opt(2026, 1, 10).expect("date");
        assert!(super::keep_delivered(&old.delivered[0].0, &ids, oldest));
        assert!(!super::keep_delivered("s@2026-01-05", &ids, oldest));
        assert!(!super::keep_delivered("gone", &ids, oldest));
    }
}
