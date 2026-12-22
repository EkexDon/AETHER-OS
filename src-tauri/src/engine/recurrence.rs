//! Repeating events: the rule type and its pure expansion.
//!
//! Mirrors `src/lib/calendar/recurrence.ts`; both are checked against
//! `src/lib/calendar/__fixtures__/recurrence.json`. Semantics follow
//! iCalendar (RFC 5545): a monthly rule on the 31st skips shorter months,
//! a yearly Feb 29 rule only fires in leap years, and `count` counts
//! occurrences before exceptions are removed. Timed occurrences keep the
//! local wall-clock time of the first event across DST changes.

use chrono::{
    DateTime, Datelike, Duration, Local, NaiveDate, NaiveDateTime, SecondsFormat, TimeZone,
};
use serde::{Deserialize, Serialize};

use crate::engine::calendar::CalendarEvent;
use crate::engine::error::AetherError;

/// Upper limit for `interval`.
pub const MAX_INTERVAL: u32 = 1000;
/// Upper limit for `count`.
pub const MAX_COUNT: u32 = 10_000;
/// Periods walked per expansion at most (more than 500 years of days).
const MAX_PERIODS: i64 = 200_000;
/// Occurrences returned per expansion at most.
const MAX_RESULTS: usize = 5_000;

/// How often an event repeats.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Freq {
    Daily,
    Weekly,
    Monthly,
    Yearly,
}

fn one() -> u32 {
    1
}

/// A repeat rule.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct Recurrence {
    pub freq: Freq,
    /// Every `interval` days / weeks / months / years.
    #[serde(default = "one")]
    pub interval: u32,
    /// Weekly only: 0 = Monday .. 6 = Sunday. Empty = weekday of the start.
    #[serde(default)]
    pub by_weekday: Vec<u8>,
    /// Last possible occurrence date (`YYYY-MM-DD`, inclusive).
    #[serde(default)]
    pub until: Option<String>,
    /// Total number of occurrences.
    #[serde(default)]
    pub count: Option<u32>,
}

/// One concrete occurrence of an event.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct Occurrence {
    /// Local date of the occurrence start, `YYYY-MM-DD`.
    pub date: String,
    /// Same format as `CalendarEvent::start`.
    pub start: String,
    pub end: String,
}

/// `YYYY-MM-DD` parser.
pub fn parse_date(s: &str) -> Option<NaiveDate> {
    NaiveDate::parse_from_str(s, "%Y-%m-%d").ok()
}

impl Recurrence {
    /// Check the rule and bring `by_weekday` into canonical order.
    pub fn normalize(&mut self) -> Result<(), AetherError> {
        let bad = |m: &str| Err(AetherError::InvalidInput(m.to_owned()));
        if self.interval == 0 || self.interval > MAX_INTERVAL {
            return bad("repeat interval must be between 1 and 1000");
        }
        if self.by_weekday.iter().any(|&d| d > 6) {
            return bad("repeat weekday must be between 0 (Monday) and 6 (Sunday)");
        }
        self.by_weekday.sort_unstable();
        self.by_weekday.dedup();
        if self.freq != Freq::Weekly {
            self.by_weekday.clear();
        }
        if self
            .until
            .as_deref()
            .is_some_and(|u| parse_date(u).is_none())
        {
            return bad("repeat end date must be YYYY-MM-DD");
        }
        if self.count.is_some_and(|c| c == 0 || c > MAX_COUNT) {
            return bad("repeat count must be between 1 and 10000");
        }
        if self.until.is_some() && self.count.is_some() {
            return bad("a repeat rule ends either on a date or after a number of times");
        }
        Ok(())
    }

    /// Index of the last period that starts at or before `date` (0 if earlier).
    fn period_before(&self, start: NaiveDate, date: NaiveDate) -> i64 {
        if date <= start {
            return 0;
        }
        let days = (date - start).num_days();
        let units = match self.freq {
            Freq::Daily => days,
            Freq::Weekly => days / 7,
            Freq::Monthly => {
                i64::from(date.year() - start.year()) * 12 + i64::from(date.month())
                    - i64::from(start.month())
            }
            Freq::Yearly => i64::from(date.year() - start.year()),
        };
        (units / i64::from(self.interval.max(1)) - 1).max(0)
    }

    /// First day of period `k` and the dates the rule yields inside it.
    /// `None` once the calendar range is exhausted.
    fn period(&self, start: NaiveDate, k: i64) -> Option<(NaiveDate, Vec<NaiveDate>)> {
        let step = k.checked_mul(i64::from(self.interval.max(1)))?;
        if step > 4_000_000 {
            return None;
        }
        let (floor, dates) = match self.freq {
            Freq::Daily => {
                let d = start.checked_add_signed(Duration::days(step))?;
                (d, vec![d])
            }
            Freq::Weekly => {
                let monday = start
                    .checked_sub_signed(Duration::days(i64::from(
                        start.weekday().num_days_from_monday(),
                    )))?
                    .checked_add_signed(Duration::days(step * 7))?;
                let own = [start.weekday().num_days_from_monday() as u8];
                let days: &[u8] = if self.by_weekday.is_empty() {
                    &own
                } else {
                    &self.by_weekday
                };
                let dates = days
                    .iter()
                    .filter_map(|&w| monday.checked_add_signed(Duration::days(i64::from(w))))
                    .collect();
                (monday, dates)
            }
            Freq::Monthly => {
                let total = i64::from(start.year()) * 12 + i64::from(start.month0()) + step;
                let year = i32::try_from(total.div_euclid(12)).ok()?;
                let month = total.rem_euclid(12) as u32 + 1;
                let floor = NaiveDate::from_ymd_opt(year, month, 1)?;
                let date = NaiveDate::from_ymd_opt(year, month, start.day());
                (floor, date.into_iter().collect())
            }
            Freq::Yearly => {
                let year = i32::try_from(i64::from(start.year()) + step).ok()?;
                let floor = NaiveDate::from_ymd_opt(year, 1, 1)?;
                let date = NaiveDate::from_ymd_opt(year, start.month(), start.day());
                (floor, date.into_iter().collect())
            }
        };
        (floor.year() <= 9999).then_some((floor, dates))
    }

    /// Rule dates within `lower..=upper` for a series starting on `start`,
    /// before exceptions are removed.
    pub fn dates(&self, start: NaiveDate, lower: NaiveDate, upper: NaiveDate) -> Vec<NaiveDate> {
        let upper = match self.until.as_deref().and_then(parse_date) {
            Some(until) => upper.min(until),
            None => upper,
        };
        // With a count every occurrence from the start has to be counted.
        let first = if self.count.is_some() {
            0
        } else {
            self.period_before(start, lower)
        };
        let mut generated = 0u32;
        let mut out = Vec::new();
        for k in first..first + MAX_PERIODS {
            let Some((floor, dates)) = self.period(start, k) else {
                break;
            };
            if floor > upper {
                break;
            }
            for date in dates {
                if date < start {
                    continue;
                }
                if self.count.is_some_and(|c| generated >= c) || date > upper {
                    return out;
                }
                generated += 1;
                if date >= lower {
                    out.push(date);
                    if out.len() >= MAX_RESULTS {
                        return out;
                    }
                }
            }
        }
        out
    }
}

/// Local wall-clock time to an instant; times skipped by a DST jump move
/// forward by an hour, repeated times take the earlier instant.
fn resolve<Tz: TimeZone>(tz: &Tz, wall: NaiveDateTime) -> Option<DateTime<Tz>> {
    tz.from_local_datetime(&wall).earliest().or_else(|| {
        tz.from_local_datetime(&(wall + Duration::hours(1)))
            .earliest()
    })
}

/// [`expand_in`] in the machine's local time zone.
pub fn expand(event: &CalendarEvent, from: NaiveDate, to: NaiveDate) -> Vec<Occurrence> {
    expand_in(event, from, to, &Local)
}

/// Occurrences of `event` that overlap the dates `from..=to`. A
/// non-repeating event counts as one occurrence. Unparseable events yield
/// nothing.
pub fn expand_in<Tz>(
    event: &CalendarEvent,
    from: NaiveDate,
    to: NaiveDate,
    tz: &Tz,
) -> Vec<Occurrence>
where
    Tz: TimeZone,
    Tz::Offset: std::fmt::Display,
{
    let parsed = if event.all_day {
        parse_date(&event.start)
            .zip(parse_date(&event.end))
            .map(|(s, e)| (s, e, None))
    } else {
        DateTime::parse_from_rfc3339(&event.start)
            .ok()
            .zip(DateTime::parse_from_rfc3339(&event.end).ok())
            .map(|(s, e)| {
                let wall = s.with_timezone(tz).naive_local();
                let end_date = e.with_timezone(tz).naive_local().date();
                (wall.date(), end_date, Some((wall.time(), e - s)))
            })
    };
    let Some((start_date, end_date, timed)) = parsed else {
        return Vec::new();
    };
    let span = (end_date - start_date).num_days().max(0);
    let lower = from
        .checked_sub_signed(Duration::days(span))
        .unwrap_or(from);
    let dates = match &event.recurrence {
        Some(rule) => rule.dates(start_date, lower, to),
        None if start_date >= lower && start_date <= to => vec![start_date],
        None => Vec::new(),
    };
    dates
        .into_iter()
        .filter_map(|date| {
            let key = date.format("%Y-%m-%d").to_string();
            if event.recurrence.is_some() && event.exceptions.contains(&key) {
                return None;
            }
            match timed {
                None => {
                    let end = date.checked_add_signed(Duration::days(span))?;
                    Some(Occurrence {
                        start: key.clone(),
                        end: end.format("%Y-%m-%d").to_string(),
                        date: key,
                    })
                }
                Some((time, duration)) => {
                    let start = resolve(tz, date.and_time(time))?;
                    let end = start.clone() + duration;
                    Some(Occurrence {
                        date: key,
                        start: start.to_rfc3339_opts(SecondsFormat::Secs, false),
                        end: end.to_rfc3339_opts(SecondsFormat::Secs, false),
                    })
                }
            }
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[derive(Deserialize)]
    struct Fixture {
        cases: Vec<Case>,
    }

    #[derive(Deserialize)]
    struct Case {
        name: String,
        all_day: bool,
        /// Local wall clock: `YYYY-MM-DDTHH:MM`, or a date when all-day.
        start: String,
        end: String,
        recurrence: Option<Recurrence>,
        #[serde(default)]
        exceptions: Vec<String>,
        from: String,
        to: String,
        expected: Vec<(String, String)>,
    }

    fn stored(wall: &str, all_day: bool) -> String {
        if all_day {
            return wall.to_owned();
        }
        let naive = NaiveDateTime::parse_from_str(wall, "%Y-%m-%dT%H:%M").expect("wall");
        resolve(&Local, naive).expect("local").to_rfc3339()
    }

    fn wall(value: &str, all_day: bool) -> String {
        if all_day {
            return value.to_owned();
        }
        DateTime::parse_from_rfc3339(value)
            .expect("rfc3339")
            .with_timezone(&Local)
            .format("%Y-%m-%dT%H:%M")
            .to_string()
    }

    #[test]
    fn matches_the_shared_golden_fixture() {
        let raw = include_str!("../../../src/lib/calendar/__fixtures__/recurrence.json");
        let fixture: Fixture = serde_json::from_str(raw).expect("fixture");
        for case in fixture.cases {
            let event = CalendarEvent {
                all_day: case.all_day,
                start: stored(&case.start, case.all_day),
                end: stored(&case.end, case.all_day),
                recurrence: case.recurrence,
                exceptions: case.exceptions,
                ..CalendarEvent::default()
            };
            let got: Vec<(String, String)> = expand(
                &event,
                parse_date(&case.from).expect("from"),
                parse_date(&case.to).expect("to"),
            )
            .iter()
            .map(|o| (wall(&o.start, case.all_day), wall(&o.end, case.all_day)))
            .collect();
            assert_eq!(got, case.expected, "{}", case.name);
        }
    }

    #[test]
    fn a_far_future_window_is_answered_without_walking_forever() {
        let rule = Recurrence {
            freq: Freq::Daily,
            interval: 1,
            by_weekday: vec![],
            until: None,
            count: None,
        };
        let start = parse_date("1900-01-01").expect("date");
        let from = parse_date("9999-12-30").expect("date");
        let to = parse_date("9999-12-31").expect("date");
        assert_eq!(rule.dates(start, from, to).len(), 2);
    }

    #[test]
    fn invalid_rules_are_rejected() {
        let base = Recurrence {
            freq: Freq::Weekly,
            interval: 1,
            by_weekday: vec![3, 1, 3],
            until: None,
            count: None,
        };
        let mut ok = base.clone();
        ok.normalize().expect("valid");
        assert_eq!(ok.by_weekday, vec![1, 3]);
        for bad in [
            Recurrence {
                interval: 0,
                ..base.clone()
            },
            Recurrence {
                by_weekday: vec![7],
                ..base.clone()
            },
            Recurrence {
                until: Some("tomorrow".to_owned()),
                ..base.clone()
            },
            Recurrence {
                count: Some(0),
                ..base.clone()
            },
            Recurrence {
                count: Some(2),
                until: Some("2027-01-01".to_owned()),
                ..base.clone()
            },
        ] {
            assert!(bad.clone().normalize().is_err(), "{bad:?}");
        }
    }
}
