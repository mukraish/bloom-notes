//! Automations: everything Bloom does on its own, each with its own switch
//! and schedule. Some are built in (tending, backups, the morning brief, the
//! daily and weekly reports); you can add more scheduled reports, each about
//! everything or about one bed, theme or person.

use crate::app::App;
use crate::error::Result;
use crate::workflows::Scope;
use chrono::{Datelike, Duration, Local, NaiveDate, NaiveDateTime};
use serde::{Deserialize, Serialize};

/// When an automation runs.
#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum When {
    /// Every so many minutes.
    Every,
    /// At a time, on chosen weekdays.
    Daily,
    /// One weekday, at a time.
    Weekly,
    /// One day of the month, at a time.
    Monthly,
    /// At the time the Gardener learns from you (or one you set).
    Learned,
    /// As things happen (meetings, reminders).
    Live,
}

/// Your choices for one automation. Anything left at its zero value uses the default.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct AutoSetting {
    pub on: bool,
    /// "HH:MM"; empty means the default (or, for learned ones, the Gardener's choice).
    pub at: String,
    /// 1 = Monday … 7 = Sunday.
    pub days: Vec<u32>,
    /// Minutes, for Every.
    pub every: u64,
    /// 1–7 for Weekly.
    pub weekday: u32,
    /// 1–28 for Monthly.
    pub monthday: u32,
    /// The automation's own number (days untouched, minutes before a meeting…).
    pub amount: u32,
    /// A report you added: which kind, and about what.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub report: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub scope: Option<Scope>,
    /// Daily, Weekly or Monthly, for a report you added.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub when: Option<String>,
}

struct Def {
    id: &'static str,
    group: &'static str,
    icon: &'static str,
    name: &'static str,
    blurb: &'static str,
    when: When,
    on: bool,
    at: &'static str,
    days: &'static [u32],
    every: u64,
    weekday: u32,
    monthday: u32,
    /// What `amount` means, and its default.
    amount: Option<(&'static str, u32)>,
}

const WEEKDAYS: &[u32] = &[1, 2, 3, 4, 5];
const ALL_DAYS: &[u32] = &[1, 2, 3, 4, 5, 6, 7];

const fn def(id: &'static str, group: &'static str, icon: &'static str, name: &'static str, blurb: &'static str, when: When) -> Def {
    Def { id, group, icon, name, blurb, when, on: true, at: "", days: WEEKDAYS, every: 0, weekday: 0, monthday: 0, amount: None }
}

fn defs() -> Vec<Def> {
    vec![
        // The garden
        Def { every: 15, ..def("tend", "garden", "🧑‍🌾", "Tend new notes", "Sort, name and tag notes you've written, and suggest to-dos and links.", When::Every) },
        Def { at: "06:00", days: ALL_DAYS, ..def("summaries", "garden", "🌿", "Refresh summaries", "Rewrite every out-of-date field and bed summary (a few also refresh after each tend).", When::Daily) },
        Def { every: 30, ..def("sync", "garden", "☁️", "Back up to GitHub", "Commit and push your garden to your backup repository.", When::Every) },
        Def { on: false, weekday: 7, at: "08:00", amount: Some(("days untouched", 60)), ..def("mulch", "garden", "🍂", "Rest quiet notes", "Put notes you haven't touched in a while under mulch (no open to-dos, not pinned or kept). Writing in one wakes it.", When::Weekly) },
        Def { on: false, at: "07:00", days: ALL_DAYS, ..def("tidy", "garden", "🧹", "Compost empty notes", "Move notes left empty for a day to compost (you can restore them).", When::Daily) },
        // Your day
        def("morning_brief", "day", "☀️", "Morning brief", "Yesterday, this week, today's meetings, focus and what's due.", When::Learned),
        def("wrapup", "day", "🌇", "End-of-day wrap-up", "What you did, filled in for you; add what's missing and tomorrow's focus.", When::Learned),
        Def { amount: Some(("minutes before", 10)), ..def("meeting_prep", "day", "📋", "Meeting prep", "Before a meeting: your last notes with those people and what's still open.", When::Live) },
        def("meeting_nudge", "day", "📝", "After-meeting nudge", "When a meeting ends with no notes, a nudge to jot it down.", When::Live),
        def("reminders", "day", "🔔", "Note reminders", "The reminders you set on notes, when they come due.", When::Live),
        // Nudges
        Def { at: "09:00", ..def("garden_nudge", "nudges", "🌱", "Tending nudge", "The note that most needs you: wilting, tangled or overgrown.", When::Daily) },
        Def { at: "09:00", ..def("practice", "nudges", "🔁", "Practice", "A point from your practice notes, to keep it fresh.", When::Daily) },
        Def { at: "09:00", ..def("threads", "nudges", "🔦", "Loose threads", "Something talked about but never turned into a to-do.", When::Daily) },
        Def { on: false, at: "10:00", ..def("overdue", "nudges", "⏰", "Overdue to-dos", "A count of overdue to-dos, with the oldest first.", When::Daily) },
        Def { on: false, weekday: 5, at: "15:00", ..def("weekly_tidy", "nudges", "🧹", "Weekly tidy", "Friday: likely duplicates, notes that could rest, and mentions that could be links. Suggestions only; nothing changes.", When::Weekly) },
        Def { on: false, weekday: 1, at: "08:30", ..def("week_ahead", "nudges", "🔭", "Week ahead", "Monday: what's due this week, and reminders coming up.", When::Weekly) },
        // Reports (about everything; add more below for a bed, theme or person)
        Def { on: false, at: "17:00", ..def("daily_report", "reports", "🌇", "Daily report · everything", "The Gardener writes up the day across all your notes.", When::Daily) },
        Def { on: false, weekday: 5, at: "15:00", ..def("weekly_report", "reports", "🗓️", "Weekly summary · everything", "The week's progress, decisions and what's next.", When::Weekly) },
        Def { on: false, monthday: 1, at: "09:00", ..def("value_report", "reports", "💰", "Value & savings · everything", "Each month: the value you delivered, for reviews and promotions.", When::Monthly) },
    ]
}

/// Your setting for an automation, with defaults (and older settings) filled in.
pub fn setting(a: &crate::almanac::Almanac, id: &str) -> AutoSetting {
    let stored = a.automations.get(id).cloned();
    let Some(d) = defs().into_iter().find(|d| d.id == id) else {
        return stored.unwrap_or_default();
    };
    // Before automations had their own settings, a few lived elsewhere in the Almanac.
    let legacy_on = match id {
        "tend" => a.auto_tend,
        "sync" => a.auto_sync,
        "summaries" => a.auto_summaries,
        "daily_report" => a.auto_daily_report,
        "weekly_report" => a.auto_weekly_report,
        "morning_brief" => a.rhythm.morning_brief,
        "wrapup" => a.rhythm.wrapup,
        "meeting_nudge" => a.rhythm.meeting_nudge,
        _ => d.on,
    };
    let mut s = stored.clone().unwrap_or(AutoSetting { on: legacy_on, ..Default::default() });
    if s.every == 0 {
        s.every = match id {
            "tend" if stored.is_none() => a.tend_every_minutes,
            "sync" if stored.is_none() => a.sync_every_minutes,
            _ => d.every,
        }
        .max(if d.when == When::Every { 5 } else { 0 });
    }
    if s.at.is_empty() && stored.is_none() {
        s.at = match id {
            "morning_brief" => a.rhythm.morning_at.clone(),
            "wrapup" => a.rhythm.wrapup_at.clone(),
            _ => d.at.to_string(),
        };
    } else if s.at.is_empty() && d.when != When::Learned {
        s.at = d.at.to_string();
    }
    if s.days.is_empty() && d.when == When::Daily {
        s.days = d.days.to_vec();
    }
    if s.weekday == 0 {
        s.weekday = d.weekday;
    }
    if s.monthday == 0 {
        s.monthday = d.monthday;
    }
    if s.amount == 0 {
        s.amount = d.amount.map(|(_, n)| n).unwrap_or(0);
    }
    s
}

pub fn is_on(a: &crate::almanac::Almanac, id: &str) -> bool {
    setting(a, id).on
}

fn when_of(s: &AutoSetting) -> When {
    match s.when.as_deref() {
        Some("weekly") => When::Weekly,
        Some("monthly") => When::Monthly,
        _ => When::Daily,
    }
}

fn at(day: NaiveDate, hhmm: &str) -> Option<NaiveDateTime> {
    let m = crate::rhythm::minutes(hhmm)?;
    day.and_hms_opt(m / 60, m % 60, 0)
}

/// The latest time the schedule says it should have run, at or before `now`.
pub fn last_slot(when: When, s: &AutoSetting, now: NaiveDateTime) -> Option<NaiveDateTime> {
    let today = now.date();
    let fits = |d: NaiveDate| match when {
        When::Daily => s.days.contains(&d.weekday().number_from_monday()),
        When::Weekly => d.weekday().number_from_monday() == s.weekday,
        When::Monthly => d.day() == s.monthday.clamp(1, 28),
        _ => false,
    };
    let span = if when == When::Monthly { 62 } else { 8 };
    (0..span).map(|i| today - Duration::days(i)).filter(|d| fits(*d)).filter_map(|d| at(d, &s.at)).find(|t| *t <= now)
}

/// Whether a scheduled automation should run now, given when it last ran.
/// A missed run (the Mac asleep, Bloom closed) still happens later, within a grace period.
pub fn due(when: When, s: &AutoSetting, last: Option<NaiveDateTime>, now: NaiveDateTime) -> bool {
    match when {
        When::Every => last.is_none_or(|l| now - l >= Duration::minutes(s.every.max(1) as i64)),
        When::Daily | When::Weekly | When::Monthly => {
            let grace = match when {
                When::Daily => Duration::hours(12),
                When::Weekly => Duration::days(3),
                _ => Duration::days(5),
            };
            last_slot(when, s, now).is_some_and(|slot| now - slot < grace && last.is_none_or(|l| l < slot))
        }
        _ => false,
    }
}

/// One automation, as the Automations page shows it.
#[derive(Debug, Clone, Serialize)]
pub struct AutomationView {
    pub id: String,
    pub group: String,
    pub icon: String,
    pub name: String,
    pub blurb: String,
    pub when: When,
    pub setting: AutoSetting,
    pub amount_label: Option<String>,
    pub last_run: Option<String>,
    /// What it needs before it can run (a connection, a backup repository…).
    pub needs: Option<String>,
    /// One you added (and can remove).
    pub custom: bool,
    pub can_run: bool,
}

fn needs(app: &App, id: &str) -> Option<String> {
    let a = app.almanac();
    match id {
        "sync" if a.github_remote.trim().is_empty() => Some("Set a GitHub backup in Settings first.".into()),
        "meeting_prep" | "meeting_nudge" if !crate::roots::google::connected() => Some("Connect Google Calendar in Settings first.".into()),
        _ => None,
    }
}

fn report_name(app: &App, kind: &str, scope: &Scope) -> (String, String) {
    let k = crate::workflows::report_kinds().into_iter().find(|k| k.key == kind);
    let (icon, name) = k.as_ref().map(|k| (k.icon.to_string(), k.name.to_string())).unwrap_or(("📄".into(), "Report".into()));
    let about = match scope {
        Scope::All => "everything".to_string(),
        Scope::Bed(b) => app.bed_title(b),
        Scope::Theme(t) => format!("#{t}"),
        Scope::Farmer(id) => app.farmer(id).map(|p| p.summary.farmer.name).unwrap_or_else(|_| id.clone()),
    };
    (icon, format!("{name} · {about}"))
}

pub fn list(app: &App) -> Result<Vec<AutomationView>> {
    let a = app.almanac();
    let ix = app.index.lock().unwrap_or_else(|p| p.into_inner());
    let mut out: Vec<AutomationView> = defs()
        .into_iter()
        .map(|d| AutomationView {
            id: d.id.into(),
            group: d.group.into(),
            icon: d.icon.into(),
            name: d.name.into(),
            blurb: d.blurb.into(),
            when: d.when,
            setting: setting(&a, d.id),
            amount_label: d.amount.map(|(l, _)| l.to_string()),
            last_run: ix.last_run(d.id),
            needs: needs(app, d.id),
            custom: false,
            can_run: d.when != When::Live,
        })
        .collect();
    for (id, s) in a.automations.iter().filter(|(_, s)| s.report.is_some()) {
        let scope = s.scope.clone().unwrap_or_default();
        let kind = s.report.clone().unwrap_or_default();
        let (icon, name) = report_name(app, &kind, &scope);
        let blurb = crate::workflows::report_kinds().into_iter().find(|k| k.key == kind).map(|k| k.blurb.to_string()).unwrap_or_default();
        out.push(AutomationView {
            id: id.clone(),
            group: "reports".into(),
            icon,
            name,
            blurb,
            when: when_of(s),
            setting: s.clone(),
            amount_label: None,
            last_run: ix.last_run(id),
            needs: None,
            custom: true,
            can_run: true,
        });
    }
    Ok(out)
}

/// What a run produced: a notification to show, and a page to open from it.
pub struct Outcome {
    pub title: String,
    pub body: String,
    pub open: Option<serde_json::Value>,
}

fn said(title: impl Into<String>, body: impl Into<String>, open: Option<serde_json::Value>) -> Option<Outcome> {
    Some(Outcome { title: title.into(), body: body.into(), open })
}

/// Runs one automation now. Quiet ones (tending, backups) return no outcome.
pub async fn run(app: &App, id: &str) -> Result<Option<Outcome>> {
    let a = app.almanac();
    let s = setting(&a, id);
    let today = Local::now().date_naive();
    let out = match id {
        "tend" => {
            crate::gardener::tend(app, None).await?;
            if is_on(&a, "summaries") {
                crate::gardener::refresh_summaries(app, 3).await;
            }
            crate::gardener::refresh_labels(app, 12).await;
            None
        }
        "summaries" => {
            crate::gardener::refresh_summaries(app, usize::MAX).await;
            None
        }
        "sync" => {
            if a.github_remote.trim().is_empty() {
                crate::bail!("Set a GitHub backup in Settings first.");
            }
            crate::gardener::sync_now(app).await?;
            None
        }
        "mulch" => {
            let cutoff = (Local::now() - Duration::days(s.amount.max(7) as i64)).to_rfc3339();
            let open_ids: std::collections::HashSet<String> = app.sprouts(false, None)?.into_iter().map(|p| p.seed_id).collect();
            let quiet: Vec<String> = app
                .live_seeds()
                .into_iter()
                .filter(|x| !x.mulched && !x.pinned && !x.kept && x.plot.as_deref() != Some(crate::garden::HARVEST_PLOT) && x.updated < cutoff && !open_ids.contains(&x.id))
                .map(|x| x.id)
                .collect();
            for q in &quiet {
                app.set_mulched(q, true)?;
            }
            app.emit("garden-changed");
            (!quiet.is_empty()).then(|| Outcome { title: "Rested quiet notes 🍂".into(), body: format!("{} untouched for {} days are under mulch. Writing in one wakes it.", quiet.len(), s.amount), open: None })
        }
        "tidy" => {
            let cutoff = (Local::now() - Duration::days(1)).to_rfc3339();
            let empty: Vec<String> = app.live_seeds().into_iter().filter(|x| x.title.trim().is_empty() && x.body.trim().is_empty() && x.created < cutoff).map(|x| x.id).collect();
            for e in &empty {
                app.set_composted(e, true)?;
            }
            app.emit("garden-changed");
            (!empty.is_empty()).then(|| Outcome { title: "Tidied up 🧹".into(), body: format!("{} empty notes went to compost.", empty.len()), open: None })
        }
        "morning_brief" => said("Good morning ☀️", "Your morning brief is ready.", Some(serde_json::json!({ "kind": "morning", "now": true }))),
        "wrapup" => said("Wrap up your day 🌇", "What you did today, and tomorrow's focus.", Some(serde_json::json!({ "kind": "wrapup", "now": true }))),
        "garden_nudge" => {
            let (_, nudges, _) = app.plants()?;
            nudges.first().and_then(|first| {
                let more = if nudges.len() > 1 { format!(" (and {} more)", nudges.len() - 1) } else { String::new() };
                said("Your garden needs tending 🌱", format!("{}{more}", first.message), Some(serde_json::json!({ "kind": "seed", "id": first.seed_id })))
            })
        }
        "practice" => crate::practice::practice(app, 3)?.due.first().and_then(|c| {
            let point: String = crate::text::plain_text(&c.text).chars().take(110).collect();
            said(format!("Practice: {} 🔁", if c.seed_title.is_empty() { "a reminder" } else { &c.seed_title }), point, Some(serde_json::json!({ "kind": "practice" })))
        }),
        "threads" => {
            let threads = app.loose_threads()?;
            threads.first().and_then(|t| {
                let more = if threads.len() > 1 { format!(" ({} loose threads to review)", threads.len()) } else { String::new() };
                said("Talked about, never actioned 🔦", format!("“{}” in {}{more}", t.text.chars().take(80).collect::<String>(), t.seed_title), Some(serde_json::json!({ "kind": "seed", "id": t.seed_id })))
            })
        }
        "overdue" => {
            let t = today.format("%Y-%m-%d").to_string();
            let mut late: Vec<_> = app.sprouts(false, None)?.into_iter().filter(|p| p.due.as_deref().is_some_and(|d| d < t.as_str())).collect();
            late.sort_by(|a, b| a.due.cmp(&b.due));
            late.first().and_then(|p| {
                let n = late.len();
                said(format!("{n} overdue {} ⏰", if n == 1 { "to-do" } else { "to-dos" }), format!("Oldest: {}", crate::text::plain_text(&p.text).chars().take(90).collect::<String>()), Some(serde_json::json!({ "kind": "sprouts" })))
            })
        }
        "weekly_tidy" => {
            // The same list the page shows, so the numbers match.
            let weeds = crate::inbox::weeds(app)?;
            let count = |k: &str| weeds.iter().filter(|w| w.kind == k).count();
            let (dupes, resting, unlinked) = (count("duplicate"), count("quiet"), count("unlinked"));
            if dupes + resting + unlinked == 0 {
                None
            } else {
                let mut parts = vec![];
                if dupes > 0 {
                    parts.push(format!("{dupes} likely {}", if dupes == 1 { "duplicate" } else { "duplicates" }));
                }
                if resting > 0 {
                    parts.push(format!("{resting} {} that could rest", if resting == 1 { "note" } else { "notes" }));
                }
                if unlinked > 0 {
                    parts.push(format!("{unlinked} {} that could be links", if unlinked == 1 { "mention" } else { "mentions" }));
                }
                said("Weekly tidy 🧹", format!("{}. Nothing changes until you choose.", parts.join(", ")), Some(serde_json::json!({ "kind": "inbox" })))
            }
        }
        "week_ahead" => {
            let (t, end) = (today.format("%Y-%m-%d").to_string(), (today + Duration::days(7)).format("%Y-%m-%d").to_string());
            let due = app.sprouts(false, None)?.into_iter().filter(|p| p.due.as_deref().is_some_and(|d| d >= t.as_str() && d <= end.as_str())).count();
            let rem = app.live_seeds().iter().filter(|x| x.remind.as_deref().and_then(|r| r.get(..10)).is_some_and(|d| d >= t.as_str() && d <= end.as_str())).count();
            said("The week ahead 🔭", format!("{due} to-dos due and {rem} reminders this week."), Some(serde_json::json!({ "kind": "morning" })))
        }
        _ => {
            // A report: built in (about everything) or one you added.
            let (kind, scope) = match id {
                "daily_report" => ("daily".to_string(), Scope::All),
                "weekly_report" => ("weekly".to_string(), Scope::All),
                "value_report" => ("value".to_string(), Scope::All),
                _ => match (&s.report, &s.scope) {
                    (Some(k), sc) => (k.clone(), sc.clone().unwrap_or_default()),
                    _ => crate::bail!("Unknown automation."),
                },
            };
            let seed = crate::workflows::report(app, &kind, scope).await?;
            said("Your report is ready 🧺", seed.title.clone(), Some(serde_json::json!({ "kind": "seed", "id": seed.id })))
        }
    };
    let ix = app.index.lock().unwrap_or_else(|p| p.into_inner());
    ix.set_last_run(id)?;
    // Findings wait in From the Gardener; reminders and prompts don't.
    if let Some(o) = &out {
        if keeps_result(id) {
            ix.add_outcome(id, &o.title, &o.body, o.open.as_ref())?;
        }
    }
    Ok(out)
}

/// Whether an automation's result is something to come back to (a finding or
/// a report), rather than a reminder that's done once you've seen it.
fn keeps_result(id: &str) -> bool {
    !matches!(id, "tend" | "sync" | "morning_brief" | "wrapup" | "meeting_prep" | "meeting_nudge" | "reminders" | "practice")
}

/// Once a minute: run whatever's due.
pub async fn tick(app: &App, notify: &(impl Fn(&str, &str) + ?Sized), open: &(impl Fn(serde_json::Value) + ?Sized)) {
    let a = app.almanac();
    let now = Local::now().naive_local();
    let mut due_ids: Vec<String> = vec![];
    for d in defs().iter().filter(|d| !matches!(d.when, When::Learned | When::Live)) {
        let s = setting(&a, d.id);
        if s.on && needs(app, d.id).is_none() && due(d.when, &s, last(app, d.id), now) {
            due_ids.push(d.id.into());
        }
    }
    for (id, s) in a.automations.iter().filter(|(_, s)| s.report.is_some() && s.on) {
        if due(when_of(s), s, last(app, id), now) {
            due_ids.push(id.clone());
        }
    }
    for id in due_ids {
        match run(app, &id).await {
            Ok(Some(o)) => {
                notify(&o.title, &o.body);
                if let Some(p) = o.open {
                    // Opens when you come back to the window, not at once.
                    let mut p = p;
                    p["now"] = serde_json::Value::Bool(false);
                    open(p);
                }
            }
            Ok(None) => {}
            Err(e) => {
                eprintln!("bloom: automation {id}: {e}");
                // Don't retry a failing automation every minute.
                let _ = app.index.lock().unwrap_or_else(|p| p.into_inner()).set_last_run(&id);
            }
        }
    }
}

fn last(app: &App, id: &str) -> Option<NaiveDateTime> {
    app.index.lock().unwrap_or_else(|p| p.into_inner()).last_run(id).and_then(|t| NaiveDateTime::parse_from_str(&t, "%Y-%m-%dT%H:%M:%S").ok())
}

/// Saves your setting for one automation (a new report one, if `id` is "new").
pub fn save(app: &App, id: &str, s: AutoSetting) -> Result<String> {
    let id = if id == "new" { format!("report-{}", ulid::Ulid::generate().to_string().to_lowercase()) } else { id.to_string() };
    if s.report.is_none() && !defs().iter().any(|d| d.id == id) {
        crate::bail!("Unknown automation.");
    }
    let mut a = app.almanac();
    a.automations.insert(id.clone(), s);
    app.save_almanac(a)?;
    Ok(id)
}

pub fn remove(app: &App, id: &str) -> Result<()> {
    let mut a = app.almanac();
    if a.automations.get(id).is_some_and(|s| s.report.is_some()) {
        a.automations.remove(id);
        app.save_almanac(a)?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn t(s: &str) -> NaiveDateTime {
        NaiveDateTime::parse_from_str(s, "%Y-%m-%d %H:%M").unwrap()
    }

    #[test]
    fn runs_on_schedule_and_catches_up() {
        // Friday 2026-12-18.
        let daily = AutoSetting { at: "09:00".into(), days: vec![1, 2, 3, 4, 5], ..Default::default() };
        assert!(!due(When::Daily, &daily, None, t("2026-12-18 08:59")));
        assert!(due(When::Daily, &daily, None, t("2026-12-18 09:00")));
        assert!(due(When::Daily, &daily, None, t("2026-12-18 14:00")), "Bloom was closed at 9: it catches up");
        assert!(!due(When::Daily, &daily, Some(t("2026-12-18 09:01")), t("2026-12-18 14:00")), "once a day");
        assert!(!due(When::Daily, &daily, Some(t("2026-12-18 09:01")), t("2026-12-19 10:00")), "not on Saturday");

        let friday = AutoSetting { at: "15:00".into(), weekday: 5, ..Default::default() };
        assert!(due(When::Weekly, &friday, Some(t("2026-12-11 15:00")), t("2026-12-18 15:30")));
        assert!(due(When::Weekly, &friday, Some(t("2026-12-11 15:00")), t("2026-12-20 10:00")), "still on Sunday");
        assert!(!due(When::Weekly, &friday, Some(t("2026-12-11 15:00")), t("2026-12-22 10:00")), "too late: wait for next Friday");

        let monthly = AutoSetting { at: "09:00".into(), monthday: 1, ..Default::default() };
        assert_eq!(last_slot(When::Monthly, &monthly, t("2026-12-18 10:00")), Some(t("2026-12-01 09:00")));
        assert!(!due(When::Monthly, &monthly, None, t("2026-12-18 10:00")));

        let every = AutoSetting { every: 30, ..Default::default() };
        assert!(due(When::Every, &every, Some(t("2026-12-18 09:00")), t("2026-12-18 09:30")));
        assert!(!due(When::Every, &every, Some(t("2026-12-18 09:00")), t("2026-12-18 09:20")));
    }

    #[test]
    fn keeps_older_settings() {
        let mut a = crate::almanac::Almanac::default();
        a.auto_tend = false;
        a.sync_every_minutes = 45;
        assert!(!setting(&a, "tend").on);
        assert_eq!(setting(&a, "sync").every, 45);
        assert_eq!(setting(&a, "garden_nudge").at, "09:00");
        a.automations.insert("tend".into(), AutoSetting { on: true, every: 20, ..Default::default() });
        assert_eq!((setting(&a, "tend").on, setting(&a, "tend").every), (true, 20));
    }
}
