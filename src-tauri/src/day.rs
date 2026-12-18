//! The shape of your day: a morning brief (yesterday, this week, today's
//! meetings, what's due and coming up), an end-of-day wrap-up (what you did,
//! filled in for you, with room for what's missing and tomorrow's focus), and
//! the prompts that bring them up at the times the Gardener has learned suit you.

use crate::app::{now, summarize, App};
use crate::error::Result;
use crate::garden::HARVEST_PLOT;
use crate::model::{CalendarEvent, Seed, SeedSummary, Sprout, TITLE_YOURS};
use crate::rhythm::{self, MeetingNote, PromptPlan, Rhythm};
use crate::text;
use chrono::{Datelike, Local, NaiveDate, NaiveDateTime};
use serde::Serialize;
use std::collections::{BTreeSet, HashSet};

pub const WRAPUP_MARKER: &str = "wrap-up";

#[derive(Debug, Clone, Serialize)]
pub struct DayNote {
    #[serde(flatten)]
    pub seed: SeedSummary,
    /// Planted that day, rather than written in.
    pub new: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct Meeting {
    pub event: CalendarEvent,
    /// The note taken for it, if any.
    pub seed_id: Option<String>,
}

/// What you did on a day, for the wrap-up.
#[derive(Debug, Clone, Serialize)]
pub struct DayReview {
    pub day: String,
    pub notes: Vec<DayNote>,
    pub bloomed: Vec<Sprout>,
    pub meetings: Vec<Meeting>,
    /// Open sprouts overdue or due by tomorrow: carry them, or let them be.
    pub due: Vec<Sprout>,
    /// Open sprouts worth a place in tomorrow's focus.
    pub suggested: Vec<Sprout>,
    /// Today's wrap-up, if you've written one.
    pub wrapup_id: Option<String>,
    pub tomorrow: String,
}

/// The morning brief.
#[derive(Debug, Clone, Serialize)]
pub struct DayBrief {
    pub today: String,
    /// The last day you worked before today.
    pub last_day: Option<String>,
    pub last_notes: Vec<DayNote>,
    /// Monday to today.
    pub week_notes: Vec<DayNote>,
    /// The focus you set in your last wrap-up, still open.
    pub focus: Vec<Sprout>,
    pub focus_from: Option<String>,
    pub meetings: Vec<Meeting>,
    pub due: Vec<Sprout>,
    pub upcoming: Vec<Sprout>,
    pub reminders: Vec<SeedSummary>,
    pub upcoming_reminders: Vec<SeedSummary>,
}

fn local(ts: &str) -> Option<NaiveDateTime> {
    chrono::DateTime::parse_from_rfc3339(ts).ok().map(|t| t.with_timezone(&Local).naive_local())
}

fn day_of(ts: &str) -> String {
    local(ts).map(|t| t.format("%Y-%m-%d").to_string()).unwrap_or_else(|| ts.chars().take(10).collect())
}

fn ymd(d: NaiveDate) -> String {
    d.format("%Y-%m-%d").to_string()
}

/// What the Gardener has learned about when you write.
pub fn rhythm(app: &App) -> Result<Rhythm> {
    let today = Local::now().date_naive();
    let since = ymd(today - chrono::Duration::days(60));
    let seeds = app.live_seeds();
    let mut moments: Vec<NaiveDateTime> = app.index.lock().unwrap_or_else(|p| p.into_inner()).writing_since(&since)?.into_iter().map(|(_, t)| t).collect();
    moments.extend(seeds.iter().filter_map(|s| local(&s.created)));
    let meetings: Vec<MeetingNote> = seeds
        .iter()
        .filter_map(|s| {
            let e = s.soil.event.as_ref()?;
            Some(MeetingNote { created: local(&s.created)?, start: local(&e.start)?, end: local(&e.end)? })
        })
        .collect();
    Ok(rhythm::learn(&moments, &meetings, today))
}

/// When the morning brief and the wrap-up come, after what you've set and how you've answered them.
pub fn plans(app: &App, r: &Rhythm) -> (PromptPlan, PromptPlan) {
    let a = app.almanac();
    let today = ymd(Local::now().date_naive());
    let ix = app.index.lock().unwrap_or_else(|p| p.into_inner());
    let plan_for = |kind: &str, fixed: &str, learned: u32| match rhythm::minutes(fixed) {
        Some(m) => PromptPlan { at: m, moved: false, paused: false },
        None => rhythm::plan(learned, &ix.prompt_history(kind).unwrap_or_default(), &today),
    };
    let start = rhythm::minutes(&r.start).unwrap_or(540);
    let end = rhythm::minutes(&r.end).unwrap_or(1020);
    (plan_for("morning", &a.rhythm.morning_at, start), plan_for("wrapup", &a.rhythm.wrapup_at, end.saturating_sub(10)))
}

/// Notes you planted or wrote in on `day`.
fn notes_on(app: &App, seeds: &[Seed], day: &str) -> Result<Vec<DayNote>> {
    let wrote: HashSet<String> = app.index.lock().unwrap_or_else(|p| p.into_inner()).writing_since(day)?.into_iter().filter(|(_, t)| ymd(t.date()) == day).map(|(id, _)| id).collect();
    let mut out: Vec<DayNote> = seeds
        .iter()
        .filter(|s| !s.body.trim().is_empty() || !s.title.trim().is_empty())
        .filter(|s| day_of(&s.created) == day || day_of(&s.updated) == day || wrote.contains(&s.id))
        .map(|s| DayNote { seed: summarize(s), new: day_of(&s.created) == day })
        .collect();
    out.sort_by(|a, b| b.seed.updated.cmp(&a.seed.updated));
    Ok(out)
}

fn meetings(seeds: &[Seed], events: Vec<CalendarEvent>) -> Vec<Meeting> {
    events
        .into_iter()
        .map(|e| {
            let seed_id = seeds.iter().find(|s| s.soil.event.as_ref().is_some_and(|x| x.id == e.id)).map(|s| s.id.clone());
            Meeting { event: e, seed_id }
        })
        .collect()
}

fn wrapups(app: &App) -> Vec<Seed> {
    let (all, _) = app.garden.lock().unwrap_or_else(|p| p.into_inner()).all();
    let mut w: Vec<Seed> = all.into_iter().filter(|s| !s.composted && s.markers.iter().any(|m| m == WRAPUP_MARKER)).collect();
    w.sort_by(|a, b| b.created.cmp(&a.created));
    w
}

pub async fn review(app: &App, day: Option<String>) -> Result<DayReview> {
    let today = Local::now().date_naive();
    let day = day.unwrap_or_else(|| ymd(today));
    let tomorrow = NaiveDate::parse_from_str(&day, "%Y-%m-%d").map(|d| ymd(d + chrono::Duration::days(1))).unwrap_or_default();
    let seeds = app.live_seeds();
    let notes = notes_on(app, &seeds, &day)?;
    let all = app.sprouts(true, Some(&day))?;
    let bloomed: Vec<Sprout> = all.iter().filter(|p| p.done && p.done_on.as_deref() == Some(day.as_str())).cloned().collect();
    let open: Vec<Sprout> = all.into_iter().filter(|p| !p.done).collect();
    let due: Vec<Sprout> = open.iter().filter(|p| p.due.as_deref().is_some_and(|d| d <= tomorrow.as_str())).cloned().collect();
    // Tomorrow's focus: what's due soon, then open sprouts in notes you marked high priority.
    let high: HashSet<&str> = seeds.iter().filter(|s| s.priority.as_deref() == Some("high")).map(|s| s.id.as_str()).collect();
    let week = NaiveDate::parse_from_str(&tomorrow, "%Y-%m-%d").map(|d| ymd(d + chrono::Duration::days(3))).unwrap_or_default();
    let mut suggested: Vec<Sprout> = open.iter().filter(|p| p.due.as_deref().is_some_and(|d| d > tomorrow.as_str() && d <= week.as_str())).cloned().collect();
    suggested.extend(open.iter().filter(|p| high.contains(p.seed_id.as_str()) && p.due.is_none()).take(5).cloned());
    suggested.truncate(8);
    let events = if day == ymd(today) { app.todays_events().await.unwrap_or_default() } else { vec![] };
    let wrapup_id = wrapups(app).into_iter().find(|w| w.markers.iter().any(|m| m == &format!("{WRAPUP_MARKER}-{day}"))).map(|w| w.id);
    Ok(DayReview { day, notes, bloomed, meetings: meetings(&seeds, events), due, suggested, wrapup_id, tomorrow })
}

pub async fn brief(app: &App) -> Result<DayBrief> {
    let today = Local::now().date_naive();
    let t = ymd(today);
    let seeds = app.live_seeds();
    // The last day before today with any writing.
    let mut days: BTreeSet<String> = seeds.iter().flat_map(|s| [day_of(&s.created), day_of(&s.updated)]).collect();
    days.extend(app.index.lock().unwrap_or_else(|p| p.into_inner()).writing_since(&ymd(today - chrono::Duration::days(30)))?.into_iter().map(|(_, t)| ymd(t.date())));
    let last_day = days.into_iter().filter(|d| d.as_str() < t.as_str()).next_back();
    let last_notes = match &last_day {
        Some(d) => notes_on(app, &seeds, d)?,
        None => vec![],
    };
    let monday = today - chrono::Duration::days(today.weekday().num_days_from_monday() as i64);
    let mut week_notes: Vec<DayNote> = vec![];
    let mut d = monday;
    while d <= today {
        for n in notes_on(app, &seeds, &ymd(d))? {
            if !week_notes.iter().any(|w| w.seed.id == n.seed.id) {
                week_notes.push(n);
            }
        }
        d += chrono::Duration::days(1);
    }
    // What you said to focus on, in your latest wrap-up before today.
    let last_wrap = wrapups(app).into_iter().find(|w| day_of(&w.created) < t);
    let focus: Vec<Sprout> = last_wrap.as_ref().map(|w| text::sprouts(&w.id, &w.title, None, &w.body).into_iter().filter(|p| !p.done).collect()).unwrap_or_default();
    let open: Vec<Sprout> = app.sprouts(false, None)?;
    let in_week = ymd(today + chrono::Duration::days(7));
    let due = open.iter().filter(|p| p.due.as_deref().is_some_and(|d| d <= t.as_str())).cloned().collect();
    let mut upcoming: Vec<Sprout> = open.into_iter().filter(|p| p.due.as_deref().is_some_and(|d| d > t.as_str() && d <= in_week.as_str())).collect();
    upcoming.sort_by(|a, b| a.due.cmp(&b.due));
    let now_key = crate::reminders::now_key();
    let reminders = seeds.iter().filter(|s| s.remind.as_ref().is_some_and(|r| crate::reminders::is_due(r, &now_key))).map(summarize).collect();
    let upcoming_reminders = seeds
        .iter()
        .filter(|s| s.remind.as_ref().is_some_and(|r| !crate::reminders::is_due(r, &now_key) && r.get(..10).is_some_and(|d| d <= in_week.as_str())))
        .map(summarize)
        .collect();
    let events = app.todays_events().await.unwrap_or_default();
    Ok(DayBrief {
        today: t,
        last_day,
        last_notes,
        week_notes,
        focus_from: last_wrap.map(|w| day_of(&w.created)),
        focus,
        meetings: meetings(&seeds, events),
        due,
        upcoming,
        reminders,
        upcoming_reminders,
    })
}

/// Saves the wrap-up for `day` (written in the page), replacing an earlier one that day.
pub async fn save_wrapup(app: &App, day: &str, body: &str) -> Result<Seed> {
    let label = NaiveDate::parse_from_str(day, "%Y-%m-%d").map(|d| d.format("%a, %b %-d").to_string()).unwrap_or_else(|_| day.to_string());
    let marker = format!("{WRAPUP_MARKER}-{day}");
    let existing = wrapups(app).into_iter().find(|w| w.markers.contains(&marker)).map(|w| w.id);
    let id = match existing {
        Some(id) => id,
        None => app.create(false, None, None).await?.id,
    };
    let s = app.update(&id, |s| {
        s.title = format!("Wrap-up · {label}");
        s.title_from = Some(TITLE_YOURS.into());
        s.body = body.to_string();
        // Kept with the harvests: a record of the day, not a plant to tend.
        s.plot = Some(HARVEST_PLOT.into());
        s.bed = None;
        s.markers = vec![WRAPUP_MARKER.into(), marker.clone()];
        s.tended = Some(now());
        s.updated = now();
        Ok(())
    })?;
    {
        let ix = app.index.lock().unwrap_or_else(|p| p.into_inner());
        ix.set_prompt_day("wrapup", &ymd(Local::now().date_naive()))?;
        ix.log_prompt("wrapup", "done")?;
    }
    app.emit("garden-changed");
    Ok(s)
}

/// Moves a sprout to another day: its date chip changes, or one is added.
pub fn reschedule_sprout(app: &App, seed_id: &str, line: usize, date: &str) -> Result<Seed> {
    let label = NaiveDate::parse_from_str(date, "%Y-%m-%d").map(|d| d.format("%b %-d, %Y").to_string()).map_err(|_| crate::error::Error::msg("That isn't a date."))?;
    let chip = format!("[{label}](date:{date})");
    let s = app.update(seed_id, |s| {
        let mut lines: Vec<String> = s.body.split('\n').map(str::to_string).collect();
        let Some(l) = lines.get_mut(line) else { crate::bail!("That to-do has moved; open the note to change it.") };
        let re = regex::Regex::new(r"\[[^\]]*\]\(date:\d{4}-\d{2}-\d{2}\)").expect("date chip");
        *l = if re.is_match(l) { re.replace(l, chip.as_str()).into_owned() } else { format!("{} {chip}", l.trim_end()) };
        s.body = lines.join("\n");
        s.updated = now();
        Ok(())
    })?;
    app.emit("garden-changed");
    Ok(s)
}

/// What the Gardener has learned, and when its prompts will come, for the Almanac.
#[derive(Debug, Clone, Serialize)]
pub struct RhythmInfo {
    pub rhythm: Rhythm,
    pub morning: PromptPlan,
    pub wrapup: PromptPlan,
}

pub fn rhythm_info(app: &App) -> Result<RhythmInfo> {
    let r = rhythm(app)?;
    let (morning, wrapup) = plans(app, &r);
    Ok(RhythmInfo { rhythm: r, morning, wrapup })
}

/// What the scheduler remembers between minutes.
#[derive(Default)]
pub struct PromptState {
    rhythm: Option<(std::time::Instant, Rhythm)>,
    events: Option<(std::time::Instant, Vec<CalendarEvent>)>,
    nudged: HashSet<String>,
}

/// Once a minute: the morning brief, the wrap-up, and after-meeting nudges, when it's time.
pub async fn tick(app: &App, st: &mut PromptState, notify: &(impl Fn(&str, &str) + ?Sized), open: &(impl Fn(serde_json::Value) + ?Sized)) -> Result<()> {
    let a = app.almanac();
    let on = |id: &str| crate::automations::is_on(&a, id);
    let (want_morning, want_wrap, want_nudge, want_prep) = (on("morning_brief"), on("wrapup"), on("meeting_nudge"), on("meeting_prep"));
    if !(want_morning || want_wrap || want_nudge || want_prep) {
        return Ok(());
    }
    let now = Local::now();
    let today = ymd(now.date_naive());
    if (want_nudge || want_prep) && crate::roots::google::connected() {
        meetings_tick(app, st, &today, notify, open, want_nudge, want_prep, crate::automations::setting(&a, "meeting_prep").amount).await?;
    }
    if st.rhythm.as_ref().is_none_or(|(t, _)| t.elapsed().as_secs() > 3600) {
        st.rhythm = Some((std::time::Instant::now(), rhythm(app)?));
    }
    let r = st.rhythm.as_ref().map(|(_, r)| r.clone()).expect("just set");
    let weekday = now.weekday().number_from_monday();
    let mins = now.format("%H").to_string().parse::<u32>().unwrap_or(0) * 60 + now.format("%M").to_string().parse::<u32>().unwrap_or(0);
    let (morning, wrap) = plans(app, &r);
    let (ms, ws) = (crate::automations::setting(&a, "morning_brief"), crate::automations::setting(&a, "wrapup"));
    let shown = |kind: &str| app.index.lock().unwrap_or_else(|p| p.into_inner()).prompt_day(kind).as_deref() == Some(today.as_str());
    let mark = |kind: &str| -> Result<()> {
        let ix = app.index.lock().unwrap_or_else(|p| p.into_inner());
        ix.set_prompt_day(kind, &today)?;
        ix.log_prompt(kind, "shown")
    };

    let works = |set: &crate::automations::AutoSetting| if set.days.is_empty() { r.workdays.contains(&weekday) } else { set.days.contains(&weekday) };
    if want_morning && works(&ms) && !morning.paused && mins >= morning.at && mins < morning.at + 180 && !shown("morning") {
        mark("morning")?;
        app.index.lock().unwrap_or_else(|p| p.into_inner()).set_last_run("morning_brief")?;
        let b = brief(app).await?;
        let mut bits = vec![];
        if !b.meetings.is_empty() {
            bits.push(format!("{} {} today", b.meetings.len(), if b.meetings.len() == 1 { "meeting" } else { "meetings" }));
        }
        if !b.due.is_empty() {
            bits.push(format!("{} due", b.due.len()));
        }
        if !b.focus.is_empty() {
            bits.push(format!("{} on yesterday's focus list", b.focus.len()));
        }
        let body = if bits.is_empty() { "Here's yesterday and what's coming up.".to_string() } else { format!("{}. Open Bloom for your morning brief.", bits.join(" · ")) };
        notify("Good morning ☀️", &body);
        open(serde_json::json!({ "kind": "morning" }));
    }

    if want_wrap && works(&ws) && !wrap.paused && mins >= wrap.at && mins < wrap.at + 240 && !shown("wrapup") {
        mark("wrapup")?;
        app.index.lock().unwrap_or_else(|p| p.into_inner()).set_last_run("wrapup")?;
        let rv = review(app, None).await?;
        if rv.wrapup_id.is_none() {
            let body = if rv.notes.is_empty() && rv.bloomed.is_empty() {
                "Nothing logged today yet. Two minutes to note what you did and plan tomorrow?".to_string()
            } else {
                format!(
                    "You worked on {} {} and finished {} {}. Wrap up and set tomorrow's focus?",
                    rv.notes.len(),
                    if rv.notes.len() == 1 { "note" } else { "notes" },
                    rv.bloomed.len(),
                    if rv.bloomed.len() == 1 { "sprout" } else { "sprouts" }
                )
            };
            notify("It's the end of your day 🌇", &body);
            open(serde_json::json!({ "kind": "wrapup" }));
        }
    }

    Ok(())
}

/// Before a meeting, your last notes with the same people; after one with no notes, a nudge.
#[allow(clippy::too_many_arguments)]
async fn meetings_tick(
    app: &App,
    st: &mut PromptState,
    today: &str,
    notify: &(impl Fn(&str, &str) + ?Sized),
    open: &(impl Fn(serde_json::Value) + ?Sized),
    want_nudge: bool,
    want_prep: bool,
    lead: u32,
) -> Result<()> {
    if st.events.as_ref().is_none_or(|(t, _)| t.elapsed().as_secs() > 600) {
        st.events = Some((std::time::Instant::now(), app.todays_events().await.unwrap_or_default()));
    }
    let events = st.events.as_ref().map(|(_, e)| e.clone()).unwrap_or_default();
    let now = Local::now().naive_local();
    if want_prep {
        let lead = lead.clamp(1, 60) as i64;
        for e in events.iter().filter(|e| local(&e.start).is_some_and(|s| (s - now).num_minutes() >= 0 && (s - now).num_minutes() <= lead)) {
            if !st.nudged.insert(format!("prep:{}", e.id)) {
                continue;
            }
            let Some(last) = last_meeting_note(app, e) else { continue };
            let open_todos = text::sprouts(&last.id, &last.title, None, &last.body).into_iter().filter(|p| !p.done).count();
            let when = local(&last.created).map(|t| t.format("%b %-d").to_string()).unwrap_or_default();
            let todos = if open_todos > 0 { format!(", {open_todos} still open") } else { String::new() };
            notify(&format!("📋 “{}” starts soon", e.title), &format!("Last time ({when}): {}{todos}.", if last.title.is_empty() { "your notes" } else { &last.title }));
            open(serde_json::json!({ "kind": "seed", "id": last.id }));
            let _ = app.index.lock().unwrap_or_else(|p| p.into_inner()).set_last_run("meeting_prep");
        }
    }
    if want_nudge {
        let since = |e: &CalendarEvent| local(&e.end).map(|end| (now - end).num_minutes());
        for e in events.iter().filter(|e| since(e).is_some_and(|m| (5..=25).contains(&m))) {
            if !st.nudged.insert(e.id.clone()) {
                continue;
            }
            // Already writing about it? Then there's nothing to remind you of.
            let start = local(&e.start).unwrap_or(now);
            let wrote = app.index.lock().unwrap_or_else(|p| p.into_inner()).writing_since(today)?.iter().any(|(_, t)| *t >= start - chrono::Duration::minutes(5));
            let has_note = app.live_seeds().iter().any(|s| s.soil.event.as_ref().is_some_and(|x| x.id == e.id));
            if wrote || has_note {
                continue;
            }
            notify(&format!("📝 “{}” just ended", e.title), "Jot down what was decided and what's next while it's fresh?");
            open(serde_json::json!({ "kind": "meeting", "event": e }));
            let _ = app.index.lock().unwrap_or_else(|p| p.into_inner()).set_last_run("meeting_nudge");
        }
    }
    Ok(())
}

/// Your most recent note from the same series of meetings, or else with the same people.
fn last_meeting_note(app: &App, e: &CalendarEvent) -> Option<Seed> {
    let people: HashSet<String> = e.attendees.iter().map(|p| p.email.as_deref().unwrap_or("").to_lowercase()).filter(|m| !m.is_empty()).collect();
    let mut notes: Vec<(u8, Seed)> = app
        .live_seeds()
        .into_iter()
        .filter_map(|s| {
            let ev = s.soil.event.as_ref()?;
            if ev.id == e.id {
                return None;
            }
            let same_series = e.recurring_id.is_some() && ev.recurring_id == e.recurring_id;
            let shared = ev.attendees.iter().filter(|p| people.contains(&p.email.as_deref().unwrap_or("").to_lowercase())).count();
            let rank = if same_series { 2 } else if shared >= 2 || (shared >= 1 && people.len() <= 2) { 1 } else { 0 };
            (rank > 0).then_some((rank, s))
        })
        .collect();
    notes.sort_by(|a, b| b.0.cmp(&a.0).then(b.1.created.cmp(&a.1.created)));
    notes.into_iter().next().map(|(_, s)| s)
}
