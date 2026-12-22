//! iCalendar (RFC 5545) import/export for [`CalendarEvent`].
//!
//! Both directions are small hand-written routines covering what the app
//! stores: VEVENT with UID, DTSTART/DTEND, SUMMARY, DESCRIPTION, LOCATION,
//! CATEGORIES, ATTENDEE, RRULE, EXDATE, RECURRENCE-ID and the
//! `X-AETHER-*` extensions, with line folding and text escaping.
//!
//! Single timed events are written in UTC. Repeating ones are written in
//! floating local time so that 09:00 stays 09:00 across DST changes. A
//! `TZID` parameter is read as local time.

use chrono::{DateTime, Local, NaiveDate, NaiveDateTime, TimeZone, Utc};

use crate::engine::calendar::CalendarEvent;
use crate::engine::calendar::{Calendar, EventPatch};
use crate::engine::error::AetherError;
use crate::engine::recurrence::{self, parse_date, Freq, Recurrence};

/// Options for [`export_calendar`].
#[derive(Debug, Clone)]
pub struct IcsExportOptions {
    /// Lower bound. When `Some`, events whose `end` is before this
    /// value are dropped. Accepts the same format as `CalendarEvent::end`.
    pub from: Option<String>,
    /// Upper bound. When `Some`, events whose `start` is after this
    /// value are dropped.
    pub to: Option<String>,
    /// `X-WR-CALNAME` for the VCALENDAR header.
    pub calendar_name: String,
}

impl Default for IcsExportOptions {
    fn default() -> Self {
        Self {
            from: None,
            to: None,
            calendar_name: "AETHER-OS".to_owned(),
        }
    }
}

/// Serialize the given events to a VCALENDAR string (CRLF line endings).
pub fn export_calendar(events: &[CalendarEvent], opts: &IcsExportOptions) -> String {
    let mut out = String::new();
    push_line(&mut out, "BEGIN:VCALENDAR");
    push_line(&mut out, "VERSION:2.0");
    push_line(&mut out, "PRODID:-//AETHER-OS//Calendar//EN");
    push_line(
        &mut out,
        &format!("X-WR-CALNAME:{}", escape(&opts.calendar_name)),
    );
    let stamp = Utc::now().format("%Y%m%dT%H%M%SZ").to_string();
    for event in events {
        if !in_range(event, opts) {
            continue;
        }
        let Some(lines) = event_lines(event) else {
            continue;
        };
        push_line(&mut out, "BEGIN:VEVENT");
        push_line(&mut out, &format!("DTSTAMP:{stamp}"));
        for line in lines {
            push_line(&mut out, &line);
        }
        push_line(&mut out, "END:VEVENT");
    }
    push_line(&mut out, "END:VCALENDAR");
    out
}

fn in_range(event: &CalendarEvent, opts: &IcsExportOptions) -> bool {
    if event.recurrence.is_none() {
        let before = |from: &String| event.end.as_str() < from.as_str();
        let after = |to: &String| event.start.as_str() > to.as_str();
        return !opts.from.as_ref().is_some_and(before) && !opts.to.as_ref().is_some_and(after);
    }
    if opts.from.is_none() && opts.to.is_none() {
        return true;
    }
    let day = |v: &Option<String>| v.as_deref().and_then(|s| s.get(..10)).and_then(parse_date);
    let from = day(&opts.from).unwrap_or(NaiveDate::MIN);
    let to = day(&opts.to)
        .unwrap_or_else(|| from.max(Local::now().date_naive()) + chrono::Duration::days(366 * 100));
    !recurrence::expand(event, from, to).is_empty()
}

/// Append one content line, folded at 75 octets without splitting characters.
fn push_line(out: &mut String, line: &str) {
    let mut width = 0;
    for ch in line.chars() {
        if width + ch.len_utf8() > 75 {
            out.push_str("\r\n ");
            width = 1;
        }
        out.push(ch);
        width += ch.len_utf8();
    }
    out.push_str("\r\n");
}

fn escape(s: &str) -> String {
    s.replace('\\', "\\\\")
        .replace(';', "\\;")
        .replace(',', "\\,")
        .replace("\r\n", "\\n")
        .replace(['\n', '\r'], "\\n")
}

const FLOATING: &str = "%Y%m%dT%H%M%S";

fn local_wall(value: &str) -> Option<NaiveDateTime> {
    DateTime::parse_from_rfc3339(value)
        .ok()
        .map(|d| d.with_timezone(&Local).naive_local())
}

/// Property lines of one VEVENT; `None` if the event cannot be written.
fn event_lines(event: &CalendarEvent) -> Option<Vec<String>> {
    let mut lines = vec![
        format!("UID:{}", event.uid),
        format!("SUMMARY:{}", escape(&event.title)),
    ];
    if !event.description.is_empty() {
        lines.push(format!("DESCRIPTION:{}", escape(&event.description)));
    }
    if let Some(location) = &event.location {
        lines.push(format!("LOCATION:{}", escape(location)));
    }

    let rule = event.recurrence.as_ref();
    let date_form = |d: NaiveDate| d.format("%Y%m%d").to_string();
    if event.all_day {
        let mut start = parse_date(&event.start)?;
        let mut end = parse_date(&event.end)?;
        if let Some(rule) = rule {
            // DTSTART is the first occurrence by definition.
            let first = *rule.dates(start, start, NaiveDate::MAX).first()?;
            end = first + (end - start);
            start = first;
        }
        lines.push(format!("DTSTART;VALUE=DATE:{}", date_form(start)));
        lines.push(format!("DTEND;VALUE=DATE:{}", date_form(end)));
    } else if let Some(rule) = rule {
        let start = local_wall(&event.start)?;
        let end = local_wall(&event.end)?;
        let first = *rule
            .dates(start.date(), start.date(), NaiveDate::MAX)
            .first()?;
        let shifted = first.and_time(start.time());
        lines.push(format!("DTSTART:{}", shifted.format(FLOATING)));
        lines.push(format!(
            "DTEND:{}",
            (shifted + (end - start)).format(FLOATING)
        ));
    } else {
        for (name, value) in [("DTSTART", &event.start), ("DTEND", &event.end)] {
            let utc = DateTime::parse_from_rfc3339(value)
                .ok()?
                .with_timezone(&Utc);
            lines.push(format!("{name}:{}", utc.format("%Y%m%dT%H%M%SZ")));
        }
    }

    if let Some(rule) = rule {
        lines.push(format!("RRULE:{}", rrule_value(rule, event.all_day)));
        let exdates: Vec<NaiveDate> = event
            .exceptions
            .iter()
            .filter_map(|d| parse_date(d))
            .collect();
        if !exdates.is_empty() {
            if event.all_day {
                let values: Vec<String> = exdates.into_iter().map(date_form).collect();
                lines.push(format!("EXDATE;VALUE=DATE:{}", values.join(",")));
            } else {
                let time = local_wall(&event.start)?.time();
                let values: Vec<String> = exdates
                    .into_iter()
                    .map(|d| d.and_time(time).format(FLOATING).to_string())
                    .collect();
                lines.push(format!("EXDATE:{}", values.join(",")));
            }
        }
    }

    if !event.tags.is_empty() {
        let tags: Vec<String> = event.tags.iter().map(|t| escape(t)).collect();
        lines.push(format!("CATEGORIES:{}", tags.join(",")));
    }
    for attendee in &event.attendees {
        lines.push(format!(
            "ATTENDEE:mailto:{}",
            attendee.replace(['\r', '\n'], " ")
        ));
    }
    lines.push(format!("X-AETHER-COLOR:{}", event.color));
    if let Some(path) = &event.source_note_path {
        lines.push(format!(
            "X-AETHER-SOURCE-NOTE:{}",
            path.replace(['\r', '\n'], " ")
        ));
    }
    Some(lines)
}

const WEEKDAYS: [&str; 7] = ["MO", "TU", "WE", "TH", "FR", "SA", "SU"];

fn rrule_value(rule: &Recurrence, all_day: bool) -> String {
    let freq = match rule.freq {
        Freq::Daily => "DAILY",
        Freq::Weekly => "WEEKLY",
        Freq::Monthly => "MONTHLY",
        Freq::Yearly => "YEARLY",
    };
    let mut parts = vec![format!("FREQ={freq}")];
    if rule.interval > 1 {
        parts.push(format!("INTERVAL={}", rule.interval));
    }
    if !rule.by_weekday.is_empty() {
        let days: Vec<&str> = rule
            .by_weekday
            .iter()
            .filter_map(|&d| WEEKDAYS.get(usize::from(d)).copied())
            .collect();
        parts.push(format!("BYDAY={}", days.join(",")));
    }
    if let Some(until) = rule.until.as_deref().and_then(parse_date) {
        let time = if all_day { "" } else { "T235959" };
        parts.push(format!("UNTIL={}{time}", until.format("%Y%m%d")));
    }
    if let Some(count) = rule.count {
        parts.push(format!("COUNT={count}"));
    }
    parts.join(";")
}

/// Read an RRULE for a series starting at `start` (local wall clock). `Err`
/// names the part that cannot be represented; nothing is ever approximated.
fn parse_rrule(value: &str, start: NaiveDateTime) -> Result<Recurrence, String> {
    let mut freq = None;
    let mut rule = Recurrence {
        freq: Freq::Daily,
        interval: 1,
        by_weekday: Vec::new(),
        until: None,
        count: None,
    };
    let mut by_month_day = None;
    let mut by_month = None;
    let mut week_start = "MO".to_owned();
    for part in value.trim().split(';').filter(|p| !p.is_empty()) {
        let (name, v) = part
            .split_once('=')
            .ok_or_else(|| format!("malformed part {part}"))?;
        match name.to_ascii_uppercase().as_str() {
            "FREQ" => {
                freq = Some(match v.to_ascii_uppercase().as_str() {
                    "DAILY" => Freq::Daily,
                    "WEEKLY" => Freq::Weekly,
                    "MONTHLY" => Freq::Monthly,
                    "YEARLY" => Freq::Yearly,
                    _ => return Err(format!("FREQ={v}")),
                });
            }
            "INTERVAL" => rule.interval = v.parse().map_err(|_| format!("INTERVAL={v}"))?,
            "COUNT" => rule.count = Some(v.parse().map_err(|_| format!("COUNT={v}"))?),
            "UNTIL" => rule.until = Some(parse_until(v, start)?),
            "BYDAY" => {
                for day in v.split(',') {
                    let index = WEEKDAYS
                        .iter()
                        .position(|w| w.eq_ignore_ascii_case(day))
                        .ok_or_else(|| format!("BYDAY={v}"))?;
                    rule.by_weekday.push(index as u8);
                }
            }
            "BYMONTHDAY" => by_month_day = Some(v.to_owned()),
            "BYMONTH" => by_month = Some(v.to_owned()),
            "WKST" => week_start = v.to_ascii_uppercase(),
            other => return Err(other.to_owned()),
        }
    }
    rule.freq = freq.ok_or_else(|| "missing FREQ".to_owned())?;

    use chrono::Datelike;
    if !rule.by_weekday.is_empty() && rule.freq != Freq::Weekly {
        return Err("BYDAY outside a weekly rule".to_owned());
    }
    // Redundant BY parts that restate the start date are harmless.
    if let Some(day) = by_month_day {
        let restates = matches!(rule.freq, Freq::Monthly | Freq::Yearly)
            && day.parse() == Ok(start.day())
            && (rule.freq == Freq::Monthly || by_month.is_some());
        if !restates {
            return Err(format!("BYMONTHDAY={day}"));
        }
    }
    if let Some(month) = by_month {
        if rule.freq != Freq::Yearly || month.parse() != Ok(start.month()) {
            return Err(format!("BYMONTH={month}"));
        }
    }
    if week_start != "MO" && rule.freq == Freq::Weekly && rule.interval > 1 {
        return Err(format!("WKST={week_start}"));
    }
    rule.normalize().map_err(|e| e.to_string())?;
    Ok(rule)
}

/// Last occurrence date allowed by an UNTIL value.
fn parse_until(value: &str, start: NaiveDateTime) -> Result<String, String> {
    let bad = || format!("UNTIL={value}");
    let (normalized, date_only) = normalize_dt(value).ok_or_else(bad)?;
    let date = if date_only {
        parse_date(&normalized).ok_or_else(bad)?
    } else {
        let until = local_wall(&normalized).ok_or_else(bad)?;
        // An UNTIL earlier in the day than the event excludes that day.
        if until.time() < start.time() {
            until.date().pred_opt().ok_or_else(bad)?
        } else {
            until.date()
        }
    };
    Ok(date.format("%Y-%m-%d").to_string())
}

/// Options for [`import_calendar`].
#[derive(Debug, Clone)]
pub struct IcsImportOptions {
    /// When false, events whose UID already exists are skipped
    /// (counted in `IcsImportResult::skipped`). When true, they are
    /// updated in place.
    pub overwrite_existing: bool,
    /// Color applied to imported events that lack `X-AETHER-COLOR`.
    pub default_color: String,
}

impl Default for IcsImportOptions {
    fn default() -> Self {
        Self {
            overwrite_existing: false,
            default_color: crate::engine::calendar::default_color().to_owned(),
        }
    }
}

/// Per-import counters and human-readable error strings.
#[derive(Debug, Clone, Default, Serialize)]
pub struct IcsImportResult {
    pub added: usize,
    pub updated: usize,
    pub skipped: usize,
    pub errors: Vec<String>,
}

use serde::Serialize;

/// One imported event, paired with the iCalendar UID that was
/// extracted (or generated) so the command layer can dedupe.
#[derive(Debug, Clone, Serialize)]
pub struct ImportedEvent {
    pub event: CalendarEvent,
    pub uid: String,
    /// UID of the series this event replaces one occurrence of.
    pub series_uid: Option<String>,
}

/// Parse an ICS string and return parsed events plus a per-call
/// result struct (counters + errors).
///
/// The function never returns an `Err` for a malformed line; it
/// collects the error into `IcsImportResult::errors` and continues.
/// It only returns `Err` for catastrophic failures (no `VEVENT`s
/// could be located at all, or the input is empty).
pub fn import_calendar(
    ics: &str,
    opts: &IcsImportOptions,
) -> Result<(Vec<ImportedEvent>, IcsImportResult), AetherError> {
    let mut result = IcsImportResult::default();
    let mut out = Vec::new();

    if ics.trim().is_empty() {
        return Err(AetherError::InvalidInput("empty ICS input".to_owned()));
    }

    let events = parse_vevents(ics, &mut result.errors);
    if events.is_empty() && result.errors.is_empty() {
        return Err(AetherError::InvalidInput(
            "no VEVENT blocks found".to_owned(),
        ));
    }

    let now = Utc::now().to_rfc3339();
    let mut overrides = Vec::new();
    for parsed in events {
        let uid = parsed
            .uid
            .clone()
            .unwrap_or_else(|| format!("{}@aether-os.local", uuid::Uuid::new_v4()));
        let mut all_day = parsed.all_day;
        let start = parsed.start.clone();
        let mut end = parsed.end.clone();

        if start.is_empty() {
            result
                .errors
                .push(format!("line {}: missing DTSTART", parsed.first_line));
            continue;
        }
        if end.is_empty() {
            end = start.clone();
        }
        if all_day && !is_date_only(&start) {
            // Misformed: treat as timed anyway by re-encoding.
            all_day = false;
        }
        if !all_day && is_date_only(&start) {
            all_day = true;
        }

        let title = if parsed.summary.is_empty() {
            "(untitled)".to_owned()
        } else {
            parsed.summary.clone()
        };
        let start_wall = if all_day {
            parse_date(&start).and_then(|d| d.and_hms_opt(0, 0, 0))
        } else {
            local_wall(&start)
        };

        let mut rule = None;
        if let (Some((value, line)), Some(wall)) = (&parsed.rrule, start_wall) {
            match parse_rrule(value, wall) {
                Ok(parsed_rule) => rule = Some(parsed_rule),
                Err(part) => result.errors.push(format!(
                    "line {line}: \"{title}\": unsupported repeat rule ({part}); imported as a single event"
                )),
            }
        }
        if parsed.rdate {
            result.errors.push(format!(
                "line {}: \"{title}\": extra dates (RDATE) are not supported and were left out",
                parsed.first_line
            ));
        }
        let exceptions = if rule.is_some() {
            parsed
                .exdates
                .iter()
                .filter_map(|v| local_date(v))
                .collect()
        } else {
            Vec::new()
        };

        let event = CalendarEvent {
            id: uuid::Uuid::new_v4().to_string(),
            uid: uid.clone(),
            title,
            description: parsed.description,
            all_day,
            start,
            end,
            due: None,
            color: parsed.color.unwrap_or_else(|| opts.default_color.clone()),
            tags: parsed.tags,
            attendees: parsed.attendees,
            location: parsed.location,
            source_note_path: parsed.source_note_path,
            created_at: now.clone(),
            updated_at: now.clone(),
            recurrence: rule,
            exceptions,
            recurring_event_id: None,
        };

        match parsed.recurrence_id {
            Some(value) => overrides.push((event, value, parsed.cancelled)),
            None => out.push(ImportedEvent {
                event,
                uid,
                series_uid: None,
            }),
        }
    }

    // Changed or cancelled single occurrences: skip that date in the series
    // and keep a changed one as its own event.
    for (mut event, recurrence_id, cancelled) in overrides {
        let series_uid = event.uid.clone();
        if let Some(date) = local_date(&recurrence_id) {
            if let Some(master) = out
                .iter_mut()
                .find(|i| i.uid == series_uid && i.event.recurrence.is_some())
            {
                master.event.exceptions.push(date);
            }
        }
        if cancelled {
            continue;
        }
        let uid = format!("{series_uid}#{}", recurrence_id.trim());
        event.uid = uid.clone();
        event.recurrence = None;
        event.exceptions.clear();
        out.push(ImportedEvent {
            event,
            uid,
            series_uid: Some(series_uid),
        });
    }

    Ok((out, result))
}

/// Local `YYYY-MM-DD` of an iCalendar date or date-time value.
fn local_date(value: &str) -> Option<String> {
    let (normalized, date_only) = normalize_dt(value)?;
    if date_only {
        return Some(normalized);
    }
    local_wall(&normalized).map(|w| w.date().format("%Y-%m-%d").to_string())
}

/// Write parsed events into the store, deduplicating by UID.
pub fn apply_import(
    calendar: &Calendar,
    parsed: Vec<ImportedEvent>,
    overwrite_existing: bool,
    result: &mut IcsImportResult,
) -> Result<(), AetherError> {
    for imported in parsed {
        let existing = calendar.get_by_uid(&imported.uid)?;
        if existing.is_some() && !overwrite_existing {
            result.skipped += 1;
            continue;
        }
        let mut event = imported.event;
        if let Some(series_uid) = &imported.series_uid {
            event.recurring_event_id = calendar.get_by_uid(series_uid)?.map(|s| s.id);
        }
        let uid = event.uid.clone();
        let written = match existing {
            Some(existing) => calendar
                .update(&existing.id, update_patch(&event))
                .map(|_| false),
            None => calendar.insert(event).map(|_| true),
        };
        match written {
            Ok(true) => result.added += 1,
            Ok(false) => result.updated += 1,
            Err(e) => result.errors.push(format!("import failed for {uid}: {e}")),
        }
    }
    Ok(())
}

fn update_patch(event: &CalendarEvent) -> EventPatch {
    EventPatch {
        title: Some(event.title.clone()),
        description: Some(event.description.clone()),
        all_day: Some(event.all_day),
        start: Some(event.start.clone()),
        end: Some(event.end.clone()),
        due: Some(event.due.clone()),
        color: Some(event.color.clone()),
        tags: Some(event.tags.clone()),
        attendees: Some(event.attendees.clone()),
        location: Some(event.location.clone()),
        source_note_path: Some(event.source_note_path.clone()),
        recurrence: Some(event.recurrence.clone()),
        exceptions: Some(event.exceptions.clone()),
    }
}

fn is_date_only(s: &str) -> bool {
    s.len() == 10 && s.chars().all(|c| c.is_ascii_digit() || c == '-')
}

#[derive(Default, Debug)]
struct ParsedEvent {
    uid: Option<String>,
    summary: String,
    description: String,
    location: Option<String>,
    start: String,
    end: String,
    all_day: bool,
    tags: Vec<String>,
    attendees: Vec<String>,
    color: Option<String>,
    source_note_path: Option<String>,
    first_line: usize,
    /// Raw RRULE value and its line number.
    rrule: Option<(String, usize)>,
    exdates: Vec<String>,
    rdate: bool,
    recurrence_id: Option<String>,
    cancelled: bool,
}

/// Parse VEVENT blocks. Continues on per-line errors (recorded in
/// `errors`) but always returns whatever it successfully parsed.
fn parse_vevents(ics: &str, errors: &mut Vec<String>) -> Vec<ParsedEvent> {
    let mut events = Vec::new();
    let mut current: Option<ParsedEvent> = None;

    // Unfold CRLF/LF continuations (RFC 5545 §3.1).
    let unfolded = unfold(ics);

    for (idx, raw_line) in unfolded.lines().enumerate() {
        let line_no = idx + 1;
        let line = raw_line.trim_end_matches('\r');
        if line.is_empty() {
            continue;
        }
        let (key, value) = match split_property(line) {
            Some(kv) => kv,
            None => continue,
        };
        match key.as_str() {
            "BEGIN" if value == "VEVENT" => {
                current = Some(ParsedEvent {
                    first_line: line_no,
                    ..Default::default()
                });
            }
            "END" if value == "VEVENT" => {
                if let Some(p) = current.take() {
                    if !p.start.is_empty() {
                        events.push(p);
                    }
                    // Without a start the event was missing DTSTART or
                    // had a bad one; that error is already recorded.
                } else {
                    errors.push(format!("line {line_no}: END:VEVENT without BEGIN"));
                }
            }
            _ => {
                if let Some(p) = current.as_mut() {
                    apply_property(p, key.as_str(), value.as_str(), line_no, errors);
                }
            }
        }
    }

    events
}

/// RFC 5545 §3.1: a line break followed by a space or tab continues the line.
fn unfold(ics: &str) -> String {
    ics.replace("\r\n", "\n")
        .replace("\n ", "")
        .replace("\n\t", "")
}

fn split_property(line: &str) -> Option<(String, String)> {
    let colon = line.find(':')?;
    let key_part = &line[..colon];
    let value = line[colon + 1..].to_owned();
    // Strip parameters from the key (e.g. `DTSTART;VALUE=DATE:20261010`).
    let key = key_part
        .split(';')
        .next()
        .unwrap_or(key_part)
        .to_uppercase();
    Some((key, value))
}

fn apply_property(
    p: &mut ParsedEvent,
    key: &str,
    value: &str,
    line_no: usize,
    errors: &mut Vec<String>,
) {
    match key {
        "UID" => p.uid = Some(value.to_owned()),
        "SUMMARY" => p.summary = unescape(value),
        "DESCRIPTION" => p.description = unescape(value),
        "LOCATION" => p.location = Some(unescape(value)),
        "DTSTART" => {
            if let Some((s, date_only)) = normalize_dt(value) {
                p.start = s;
                p.all_day = date_only;
            } else {
                errors.push(format!("line {line_no}: bad DTSTART {value:?}"));
            }
        }
        "DTEND" => {
            if let Some((s, _)) = normalize_dt(value) {
                p.end = s;
            } else {
                errors.push(format!("line {line_no}: bad DTEND {value:?}"));
            }
        }
        "CATEGORIES" => {
            p.tags = split_list(value)
                .into_iter()
                .map(|s| unescape(s.trim()))
                .filter(|s| !s.is_empty())
                .collect();
        }
        "ATTENDEE" => {
            // Strip `mailto:` prefix.
            let addr = value
                .trim_start_matches("mailto:")
                .trim_start_matches("MAILTO:")
                .to_owned();
            if !addr.is_empty() {
                p.attendees.push(addr);
            }
        }
        "X-AETHER-COLOR" => p.color = Some(value.to_owned()),
        "X-AETHER-SOURCE-NOTE" => p.source_note_path = Some(value.to_owned()),
        "RRULE" => p.rrule = Some((value.to_owned(), line_no)),
        "EXDATE" => p.exdates.extend(value.split(',').map(str::to_owned)),
        "RDATE" => p.rdate = true,
        "RECURRENCE-ID" => p.recurrence_id = Some(value.to_owned()),
        "STATUS" => p.cancelled = value.eq_ignore_ascii_case("CANCELLED"),
        _ => {}
    }
}

/// Convert iCalendar date/datetime forms into our internal strings.
/// Returns `(value, is_date_only)`.
fn normalize_dt(raw: &str) -> Option<(String, bool)> {
    let v = raw.trim();
    if v.is_empty() {
        return None;
    }
    if v.len() == 8 && v.chars().all(|c| c.is_ascii_digit()) {
        // YYYYMMDD -> YYYY-MM-DD
        let formatted = format!("{}-{}-{}", &v[..4], &v[4..6], &v[6..8]);
        return Some((formatted, true));
    }
    if v.len() == 16 && v.is_ascii() && v.ends_with('Z') {
        // YYYYMMDDTHHMMSSZ -> RFC3339 UTC.
        let formatted = format!(
            "{}-{}-{}T{}:{}:{}+00:00",
            &v[..4],
            &v[4..6],
            &v[6..8],
            &v[9..11],
            &v[11..13],
            &v[13..15]
        );
        return Some((formatted, false));
    }
    if v.len() == 15 && v.is_ascii() && v.as_bytes()[8] == b'T' {
        // Floating (or TZID) time: local wall clock.
        let naive = NaiveDateTime::parse_from_str(v, FLOATING).ok()?;
        let local = Local.from_local_datetime(&naive).earliest().or_else(|| {
            Local
                .from_local_datetime(&(naive + chrono::Duration::hours(1)))
                .earliest()
        })?;
        return Some((local.to_rfc3339(), false));
    }
    // Already RFC3339 (e.g. from re-import of our own export).
    if v.contains('T') && (v.contains('+') || v.contains("Z") || v.contains('-')) {
        return Some((v.to_owned(), false));
    }
    None
}

/// Split a list value at commas that are not escaped.
fn split_list(value: &str) -> Vec<String> {
    let mut parts = vec![String::new()];
    let mut escaped = false;
    for ch in value.chars() {
        if ch == ',' && !escaped {
            parts.push(String::new());
            continue;
        }
        escaped = ch == '\\' && !escaped;
        if let Some(last) = parts.last_mut() {
            last.push(ch);
        }
    }
    parts
}

fn unescape(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut chars = s.chars();
    while let Some(ch) = chars.next() {
        if ch != '\\' {
            out.push(ch);
            continue;
        }
        match chars.next() {
            Some('n' | 'N') => out.push('\n'),
            Some(next) => out.push(next),
            None => out.push('\\'),
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_event(title: &str) -> CalendarEvent {
        CalendarEvent {
            id: "abc-123".to_owned(),
            uid: "abc-123@aether-os.local".to_owned(),
            title: title.to_owned(),
            description: "Discuss roadmap".to_owned(),
            all_day: false,
            start: "2026-10-10T14:00:00+02:00".to_owned(),
            end: "2026-10-10T15:00:00+02:00".to_owned(),
            due: None,
            color: "#3b82f6".to_owned(),
            tags: vec!["work".to_owned(), "planning".to_owned()],
            attendees: vec![],
            location: Some("Room 7".to_owned()),
            source_note_path: None,
            created_at: "2026-09-01T00:00:00+00:00".to_owned(),
            updated_at: "2026-09-01T00:00:00+00:00".to_owned(),
            ..CalendarEvent::default()
        }
    }

    #[test]
    fn round_trip_preserves_key_fields() {
        let original = sample_event("Roadmap review");
        let opts = IcsExportOptions::default();
        let ics = export_calendar(std::slice::from_ref(&original), &opts);
        eprintln!("ICS:\n{}", ics);
        assert!(ics.contains("BEGIN:VCALENDAR"));
        assert!(ics.contains("BEGIN:VEVENT"));
        assert!(ics.contains("SUMMARY:Roadmap review"));
        assert!(ics.contains("X-AETHER-COLOR:#3b82f6"));

        let (imported, result) =
            import_calendar(&ics, &IcsImportOptions::default()).expect("parse");
        assert!(result.errors.is_empty(), "errors: {:?}", result.errors);
        assert_eq!(imported.len(), 1);
        let ev = &imported[0].event;
        assert_eq!(ev.title, original.title);
        assert_eq!(ev.color, original.color);
        assert_eq!(ev.all_day, original.all_day);
        assert_eq!(ev.location, original.location);
        assert_eq!(ev.tags, original.tags);
        // UID round-trip
        assert_eq!(imported[0].uid, original.uid);
    }

    #[test]
    fn export_all_day_event_uses_date_form() {
        let mut ev = sample_event("Holiday");
        ev.all_day = true;
        ev.start = "2026-10-10".to_owned();
        ev.end = "2026-10-11".to_owned();
        let ics = export_calendar(&[ev], &IcsExportOptions::default());
        assert!(ics.contains("DTSTART;VALUE=DATE:20261010"));
        assert!(ics.contains("DTEND;VALUE=DATE:20261011"));
    }

    #[test]
    fn rejects_empty_input() {
        let err = import_calendar("", &IcsImportOptions::default()).expect_err("must reject");
        assert!(err.to_string().contains("empty"));
    }

    #[test]
    fn imports_without_colour_get_the_teal_default_and_keep_their_own() {
        let ics = "BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:c1@aether-os.local\r\nDTSTART:20261010T090000Z\r\nDTEND:20261010T100000Z\r\nSUMMARY:No colour\r\nEND:VEVENT\r\nBEGIN:VEVENT\r\nUID:c2@aether-os.local\r\nDTSTART:20261011T090000Z\r\nDTEND:20261011T100000Z\r\nSUMMARY:Purple\r\nX-AETHER-COLOR:#7c3aed\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n";
        assert_eq!(IcsImportOptions::default().default_color, "#0f9d8a");
        let (imported, result) = import_calendar(ics, &IcsImportOptions::default()).expect("parse");
        assert!(result.errors.is_empty(), "errors: {:?}", result.errors);
        let colour_of = |uid: &str| {
            imported
                .iter()
                .find(|i| i.uid == uid)
                .map(|i| i.event.color.clone())
                .expect("event")
        };
        assert_eq!(colour_of("c1@aether-os.local"), "#0f9d8a");
        assert_eq!(colour_of("c2@aether-os.local"), "#7c3aed");
    }

    fn vevent(body: &str) -> String {
        format!("BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\n{body}\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n")
    }

    fn series() -> CalendarEvent {
        CalendarEvent {
            // Local wall-clock input, so the test holds in any time zone.
            start: normalize_dt("20260310T090000").expect("start").0,
            end: normalize_dt("20260310T100000").expect("end").0,
            description: "Ünïcode, semi; back\\slash\nsecond line 🎉 ".repeat(4),
            recurrence: Some(Recurrence {
                freq: Freq::Weekly,
                interval: 2,
                by_weekday: vec![1, 3],
                until: Some("2027-03-31".to_owned()),
                count: None,
            }),
            exceptions: vec!["2026-03-12".to_owned(), "2026-03-24".to_owned()],
            attendees: vec!["a@x.de".to_owned(), "b@x.de".to_owned()],
            ..sample_event("Jour fixe")
        }
    }

    #[test]
    fn a_series_round_trips_through_rrule_and_exdate() {
        let original = series();
        let ics = export_calendar(
            std::slice::from_ref(&original),
            &IcsExportOptions::default(),
        );
        assert!(ics.contains("DTSTART:20260310T090000\r\n"), "{ics}");
        assert!(ics.contains("RRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=TU,TH;UNTIL=20270331T235959"));
        assert!(ics.lines().all(|l| l.len() <= 75), "{ics}");

        let (imported, result) =
            import_calendar(&ics, &IcsImportOptions::default()).expect("parse");
        assert!(result.errors.is_empty(), "{:?}", result.errors);
        let event = &imported[0].event;
        assert_eq!(event.recurrence, original.recurrence);
        assert_eq!(event.exceptions, original.exceptions);
        assert_eq!(event.description, original.description);
        assert_eq!(event.attendees, original.attendees);
        assert_eq!(event.start, original.start);
    }

    #[test]
    fn unsupported_rules_become_single_events_with_a_message() {
        for rule in [
            "FREQ=MONTHLY;BYDAY=2TU",
            "FREQ=MONTHLY;BYSETPOS=-1;BYDAY=FR",
            "FREQ=HOURLY",
            "FREQ=MONTHLY;BYMONTHDAY=-1",
        ] {
            let ics = vevent(&format!(
                "UID:r1\r\nDTSTART:20261010T090000Z\r\nSUMMARY:Büro\r\nRRULE:{rule}\r\nEXDATE:20261110T090000Z"
            ));
            let (imported, result) =
                import_calendar(&ics, &IcsImportOptions::default()).expect("parse");
            assert_eq!(imported.len(), 1, "{rule}");
            assert_eq!(imported[0].event.title, "Büro");
            assert!(imported[0].event.recurrence.is_none(), "{rule}");
            assert!(imported[0].event.exceptions.is_empty());
            assert!(result.errors[0].contains("single event"), "{rule}");
        }
    }

    #[test]
    fn redundant_by_parts_and_counts_are_read() {
        let ics = vevent(
            "UID:r2\r\nDTSTART;VALUE=DATE:20261010\r\nSUMMARY:Miete\r\nRRULE:FREQ=MONTHLY;BYMONTHDAY=10;COUNT=3;WKST=SU",
        );
        let (imported, result) =
            import_calendar(&ics, &IcsImportOptions::default()).expect("parse");
        assert!(result.errors.is_empty(), "{:?}", result.errors);
        let rule = imported[0].event.recurrence.clone().expect("rule");
        assert_eq!((rule.freq, rule.count), (Freq::Monthly, Some(3)));
    }

    #[test]
    fn importing_twice_adds_nothing_and_moved_occurrences_are_detached() {
        let dir = tempfile::tempdir().expect("dir");
        let calendar = Calendar::new(dir.path()).expect("calendar");
        let ics = "BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:g1\r\nDTSTART:20261005T090000\r\nSUMMARY:Standup\r\nRRULE:FREQ=WEEKLY\r\nEND:VEVENT\r\nBEGIN:VEVENT\r\nUID:g1\r\nRECURRENCE-ID:20261012T090000\r\nDTSTART:20261013T110000\r\nSUMMARY:Standup (moved)\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n";
        for (added, skipped) in [(2, 0), (0, 2)] {
            let (parsed, mut result) =
                import_calendar(ics, &IcsImportOptions::default()).expect("parse");
            apply_import(&calendar, parsed, false, &mut result).expect("apply");
            assert_eq!((result.added, result.skipped), (added, skipped));
        }
        let events = calendar.list().expect("list");
        let series = events
            .iter()
            .find(|e| e.recurrence.is_some())
            .expect("series");
        let moved = events
            .iter()
            .find(|e| e.recurrence.is_none())
            .expect("moved");
        assert_eq!(series.uid, "g1");
        assert_eq!(series.exceptions, vec!["2026-10-12"]);
        assert_eq!(
            moved.recurring_event_id.as_deref(),
            Some(series.id.as_str())
        );
    }
}
