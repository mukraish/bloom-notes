//! Reminders on notes: a date ("2026-12-18") or a date and time
//! ("2026-12-18T15:00"), and optionally a repeat ("day", "weekday", "week",
//! "month"). Both forms sort as text, so "is it due?" is a comparison with
//! now written the same way.

use chrono::{Datelike, Duration, Local, Months, NaiveDate, NaiveDateTime, NaiveTime, Weekday};

/// Now, written the way reminders are.
pub fn now_key() -> String {
    Local::now().format("%Y-%m-%dT%H:%M").to_string()
}

/// Due now or earlier. A date-only reminder is due from the start of its day.
pub fn is_due(remind: &str, now: &str) -> bool {
    !remind.is_empty() && remind <= now
}

const REPEATS: [&str; 4] = ["day", "weekday", "week", "month"];

pub fn valid_repeat(every: &str) -> bool {
    REPEATS.contains(&every)
}

fn parse(r: &str) -> Option<(NaiveDateTime, bool)> {
    if let Ok(dt) = NaiveDateTime::parse_from_str(r, "%Y-%m-%dT%H:%M") {
        return Some((dt, true));
    }
    NaiveDate::parse_from_str(r, "%Y-%m-%d").ok().map(|d| (d.and_time(NaiveTime::MIN), false))
}

fn step(t: NaiveDateTime, every: &str) -> NaiveDateTime {
    match every {
        "day" => t + Duration::days(1),
        "weekday" => {
            let mut n = t + Duration::days(1);
            while matches!(n.weekday(), Weekday::Sat | Weekday::Sun) {
                n += Duration::days(1);
            }
            n
        }
        "week" => t + Duration::days(7),
        _ => t.checked_add_months(Months::new(1)).unwrap_or(t + Duration::days(30)),
    }
}

/// The next time a repeating reminder comes round after `now`, in the same form.
pub fn next(remind: &str, every: &str, now: &str) -> Option<String> {
    let (mut t, timed) = parse(remind)?;
    let (now_t, _) = parse(now)?;
    let fmt = |t: NaiveDateTime| if timed { t.format("%Y-%m-%dT%H:%M").to_string() } else { t.format("%Y-%m-%d").to_string() };
    for _ in 0..2000 {
        t = step(t, every);
        // a date-only one is "past" once its day has started
        if t > now_t || (!timed && t.date() > now_t.date()) {
            return Some(fmt(t));
        }
    }
    None
}

/// `minutes` from now, as a timed reminder.
pub fn later(minutes: i64) -> String {
    (Local::now() + Duration::minutes(minutes)).format("%Y-%m-%dT%H:%M").to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn dates_and_times_compare_as_text() {
        assert!(is_due("2026-12-17", "2026-12-17T08:00"));
        assert!(is_due("2026-12-17T08:00", "2026-12-17T08:00"));
        assert!(!is_due("2026-12-17T09:00", "2026-12-17T08:59"));
        assert!(!is_due("2026-12-18", "2026-12-17T23:59"));
        assert!(!is_due("", "2026-12-17T23:59"));
    }

    #[test]
    fn repeats_come_round_after_now() {
        // Thursday 17 Dec 2026, 10:00
        let now = "2026-12-17T10:00";
        assert_eq!(next("2026-12-17T09:00", "day", now).as_deref(), Some("2026-12-18T09:00"));
        assert_eq!(next("2026-12-17T11:00", "day", now).as_deref(), Some("2026-12-18T11:00"));
        assert_eq!(next("2026-12-10", "week", now).as_deref(), Some("2026-12-24"));
        // Friday → Monday
        assert_eq!(next("2026-12-18T09:00", "weekday", "2026-12-18T10:00").as_deref(), Some("2026-12-21T09:00"));
        assert_eq!(next("2026-11-30", "month", now).as_deref(), Some("2026-12-30"));
        assert!(valid_repeat("week") && !valid_repeat("fortnight"));
    }
}
