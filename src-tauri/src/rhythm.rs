//! Your working rhythm, learned from when you write: when your day usually
//! starts and ends, which days you work, and habits such as writing during or
//! right after meetings, or around lunch. It times the morning brief, the
//! end-of-day wrap-up and the after-meeting nudge.

use chrono::{Datelike, NaiveDate, NaiveDateTime, NaiveTime, Timelike};
use serde::Serialize;
use std::collections::BTreeMap;

/// How far back to look.
const WINDOW_DAYS: i64 = 60;
/// Fewer days than this and the defaults stand.
const ENOUGH_DAYS: usize = 5;

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct Rhythm {
    /// Learned from enough days to trust (otherwise 9:00 to 17:00, Monday to Friday).
    pub enough: bool,
    pub days_seen: usize,
    /// "HH:MM", local.
    pub start: String,
    pub end: String,
    /// 1 = Monday … 7 = Sunday.
    pub workdays: Vec<u32>,
    /// Share of your writing in each hour of the day, 0..1.
    pub hours: Vec<f32>,
    /// Of notes tied to a meeting: written while it ran, and within 30 minutes after.
    pub during_meetings: u32,
    pub after_meetings: u32,
    /// Share of your writing between 11:30 and 13:30.
    pub lunch: u32,
    /// Plain sentences about how you work.
    pub habits: Vec<String>,
}

/// A note tied to a meeting: when it was started, and when the meeting ran.
pub struct MeetingNote {
    pub created: NaiveDateTime,
    pub start: NaiveDateTime,
    pub end: NaiveDateTime,
}

fn median(mut v: Vec<u32>) -> Option<u32> {
    if v.is_empty() {
        return None;
    }
    v.sort();
    Some(v[v.len() / 2])
}

/// Minutes after midnight, rounded to five, as "HH:MM".
pub fn hhmm(mins: u32) -> String {
    let m = ((mins + 2) / 5 * 5).min(23 * 60 + 55);
    format!("{:02}:{:02}", m / 60, m % 60)
}

pub fn minutes(t: &str) -> Option<u32> {
    let (h, m) = t.trim().split_once(':')?;
    let (h, m): (u32, u32) = (h.parse().ok()?, m.parse().ok()?);
    (h < 24 && m < 60).then_some(h * 60 + m)
}

fn clock(mins: u32) -> String {
    NaiveTime::from_hms_opt(mins / 60, mins % 60, 0).map(|t| t.format("%-I:%M %p").to_string()).unwrap_or_default()
}

/// What `moments` (local times you wrote) say about your days.
pub fn learn(moments: &[NaiveDateTime], meetings: &[MeetingNote], today: NaiveDate) -> Rhythm {
    let from = today - chrono::Duration::days(WINDOW_DAYS);
    let recent: Vec<&NaiveDateTime> = moments.iter().filter(|m| m.date() >= from && m.date() <= today).collect();

    let mut by_day: BTreeMap<NaiveDate, Vec<u32>> = BTreeMap::new();
    for m in &recent {
        by_day.entry(m.date()).or_default().push(m.hour() * 60 + m.minute());
    }
    // Workdays: weekdays you write on at least a quarter as often as your busiest one.
    let mut per_weekday = [0usize; 8];
    for d in by_day.keys() {
        per_weekday[d.weekday().number_from_monday() as usize] += 1;
    }
    let busiest = *per_weekday.iter().max().unwrap_or(&0);
    let enough = by_day.len() >= ENOUGH_DAYS;
    let workdays: Vec<u32> = if enough { (1..=7).filter(|&d| per_weekday[d as usize] * 4 >= busiest && per_weekday[d as usize] > 0).collect() } else { (1..=5).collect() };

    let work_days: Vec<&Vec<u32>> = by_day.iter().filter(|(d, _)| workdays.contains(&d.weekday().number_from_monday())).map(|(_, v)| v).collect();
    let start = median(work_days.iter().filter_map(|v| v.iter().min().copied()).collect()).filter(|_| enough).unwrap_or(9 * 60);
    let end = median(work_days.iter().filter_map(|v| v.iter().max().copied()).collect()).filter(|_| enough).unwrap_or(17 * 60).max(start + 60);

    let mut hours = vec![0f32; 24];
    for m in &recent {
        hours[m.hour() as usize] += 1.0;
    }
    let total = recent.len().max(1) as f32;
    hours.iter_mut().for_each(|h| *h /= total);
    let lunch = recent.iter().filter(|m| (690..810).contains(&(m.hour() * 60 + m.minute()))).count() as f32 / total;
    let evening = recent.iter().filter(|m| m.hour() * 60 + m.minute() > end + 60).count() as f32 / total;

    let recent_meetings: Vec<&MeetingNote> = meetings.iter().filter(|n| n.created.date() >= from).collect();
    let pct = |n: usize| if recent_meetings.is_empty() { 0 } else { (n * 100 / recent_meetings.len()) as u32 };
    let during = pct(recent_meetings.iter().filter(|n| n.created >= n.start - chrono::Duration::minutes(5) && n.created <= n.end).count());
    let after = pct(recent_meetings.iter().filter(|n| n.created > n.end && n.created <= n.end + chrono::Duration::minutes(30)).count());

    let mut habits = vec![];
    if enough {
        habits.push(format!("You usually start writing around {} and wrap up around {}.", clock(start), clock(end)));
        let peak = hours.iter().enumerate().max_by(|a, b| a.1.total_cmp(b.1)).map(|(h, _)| h as u32).unwrap_or(9);
        habits.push(format!("Your busiest hour for notes is {}.", clock(peak * 60)));
    }
    if recent_meetings.len() >= 3 {
        if during >= 40 {
            habits.push(format!("You take notes during meetings ({during}% of meeting notes)."));
        }
        if after >= 25 {
            habits.push(format!("You often write right after a meeting ends ({after}%)."));
        }
        if during < 40 && after < 25 {
            habits.push("Most meetings don't get notes until later: a nudge after each one can help.".into());
        }
    }
    if lunch >= 0.15 {
        habits.push("You often write around lunch.".into());
    }
    if evening >= 0.1 {
        habits.push("You sometimes catch up in the evening.".into());
    }

    Rhythm {
        enough,
        days_seen: by_day.len(),
        start: hhmm(start),
        end: hhmm(end),
        workdays,
        hours,
        during_meetings: during,
        after_meetings: after,
        lunch: (lunch * 100.0) as u32,
        habits,
    }
}

/// When a prompt should come, and whether it should come at all, learned from
/// how you've answered it: `history` is (day, minute, action), newest first.
#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct PromptPlan {
    /// Minutes after midnight.
    pub at: u32,
    /// Moved from the default to when you actually use it.
    pub moved: bool,
    /// Paused after being ignored again and again.
    pub paused: bool,
}

/// How many prompts in a row can go unanswered before the Gardener backs off.
const IGNORED_IN_A_ROW: usize = 5;

pub fn plan(default_at: u32, history: &[(String, u32, String)], today: &str) -> PromptPlan {
    let used = |a: &str| a == "opened" || a == "done";
    // When you open or finish it on your own: three or more times, and it moves there.
    let times: Vec<u32> = history.iter().filter(|(_, _, a)| used(a)).take(20).map(|(_, m, _)| *m).collect();
    let (at, moved) = match median(times.clone()) {
        Some(m) if times.len() >= 3 && m.abs_diff(default_at) >= 15 => (m.saturating_sub(5), true),
        _ => (default_at, false),
    };
    // Days it was shown, newest first, and whether you used it that day.
    let mut days: Vec<(&str, bool)> = vec![];
    for (d, _, a) in history {
        if d == today {
            continue;
        }
        match days.iter_mut().find(|(x, _)| x == d) {
            Some(e) => e.1 |= used(a),
            None => days.push((d, used(a))),
        }
    }
    let shown_days: Vec<bool> = days.iter().map(|(_, u)| *u).collect();
    let ignored = shown_days.iter().take_while(|u| !**u).count();
    // A week off after a run of ignored prompts, then it tries again.
    let last_shown = days.first().map(|(d, _)| *d).unwrap_or("");
    let paused = ignored >= IGNORED_IN_A_ROW && NaiveDate::parse_from_str(last_shown, "%Y-%m-%d").ok().zip(NaiveDate::parse_from_str(today, "%Y-%m-%d").ok()).is_some_and(|(l, t)| (t - l).num_days() < 7);
    PromptPlan { at, moved, paused }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn at(d: &str, t: &str) -> NaiveDateTime {
        NaiveDateTime::parse_from_str(&format!("{d} {t}"), "%Y-%m-%d %H:%M").unwrap()
    }

    #[test]
    fn learns_start_end_and_workdays() {
        // Two weeks of weekdays: start 8:40–8:50, last note 17:20–17:35, plus lunch notes.
        let mut m = vec![];
        for day in ["2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04", "2026-12-07", "2026-12-08", "2026-12-09", "2026-12-10", "2026-12-11"] {
            m.extend([at(day, "08:45"), at(day, "12:10"), at(day, "12:40"), at(day, "17:30")]);
        }
        let r = learn(&m, &[], NaiveDate::from_ymd_opt(2026, 12, 12).unwrap());
        assert!(r.enough);
        assert_eq!((r.start.as_str(), r.end.as_str()), ("08:45", "17:30"));
        assert_eq!(r.workdays, vec![1, 2, 3, 4, 5]);
        assert!(r.lunch >= 40 && r.habits.iter().any(|h| h.contains("lunch")));
    }

    #[test]
    fn knows_meeting_habits_and_falls_back_without_history() {
        let mt = |c: &str| MeetingNote { created: at("2026-12-10", c), start: at("2026-12-10", "10:00"), end: at("2026-12-10", "10:30") };
        let r = learn(&[at("2026-12-10", "10:40")], &[mt("10:40"), mt("10:45"), mt("10:05")], NaiveDate::from_ymd_opt(2026, 12, 12).unwrap());
        assert!(!r.enough);
        assert_eq!((r.start.as_str(), r.end.as_str(), r.workdays.len()), ("09:00", "17:00", 5));
        assert_eq!((r.during_meetings, r.after_meetings), (33, 66));
        assert!(r.habits.iter().any(|h| h.contains("right after")));
        assert_eq!(minutes("08:45"), Some(525));
    }

    #[test]
    fn prompts_follow_you_and_back_off() {
        let h = |rows: &[(&str, u32, &str)]| rows.iter().map(|(d, m, a)| (d.to_string(), *m, a.to_string())).collect::<Vec<_>>();
        // You wrap up around 17:40 although it asks at 17:00: it moves.
        let used = h(&[("2026-12-11", 1060, "done"), ("2026-12-10", 1065, "done"), ("2026-12-09", 1055, "done")]);
        assert_eq!(plan(1020, &used, "2026-12-12"), PromptPlan { at: 1055, moved: true, paused: false });
        // Five days shown and never used: a week's rest.
        let ignored = h(&[("2026-12-11", 1020, "shown"), ("2026-12-10", 1020, "shown"), ("2026-12-09", 1020, "shown"), ("2026-12-08", 1020, "shown"), ("2026-12-07", 1020, "shown")]);
        assert!(plan(1020, &ignored, "2026-12-12").paused);
        assert!(!plan(1020, &ignored, "2026-12-20").paused, "and tries again after the week");
    }
}
