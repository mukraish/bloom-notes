//! Workflows: reports and documents the Gardener writes from your notes
//! (daily, weekly and quarterly summaries, status reports, value & savings,
//! decision logs, risks, briefs), tools for one note (ask for more detail,
//! explain, fill in, find gaps, quantify value, draw a flowchart, draft a
//! recap), and suggestions for what you'd usually do but haven't lately.

use crate::app::{now, summarize, App};
use crate::cite::{self, Tense};
use crate::error::Result;
use crate::garden::HARVEST_PLOT;
use crate::gardener::{check, gardener_system, ollama};
use crate::model::*;
use crate::text;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;

/// Where a report looks: everything, one bed, one theme or one person.
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq)]
#[serde(rename_all = "lowercase", tag = "kind", content = "id")]
pub enum Scope {
    #[default]
    All,
    Bed(String),
    Theme(String),
    Farmer(String),
}

#[derive(Debug, Clone, Serialize)]
pub struct ReportKind {
    pub key: &'static str,
    pub name: &'static str,
    pub icon: &'static str,
    pub blurb: &'static str,
    /// How far back it looks.
    pub days: i64,
    /// How often it's usually written, for "you usually…" suggestions.
    pub every_days: i64,
    #[serde(skip)]
    sections: &'static [Section],
}

/// One part of a report: its heading, what belongs there, and whether plans may go in it.
#[derive(Debug, Clone, Copy)]
struct Section(&'static str, &'static str, Tense);

pub fn report_kinds() -> Vec<ReportKind> {
    use Tense::{Any, Done};
    let k = |key, name, icon, blurb, days, every_days, sections| ReportKind { key, name, icon, blurb, days, every_days, sections };
    vec![
        k("daily", "Daily wrap-up", "🌇", "What happened today and what's next.", 1, 1, &[Section("Done today", "what was finished or moved", Done), Section("In progress", "what is under way", Any), Section("Tomorrow", "what comes next", Any)]),
        k("weekly", "Weekly summary", "🗓️", "The week's progress, decisions and what's next.", 7, 7, &[Section("Progress", "what was finished or moved forward, the most valuable first", Done), Section("Blockers & risks", "what is stuck, waiting or could go wrong", Any), Section("Next week", "what comes next, with who and when", Any)]),
        k("quarterly", "Quarterly review", "📈", "Outcomes and lessons from the last 90 days.", 90, 90, &[Section("Outcomes", "results delivered", Done), Section("What worked", "things the notes say went well", Any), Section("What didn't", "friction, slips and rework", Any), Section("Next quarter", "what is planned", Any)]),
        k("status", "Status report", "🚦", "For your manager or stakeholders: on track, at risk, asks.", 14, 14, &[Section("Progress", "what was finished or moved forward", Done), Section("Risks & blockers", "what is stuck, waiting or could slip, and on whom", Any), Section("Asks", "decisions, answers or help we are waiting for from other people, naming them; not what I owe or will do myself", Any), Section("Next", "what comes next, with who and when", Any)]),
        k("value", "Value & savings", "💰", "The value delivered, and what's still only expected.", 30, 30, &[Section("Delivered", "value that has already happened, with its numbers", Done), Section("Expected, not yet proven", "value or savings planned, proposed or estimated, with its numbers", Any), Section("Who benefits", "the people or teams it helps, and how", Any)]),
        k("decisions", "Decision log", "⚖️", "Every decision in your notes, in your words, with its source.", 90, 30, &[]),
        k("risks", "Risks & blockers", "🧱", "What's in the way, from your notes and the friction in them.", 30, 14, &[Section("Blockers", "work that is stuck now, and on whom", Any), Section("Risks", "what could go wrong or slip", Any), Section("Scope creep", "work growing past what was agreed", Any)]),
        k("brief", "One-page brief", "📄", "A shareable summary of a topic, tag or person.", 3650, 0, &[Section("Background", "what this is and why it matters", Any), Section("Where it stands", "the latest state", Any), Section("Open questions", "what is not settled", Any), Section("Next steps", "what comes next, with who and when", Any)]),
    ]
}

fn scope_label(app: &App, scope: &Scope) -> String {
    match scope {
        Scope::All => "everything".into(),
        Scope::Bed(k) => app.bed_title(k),
        Scope::Theme(t) => format!("#{t}"),
        Scope::Farmer(id) => app.farmer(id).map(|p| p.summary.farmer.name).unwrap_or_else(|_| id.clone()),
    }
}

/// The seeds a report reads: in scope, edited within `days`, newest first.
pub(crate) fn gather(app: &App, scope: &Scope, days: i64) -> Result<Vec<Seed>> {
    let cutoff = (chrono::Utc::now() - chrono::Duration::days(days)).to_rfc3339();
    let all: Vec<Seed> = app.readable_seeds();
    let ids: Option<Vec<String>> = match scope {
        Scope::All => None,
        Scope::Bed(k) => Some(app.seeds_in(k)?.into_iter().map(|s| s.id).collect()),
        Scope::Theme(t) => Some(app.theme(t)?.seeds.into_iter().map(|s| s.id).collect()),
        Scope::Farmer(f) => Some(app.farmer(f)?.seeds.into_iter().map(|s| s.id).collect()),
    };
    let mut out: Vec<Seed> = all
        .into_iter()
        .filter(|s| !s.body.trim().is_empty() && ids.as_ref().is_none_or(|ids| ids.contains(&s.id)))
        .filter(|s| chrono::DateTime::parse_from_rfc3339(&s.updated).map(|t| t.with_timezone(&chrono::Utc).to_rfc3339() >= cutoff).unwrap_or(false))
        .collect();
    out.sort_by(|a, b| b.updated.cmp(&a.updated));
    Ok(out)
}

/// Writes a report and plants it in Harvests. Returns the new seed.
///
/// The numbers, charts and tables are worked out here from the notes, so
/// they're exact; the Gardener only writes the short words around them.
pub async fn report(app: &App, kind: &str, scope: Scope) -> Result<Seed> {
    let k = report_kinds().into_iter().find(|k| k.key == kind).ok_or_else(|| crate::error::Error::msg("Unknown report."))?;
    let all = gather(app, &scope, k.days)?;
    // Reports get passed on, so 1:1s and private notes stay out, unless the
    // report is about that person or that bed: then it's for you.
    let for_you = matches!(&scope, Scope::Farmer(_)) || matches!(&scope, Scope::Bed(b) if b.starts_with(crate::garden::ONE_ON_ONE_PLOT));
    let found = all.len();
    let seeds: Vec<Seed> = all.into_iter().filter(|s| for_you || App::shareable(s)).collect();
    let left_out = found - seeds.len();
    let label = scope_label(app, &scope);
    let in_scope: std::collections::HashSet<&str> = seeds.iter().map(|s| s.id.as_str()).collect();
    let thorns = if matches!(k.key, "risks" | "status" | "weekly") { app.thorns().unwrap_or_default() } else { vec![] };
    // What your notes say is in the way, not how tidy the garden is.
    let thorns: Vec<_> = thorns.into_iter().filter(|t| t.line.is_some() && in_scope.contains(t.seed_id.as_str())).collect();
    let facts = Facts::of(app, &seeds, &thorns, k.days);

    let mut words = String::new();
    if k.key == "decisions" {
        // Your own words, word for word: nothing here for a model to get wrong.
        let open: Vec<String> = seeds.iter().flat_map(|s| crate::threads::undecided(&s.body).into_iter().map(move |l| cite::bullet(&l, s))).take(20).collect();
        words = if open.is_empty() { "## Still open\n\nNothing in these notes is waiting for a decision.".into() } else { format!("## Still open\n\n{}", open.join("\n")) };
    } else if check(app).await.ok && !seeds.is_empty() {
        match write_words(app, &k, &seeds, &facts, &label).await {
            Ok(t) => words = t,
            Err(e) => eprintln!("bloom: report failed: {e}"),
        }
    }
    let mut body = compose(&k, &facts, &words, &seeds, &label);
    if for_you {
        body.push_str("\n\n🔒 _Drawn from your 1:1s and private notes too: for you, not to pass on._");
    } else if left_out > 0 {
        body.push_str(&format!("\n\n_{left_out} {} left out: 1:1s, private notes and drafts are never used in reports._", if left_out == 1 { "note was" } else { "notes were" }));
    }

    let title = format!(
        "{} · {}{}",
        k.name,
        chrono::Local::now().format("%b %-d, %Y"),
        if matches!(scope, Scope::All) { String::new() } else { format!(" · {label}") }
    );
    let seed = app.create(false, None, None).await?;
    let s = app.update(&seed.id, |s| {
        s.title = title.clone();
        s.title_from = Some(TITLE_YOURS.into());
        s.body = body.clone();
        s.plot = Some(HARVEST_PLOT.into());
        s.bed = None;
        s.markers = vec!["report".into(), format!("report-{}", k.key)];
        s.tended = Some(now());
        s.updated = now();
        Ok(())
    })?;
    app.emit("garden-changed");
    Ok(s)
}

/// The Gardener's words around the figures. Each point names the lines it came
/// from and is dropped unless they bear it out (see cite.rs).
async fn write_words(app: &App, k: &ReportKind, seeds: &[Seed], facts: &Facts, label: &str) -> Result<String> {
    let a = app.almanac();
    let notes = cite::number(seeds, 14000);
    let keys: Vec<String> = k.sections.iter().map(|s| text::slugify(s.0).replace('-', "_")).collect();
    let mut props = serde_json::Map::new();
    props.insert("summary".into(), cite::points_schema("the one or two things that mattered most", 2));
    for (key, s) in keys.iter().zip(k.sections) {
        props.insert(key.clone(), cite::points_schema(s.1, 4));
    }
    let required: Vec<&String> = props.keys().collect();
    let schema = serde_json::json!({ "type": "object", "required": required, "properties": props });
    let prompt = format!(
        "Today is {}. Notes about {label} from the last {} days, with every line numbered (`- [ ]` is an open to-do, `- [x]` a done one):\n{}\n\n\
         I'm writing a {}. Fill in:\n- `summary`: the one or two things that mattered most\n{}\n\n\
         Each point: `text`, one plain sentence under 18 words that says only what its lines say, with their names, numbers and dates (\"I\" for me, the author); \
         `lines`, the numbers of the lines it comes from. Keep who does what for whom exactly as written. \
         Something planned, proposed, estimated or undecided must be said that way, never as done. \
         Don't repeat a point in two places. Leave a list empty rather than fill it with something vague.{}",
        chrono::Local::now().format("%Y-%m-%d (%A)"),
        k.days.min(365),
        notes.text,
        k.name.to_lowercase(),
        keys.iter().zip(k.sections).map(|(key, s)| format!("- `{key}` ({}): {}", s.0, s.1)).collect::<Vec<_>>().join("\n"),
        if a.strategy == crate::strategy::Strategy::Gfd { " Put the most valuable things first." } else { "" },
    );
    let v = ollama(app).chat_json(a.model(crate::almanac::Task::Writing), &gardener_system(a.persona), &prompt, schema).await?;
    let mut said: Vec<String> = vec![];
    let mut take = |key: &str, tense: Tense, most: usize| -> Vec<(String, &Seed)> {
        let mut out = vec![];
        for x in v[key].as_array().into_iter().flatten() {
            let Some(t) = x["text"].as_str().map(str::trim).filter(|t| !t.is_empty()) else { continue };
            let Some(from) = notes.supports(t, &cite::lines_of(x), tense) else { continue };
            if out.len() < most && !said.iter().any(|s| crate::quality::same_todo(s, t)) {
                said.push(t.to_string());
                out.push((t.to_string(), from));
            }
        }
        out
    };
    let sections: Vec<(&str, Vec<(String, &Seed)>)> = keys.iter().zip(k.sections).map(|(key, s)| (s.0, take(key, s.2, 4))).collect();
    // The summary may repeat a section: it's the short read.
    let gist: Vec<String> = v["summary"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|x| {
            let t = x["text"].as_str()?.trim();
            notes.supports(t, &cite::lines_of(x), Tense::Any)?;
            Some(if t.ends_with(['.', '!', '?']) { t.to_string() } else { format!("{t}.") })
        })
        .take(2)
        .collect();
    let mut md = String::new();
    if k.key == "status" {
        md.push_str(&facts.standing());
    }
    if !gist.is_empty() {
        md.push_str(&format!("**In short:** {}\n\n", gist.join(" ")));
    }
    for (title, points) in sections.into_iter().filter(|s| !s.1.is_empty()) {
        md.push_str(&format!("## {title}\n\n"));
        for (t, from) in points {
            md.push_str(&cite::bullet(&t, from));
            md.push('\n');
        }
        md.push('\n');
    }
    Ok(md.trim().to_string())
}

/// A ```chart block: its kind and title, then one row per line.
/// See `src/editor/charts.ts` for how it's drawn.
fn chart(kind: &str, title: &str, rows: &[String]) -> String {
    if rows.is_empty() {
        return String::new();
    }
    format!("```chart\n{kind} {title}\n{}\n```\n\n", rows.join("\n"))
}

fn cell(s: &str) -> String {
    let s = text::plain_text(s).replace(['|', '\n'], " ");
    let s = s.trim();
    if s.chars().count() > 90 {
        format!("{}…", s.chars().take(88).collect::<String>().trim_end())
    } else {
        s.to_string()
    }
}

/// What a report can show, counted from its notes.
struct Facts {
    notes: usize,
    new: usize,
    done: usize,
    open: Vec<Sprout>,
    overdue: usize,
    meetings: usize,
    /// (bucket label, notes) oldest first.
    activity: Vec<(String, usize)>,
    activity_unit: &'static str,
    fields: Vec<(String, usize)>,
    people: Vec<(String, usize)>,
    /// (decision, note title, date)
    decisions: Vec<(String, String, String)>,
    /// (friction, note title, quiet days)
    thorns: Vec<(String, String, i64)>,
}

impl Facts {
    fn of(app: &App, seeds: &[Seed], thorns: &[crate::threads::Thread], days: i64) -> Facts {
        let today = chrono::Local::now().date_naive();
        let today_s = today.format("%Y-%m-%d").to_string();
        let cutoff = (chrono::Utc::now() - chrono::Duration::days(days)).to_rfc3339();
        let title = |s: &Seed| if s.title.is_empty() { "Untitled".to_string() } else { s.title.clone() };

        let sprouts: Vec<Sprout> = seeds.iter().flat_map(|s| text::sprouts(&s.id, &title(s), s.bed.as_deref(), &s.body)).collect();
        // In the order you're giving them attention, without what you set aside.
        let ranked = app.attention().map(|a| a.todos).unwrap_or_default();
        let place = |s: &Sprout| ranked.iter().position(|t| t.todo.seed_id == s.seed_id && t.todo.line == s.line);
        let mut open: Vec<Sprout> = sprouts.iter().filter(|s| !s.done && place(s).is_none_or(|i| ranked[i].group != "later")).cloned().collect();
        open.sort_by_key(|s| place(s).unwrap_or(usize::MAX));
        // overdue first, then soonest due, then the rest
        open.sort_by(|a, b| match (&a.due, &b.due) {
            (Some(x), Some(y)) => x.cmp(y),
            (Some(_), None) => std::cmp::Ordering::Less,
            (None, Some(_)) => std::cmp::Ordering::Greater,
            _ => std::cmp::Ordering::Equal,
        });
        let overdue = open.iter().filter(|s| s.due.as_deref().is_some_and(|d| d < today_s.as_str())).count();

        // When the notes were written: by day for a week or two, by week
        // for a quarter, by month beyond.
        let local_day = |iso: &str| chrono::DateTime::parse_from_rfc3339(iso).ok().map(|t| t.with_timezone(&chrono::Local).date_naive());
        let (activity, activity_unit) = if days < 2 {
            (vec![], "")
        } else if days <= 14 {
            let mut v: Vec<(String, usize)> = (0..days).rev().map(|i| ((today - chrono::Duration::days(i)).format("%a %-d").to_string(), 0)).collect();
            for s in seeds {
                if let Some(d) = local_day(&s.updated) {
                    let back = (today - d).num_days();
                    if (0..days).contains(&back) {
                        v[(days - 1 - back) as usize].1 += 1;
                    }
                }
            }
            (v, "day")
        } else if days <= 120 {
            let weeks = (days + 6) / 7;
            let monday = today - chrono::Duration::days(chrono::Datelike::weekday(&today).num_days_from_monday() as i64);
            let mut v: Vec<(String, usize)> = (0..weeks).rev().map(|i| ((monday - chrono::Duration::weeks(i)).format("%b %-d").to_string(), 0)).collect();
            for s in seeds {
                if let Some(d) = local_day(&s.updated) {
                    let back = (monday - d).num_days().max(-1);
                    let w = if back < 0 { 0 } else { (back + 6) / 7 };
                    if w < weeks {
                        v[(weeks - 1 - w) as usize].1 += 1;
                    }
                }
            }
            (v, "week")
        } else {
            let mut v: Vec<(String, usize)> = vec![];
            for i in (0..12).rev() {
                let m = (today - chrono::Duration::days(30 * i)).format("%b %y").to_string();
                if v.last().is_none_or(|l| l.0 != m) {
                    v.push((m, 0));
                }
            }
            for s in seeds {
                if let Some(d) = local_day(&s.updated) {
                    let m = d.format("%b %y").to_string();
                    if let Some(b) = v.iter_mut().find(|b| b.0 == m) {
                        b.1 += 1;
                    }
                }
            }
            while v.first().is_some_and(|b| b.1 == 0) {
                v.remove(0);
            }
            (v, "month")
        };

        let top = |counts: HashMap<String, usize>, n: usize| -> Vec<(String, usize)> {
            let mut v: Vec<(String, usize)> = counts.into_iter().collect();
            v.sort_by(|a, b| b.1.cmp(&a.1).then(a.0.cmp(&b.0)));
            if v.len() > n {
                let rest: usize = v[n - 1..].iter().map(|x| x.1).sum();
                v.truncate(n - 1);
                v.push(("Other".into(), rest));
            }
            v
        };
        let mut fields: HashMap<String, usize> = HashMap::new();
        let mut people: HashMap<String, usize> = HashMap::new();
        let mut meetings = 0;
        for s in seeds {
            *fields.entry(s.plot.as_deref().map(|p| app.bed_title(p)).unwrap_or_else(|| "Unsorted".into())).or_default() += 1;
            for p in text::people(&s.body) {
                *people.entry(p.name).or_default() += 1;
            }
            if s.markers.iter().any(|m| m.contains("meeting")) || s.title.contains("1:1") {
                meetings += 1;
            }
        }

        let decisions = seeds
            .iter()
            .flat_map(|s| crate::threads::decisions(&s.body).into_iter().map(move |l| (cell(&l), cell(&title(s)), s.updated.get(..10).unwrap_or("").to_string())))
            .take(40)
            .collect();
        let thorns = thorns.iter().take(12).map(|t| (cell(&t.text), cell(&t.seed_title), t.quiet_days)).collect();

        Facts {
            notes: seeds.len(),
            new: seeds.iter().filter(|s| s.created >= cutoff).count(),
            done: sprouts.iter().filter(|s| s.done).count(),
            open,
            overdue,
            meetings,
            activity,
            activity_unit,
            fields: top(fields, 6),
            people: top(people, 6),
            decisions,
            thorns,
        }
    }

    /// On track or at risk, from what's overdue and in the way rather than a guess.
    fn standing(&self) -> String {
        let n = |n: usize, one: &str, many: &str| (n > 0).then(|| format!("{n} {}", if n == 1 { one } else { many }));
        let why: Vec<String> = [n(self.overdue, "to-do overdue", "to-dos overdue"), n(self.thorns.len(), "friction point", "friction points")].into_iter().flatten().collect();
        if why.is_empty() {
            "🟢 **On track:** nothing in these notes is overdue or in the way.\n\n".into()
        } else {
            format!("🟡 **Needs attention:** {}.\n\n", why.join(", "))
        }
    }

    fn stats(&self, k: &ReportKind) -> String {
        let mut rows = vec![format!("Notes: {}", self.notes)];
        if self.new > 0 && k.days > 1 {
            rows.push(format!("New: {}", self.new));
        }
        if self.meetings > 0 {
            rows.push(format!("Meetings: {}", self.meetings));
        }
        rows.push(format!("To-dos done: {}", self.done));
        rows.push(format!("Open: {}", self.open.len()));
        if self.overdue > 0 {
            rows.push(format!("Overdue: {} !", self.overdue));
        }
        if !self.decisions.is_empty() {
            rows.push(format!("Decisions: {}", self.decisions.len()));
        }
        if !self.thorns.is_empty() && matches!(k.key, "risks" | "status" | "weekly") {
            rows.push(format!("Friction: {} !", self.thorns.len()));
        }
        chart("stats", "At a glance", &rows)
    }

    fn activity(&self) -> String {
        if self.activity.iter().filter(|b| b.1 > 0).count() < 2 {
            return String::new();
        }
        let title = format!("Notes written, by {}", self.activity_unit);
        chart("columns", &title, &self.activity.iter().map(|(l, n)| format!("{l}: {n}")).collect::<Vec<_>>())
    }

    fn split(&self) -> String {
        if self.done + self.open.len() == 0 {
            return String::new();
        }
        let mut rows = vec![format!("Done: {}", self.done)];
        let on_time = self.open.len() - self.overdue;
        rows.push(format!("Open: {on_time}"));
        if self.overdue > 0 {
            rows.push(format!("Overdue: {}", self.overdue));
        }
        chart("split", "To-dos", &rows)
    }

    fn bars(title: &str, v: &[(String, usize)]) -> String {
        if v.len() < 2 {
            return String::new();
        }
        chart("bars", title, &v.iter().map(|(l, n)| format!("{}: {n}", cell(l))).collect::<Vec<_>>())
    }

    fn todos(&self, n: usize) -> String {
        if self.open.is_empty() {
            return String::new();
        }
        let mut rows = vec!["To-do | From | Due".to_string()];
        let today = chrono::Local::now().format("%Y-%m-%d").to_string();
        for s in self.open.iter().take(n) {
            let due = match &s.due {
                Some(d) if d.as_str() < today.as_str() => format!("{d} !"),
                Some(d) => d.clone(),
                None => "".into(),
            };
            rows.push(format!("{} | {} | {due}", cell(&s.text), cell(&s.seed_title)));
        }
        let title = if self.open.len() > n { format!("Open to-dos ({} of {})", n, self.open.len()) } else { "Open to-dos".into() };
        chart("table", &title, &rows)
    }

    fn decisions(&self, n: usize) -> String {
        if self.decisions.is_empty() {
            return String::new();
        }
        let mut rows = vec!["Decision | From | Date".to_string()];
        rows.extend(self.decisions.iter().take(n).map(|(d, t, at)| format!("{d} | {t} | {at}")));
        chart("table", "Decisions", &rows)
    }

    fn thorn_table(&self) -> String {
        if self.thorns.is_empty() {
            return String::new();
        }
        let mut rows = vec!["Friction | From | Quiet".to_string()];
        rows.extend(self.thorns.iter().map(|(t, s, q)| format!("{t} | {s} | {q}d")));
        chart("table", "Friction", &rows)
    }
}

/// Puts a report together: the short read first, the figures, the
/// Gardener's sections, then the tables to act on.
fn compose(k: &ReportKind, f: &Facts, words: &str, seeds: &[Seed], label: &str) -> String {
    // The short read comes before the figures, the sections after.
    let (gist, rest) = match words.find("## ") {
        Some(i) => (words[..i].trim().to_string(), words[i..].trim().to_string()),
        None => (words.trim().to_string(), String::new()),
    };
    let mut out = String::new();
    if !gist.is_empty() {
        out.push_str(&gist);
        out.push_str("\n\n");
    }
    if seeds.is_empty() {
        out.push_str(&format!("Nothing about {label} was written in the last {} days.\n\n", k.days.min(365)));
    } else {
        out.push_str(&f.stats(k));
        let charts = match k.key {
            "daily" => String::new(),
            "weekly" => f.activity() + &f.split() + &Facts::bars("Where the work went", &f.fields) + &Facts::bars("Who came up", &f.people),
            "quarterly" | "brief" => f.activity() + &Facts::bars("Where the work went", &f.fields) + &Facts::bars("Who came up", &f.people),
            "status" | "risks" => f.split(),
            "value" => Facts::bars("Where the work went", &f.fields),
            _ => String::new(),
        };
        out.push_str(&charts);
    }
    if !rest.is_empty() {
        out.push_str(&rest);
        out.push_str("\n\n");
    } else if words.is_empty() && !seeds.is_empty() {
        out.push_str("## Notes\n\n");
        for s in seeds.iter().take(12) {
            out.push_str(&format!("- {}\n", if s.title.is_empty() { "Untitled" } else { &s.title }));
        }
        out.push('\n');
    }
    let tables = match k.key {
        "daily" | "weekly" => f.decisions(8) + &f.todos(10),
        "status" => f.todos(10) + &f.thorn_table(),
        "risks" => f.thorn_table() + &f.todos(10),
        "quarterly" | "decisions" => f.decisions(if k.key == "decisions" { 30 } else { 10 }),
        _ => String::new(),
    };
    out.push_str(&tables);
    out.push_str(&format!("_Written by the Gardener from {} {} about {label}._", seeds.len(), if seeds.len() == 1 { "note" } else { "notes" }));
    out
}

// ------------------------------------------------------------ note tools

#[derive(Debug, Clone, Serialize)]
pub struct ToolResult {
    pub title: String,
    /// Markdown.
    pub markdown: String,
    /// Whether it makes sense to add it to the note.
    pub insertable: bool,
    /// "What's missing" asks rather than tells: answer these and they're
    /// filled into the note in the right places.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub questions: Vec<GapQuestion>,
}

/// One thing the note is missing, as a question to answer.
#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct GapQuestion {
    /// owner, due, success, decision, risks, cost, affected, next_step, or other.
    pub field: String,
    /// How it's written in the note: "Owner", "Success measure".
    pub label: String,
    pub question: String,
    /// person, date, todo or text: what kind of answer it takes.
    pub kind: String,
    /// A likely answer from the note, to accept or change ("" if none).
    pub suggestion: String,
}

const GAP_FIELDS: [(&str, &str, &str, &str); 13] = [
    ("their_asks", "They asked", "What did they ask of you?", "todo"),
    ("my_asks", "I asked", "What did you ask of them?", "text"),
    ("feedback", "Feedback", "Any feedback, either way?", "text"),
    ("blockers", "Blockers", "Is anything in their way?", "text"),
    ("check_next", "Check next time", "What should you check on next time?", "text"),
    ("owner", "Owner", "Who owns this?", "person"),
    ("due", "Due", "When is it due?", "date"),
    ("next_step", "Next step", "What happens next?", "todo"),
    ("success", "Success measure", "How will you know it worked?", "text"),
    ("decision", "Decision", "What was decided, and why?", "text"),
    ("risks", "Risks", "What could go wrong?", "text"),
    ("cost", "Cost or savings", "What does it cost or save?", "text"),
    ("affected", "Who's affected", "Who does this affect?", "text"),
];

/// Which questions fit a kind of note: a 1:1 is a conversation, not a project,
/// so it's asked about asks, feedback and blockers, never value or a next action.
fn gap_fields_for(kind: &str) -> &'static [&'static str] {
    match kind {
        "one-on-one" => &["their_asks", "my_asks", "check_next", "feedback", "blockers", "decision"],
        "meeting" => &["decision", "owner", "next_step", "due", "affected", "risks"],
        _ => &["owner", "due", "next_step", "success", "decision", "risks", "cost", "affected"],
    }
}

/// Questions for what a note is missing: the model's picks (field + a
/// suggested answer), less what the note already has, plus the sections
/// the author's other notes in this bed usually have.
fn gap_questions(picked: &[(String, String, String)], usual_missing: &[String], seed: &Seed) -> Vec<GapQuestion> {
    let have = sections(&seed.body);
    let has = |label: &str| have.iter().any(|h| h == &label.to_lowercase() || (label == "Due" && h == "due date"));
    let mut out: Vec<GapQuestion> = vec![];
    for (field, question, suggestion) in picked {
        let Some((f, label, q, kind)) = GAP_FIELDS.iter().find(|(f, ..)| f == field) else { continue };
        if has(label) || out.iter().any(|o| o.field == *f) {
            continue;
        }
        // An owner already in the note's front line, a date in a usable form.
        let mut suggestion = suggestion.trim().trim_start_matches('@').to_string();
        if *kind == "date" && chrono::NaiveDate::parse_from_str(&suggestion, "%Y-%m-%d").is_err() {
            suggestion.clear();
        }
        let question = if question.trim().is_empty() || question.len() > 90 { q.to_string() } else { question.trim().to_string() };
        out.push(GapQuestion { field: f.to_string(), label: label.to_string(), question, kind: kind.to_string(), suggestion });
    }
    for m in usual_missing {
        let words = m.trim().replace('-', " ");
        let mut cs = words.chars();
        let label = cs.next().map(|c| c.to_uppercase().collect::<String>() + cs.as_str()).unwrap_or_default();
        if out.iter().any(|o| o.label.eq_ignore_ascii_case(&label)) || has(&label) {
            continue;
        }
        out.push(GapQuestion { field: "other".into(), label: label.clone(), question: format!("{label}? (your other notes here usually have it)"), kind: "text".into(), suggestion: String::new() });
    }
    out.truncate(8);
    out
}

fn gaps_markdown(qs: &[GapQuestion]) -> String {
    if qs.is_empty() {
        return "Nothing obvious is missing.".into();
    }
    qs.iter().map(|q| format!("- **{}:** {}", q.label, if q.suggestion.is_empty() { "?" } else { &q.suggestion })).collect::<Vec<_>>().join("\n")
}

/// One tool on one note. `focus` is selected text, if any.
pub async fn note_tool(app: &App, seed_id: &str, tool: &str, focus: Option<&str>) -> Result<ToolResult> {
    let result = run_note_tool(app, seed_id, tool, focus).await?;
    app.index.lock().unwrap_or_else(|p| p.into_inner()).log_work("tool", 1.0)?;
    Ok(result)
}

async fn run_note_tool(app: &App, seed_id: &str, tool: &str, focus: Option<&str>) -> Result<ToolResult> {
    if tool == "talking" || tool == "followups" {
        return crate::prep::prep(app, seed_id, tool).await;
    }
    let seed = app.load(seed_id)?;
    if !app.may_read(&seed) {
        crate::bail!("This note is private, and the Gardener is set to an online service. Choose “On this Mac” in Settings to use its tools here.");
    }
    let kind = crate::prep::context(app, &seed).kind;
    // Deterministic first: what your other notes in this bed usually have.
    let usual = usual_sections(app, &seed)?;
    if !check(app).await.ok {
        if tool == "gaps" {
            return Ok(gaps_by_hand(&usual, &seed, &kind));
        }
        crate::bail!("This needs the Gardener: set up the Gardener in Settings and try again.");
    }
    let a = app.almanac();
    let body: String = seed.body.chars().take(6000).collect();
    let focus_line = focus.map(str::trim).filter(|f| !f.is_empty()).map(|f| format!("\nThe author selected this part:\n<<<\n{f}\n>>>\n")).unwrap_or_default();
    let (title, ask, insertable) = match tool {
        "questions" => (
            "Questions to fill in",
            "List 3 to 6 specific questions the author should answer to make this note complete: missing owners, dates, numbers, decisions, \
             or vague items. Format as `**Questions to answer**` followed by `- [ ] question` lines. Nothing else."
                .to_string(),
            true,
        ),
        "explain" => (
            "Explained",
            format!(
                "Explain {} in plain language for someone new: what it means, why it matters, and any jargon or acronyms. \
                 3 to 6 short bullets. Only use what the note says, and say when something isn't explained in it.",
                if focus.is_some() { "the selected part" } else { "this note" }
            ),
            false,
        ),
        "expand" => (
            "Filled in",
            "From this note only, fill in a structured section the author can keep: `**Summary:**` one line, `**Owners:**`, `**Dates:**`, \
             `**Decisions**` bullets, `**Next steps**` as `- [ ]` lines. Write `?` where the note doesn't say. Don't invent anything."
                .to_string(),
            true,
        ),
        "gaps" => (
            "What's missing",
            format!(
                "This note is a {}. What would a manager or stakeholder usually expect to find in it that's missing? Consider: owner, due date, \
                 success measure, decision and rationale, risks, cost or savings, who's affected, next step.{} \
                 List only what's missing, as `- [ ] **Thing:** why it matters` lines (at most 6).",
                if seed.soil.event.is_some() { "meeting note" } else { "work note" },
                if usual.is_empty() { String::new() } else { format!(" The author's other notes in this bed usually have: {}.", usual.join(", ")) }
            ),
            true,
        ),
        "value" => (
            "Value & savings",
            "Help the author document the value of this work. Write a `**Value & savings**` section: `- **Saves:**` time or money \
             (an estimate from the note, marked `(est.)`, or `?`), `- **Who benefits:**`, `- **Risk avoided:**`, `- **How we'll know:**` (a measure). \
             Use only what the note suggests; put `?` where it doesn't say."
                .to_string(),
            true,
        ),
        "flowchart" => (
            "Flowchart",
            "Turn the process, flow or decision in this note into a flowchart, as JSON. `nodes`: 4 to 12 steps, each with a short id \
             (a, b, c…), a label of 2 to 6 words, and a kind: start (what kicks it off), step, decision (a yes/no or either/or choice), \
             question (still open), problem (what's going wrong), or end (the outcome). `edges`: how they connect, from id to id, in order; \
             a decision has two or more edges out, each with a short label like yes / no. Every node should be connected."
                .to_string(),
            true,
        ),
        "recap" => (
            "Recap to send",
            "Draft a short recap message the author could send to the people involved (Slack or email): one line on what this was, \
             decisions, action items with owners and dates, and open questions. Friendly, plain, under 150 words."
                .to_string(),
            false,
        ),
        _ => crate::bail!("Unknown tool."),
    };
    let prompt = format!("Today is {}. A note titled “{}”:\n<<<\n{body}\n>>>\n{focus_line}\n{ask}", chrono::Local::now().format("%Y-%m-%d"), seed.title);
    if tool == "gaps" {
        let schema = serde_json::json!({
            "type": "object",
            "properties": { "missing": { "type": "array", "items": { "type": "object", "properties": {
                "field": { "type": "string", "enum": gap_fields_for(&kind) },
                "question": { "type": "string" },
                "suggestion": { "type": "string" } },
                "required": ["field", "question", "suggestion"] } } },
            "required": ["missing"]
        });
        let ask = format!(
            "This note is {}. Which of these would you expect to find in it that it doesn't clearly say yet: {}? \
             For each that's missing (at most 6), give: field; question: a short question to the author, under 10 words; \
             suggestion: a likely answer taken from the note if it hints at one (a person's name; a date as YYYY-MM-DD; others: under 15 words), else \"\".",
            match kind.as_str() {
                "one-on-one" => "a 1:1 conversation (not a project: don't ask about value, cost or success measures)",
                "meeting" => "a meeting note",
                _ => "a work note",
            },
            gap_fields_for(&kind).join(", ")
        );
        let prompt = format!("Today is {}. A note titled “{}”:\n<<<\n{body}\n>>>\n{focus_line}\n{ask}", chrono::Local::now().format("%Y-%m-%d"), seed.title);
        let v = ollama(app).chat_json(a.model(crate::almanac::Task::Writing), &gardener_system(a.persona), &prompt, schema).await?;
        let picked: Vec<(String, String, String)> = v["missing"]
            .as_array()
            .map(|xs| xs.iter().map(|x| (x["field"].as_str().unwrap_or("").to_string(), x["question"].as_str().unwrap_or("").to_string(), x["suggestion"].as_str().unwrap_or("").to_string())).collect())
            .unwrap_or_default();
        let qs = gap_questions(&picked, &missing_sections(&usual, &seed), &seed);
        return Ok(ToolResult { title: title.into(), markdown: gaps_markdown(&qs), insertable: false, questions: qs });
    }
    if tool == "questions" {
        // Questions you answer in place; each answer goes into the note under a short label.
        let schema = serde_json::json!({
            "type": "object",
            "properties": { "questions": { "type": "array", "items": { "type": "object", "properties": {
                "question": { "type": "string" },
                "label": { "type": "string" },
                "suggestion": { "type": "string" } },
                "required": ["question", "label", "suggestion"] } } },
            "required": ["questions"]
        });
        let ask = format!(
            "This note is {}. List 3 to 6 specific questions the author should answer to make it complete: vague items, missing numbers, \
             decisions or details someone reading it later would need. Skip anything the note already answers. For each give: \
             question: under 12 words; label: 1 to 3 words naming what the answer is (\"Rollback plan\", \"Budget\"); \
             suggestion: a likely answer from the note if it hints at one (under 15 words), else \"\".",
            match kind.as_str() {
                "one-on-one" => "a 1:1 conversation (not a project: don't ask about value, cost or success measures)",
                "meeting" => "a meeting note",
                _ => "a work note",
            }
        );
        let prompt = format!("Today is {}. A note titled “{}”:\n<<<\n{body}\n>>>\n{focus_line}\n{ask}", chrono::Local::now().format("%Y-%m-%d"), seed.title);
        let v = ollama(app).chat_json(a.model(crate::almanac::Task::Writing), &gardener_system(a.persona), &prompt, schema).await?;
        let qs: Vec<GapQuestion> = v["questions"]
            .as_array()
            .map(|xs| {
                xs.iter()
                    .filter_map(|x| {
                        let question = x["question"].as_str()?.trim().to_string();
                        let label = x["label"].as_str().unwrap_or("").trim().trim_end_matches(':').to_string();
                        (!question.is_empty()).then(|| GapQuestion {
                            field: "detail".into(),
                            label: if label.is_empty() { "Detail".into() } else { label },
                            question,
                            kind: "text".into(),
                            suggestion: x["suggestion"].as_str().unwrap_or("").trim().to_string(),
                        })
                    })
                    .take(6)
                    .collect()
            })
            .unwrap_or_default();
        if qs.is_empty() {
            crate::bail!("The Gardener has no questions: this note looks complete.");
        }
        let md = qs.iter().map(|q| format!("- [ ] {}", q.question)).collect::<Vec<_>>().join("\n");
        return Ok(ToolResult { title: title.into(), markdown: format!("**Questions to answer**\n{md}"), insertable: true, questions: qs });
    }
    let mut md = if tool == "flowchart" {
        // The model gives the steps and how they connect; the diagram is built
        // here, so it's always valid and always drawn.
        let schema = serde_json::json!({
            "type": "object",
            "properties": {
                "nodes": { "type": "array", "items": { "type": "object", "properties": {
                    "id": { "type": "string" }, "label": { "type": "string" },
                    "kind": { "type": "string", "enum": ["start", "step", "decision", "question", "problem", "end"] } },
                    "required": ["id", "label", "kind"] } },
                "edges": { "type": "array", "items": { "type": "object", "properties": {
                    "from": { "type": "string" }, "to": { "type": "string" }, "label": { "type": "string" } },
                    "required": ["from", "to"] } }
            },
            "required": ["nodes", "edges"]
        });
        let v = ollama(app).chat_json(a.model(crate::almanac::Task::Writing), &gardener_system(a.persona), &prompt, schema).await?;
        let nodes: Vec<FlowNode> = serde_json::from_value(v["nodes"].clone()).unwrap_or_default();
        let edges: Vec<FlowEdge> = serde_json::from_value(v["edges"].clone()).unwrap_or_default();
        if nodes.is_empty() {
            crate::bail!("The Gardener couldn't find a process in this note to draw.");
        }
        format!("```mermaid\n{}\n```", mermaid_flow(&nodes, &edges))
    } else {
        ollama(app).chat_text(a.model(crate::almanac::Task::Writing), &gardener_system(a.persona), &prompt).await?.trim().to_string()
    };
    if tool == "gaps" && !usual.is_empty() {
        let missing = missing_sections(&usual, &seed);
        if !missing.is_empty() {
            md = format!("{md}\n\n_Your other notes in this bed usually have: {}._", missing.join(", "));
        }
    }
    Ok(ToolResult { title: title.into(), markdown: md, insertable, questions: vec![] })
}

#[derive(Debug, Clone, Default, Deserialize)]
struct FlowNode {
    #[serde(default)]
    id: String,
    #[serde(default)]
    label: String,
    #[serde(default)]
    kind: String,
}

#[derive(Debug, Clone, Default, Deserialize)]
struct FlowEdge {
    #[serde(default)]
    from: String,
    #[serde(default)]
    to: String,
    #[serde(default)]
    label: Option<String>,
}

/// A valid Mermaid flowchart from nodes and edges: shapes by kind, colours
/// by kind, and a straight chain when no edges came back.
fn mermaid_flow(nodes: &[FlowNode], edges: &[FlowEdge]) -> String {
    let clean = |s: &str| s.replace(['"', '`'], "'").replace(['[', ']', '{', '}', '|', '<', '>'], " ").split_whitespace().collect::<Vec<_>>().join(" ");
    let mut ids: Vec<(String, String)> = vec![]; // (model id, our id)
    let mut shapes: Vec<(String, String)> = vec![]; // (our id, its lines)
    let mut seen: HashMap<String, String> = HashMap::new(); // label → our id
    for n in nodes.iter().take(14) {
        let label = clean(&n.label);
        let label = if label.is_empty() { clean(&n.id) } else { label };
        // The same step twice is one step: point both ids at it.
        let key = label.to_lowercase();
        if let Some(existing) = seen.get(&key) {
            ids.push((n.id.trim().to_string(), existing.clone()));
            continue;
        }
        let id = format!("n{}", shapes.len());
        seen.insert(key, id.clone());
        let shape = match n.kind.as_str() {
            "start" | "end" => format!("{id}([\"{label}\"])"),
            "decision" => format!("{id}{{\"{label}\"}}"),
            "question" => format!("{id}{{{{\"❓ {label}\"}}}}"),
            "problem" => format!("{id}[\"⚠️ {label}\"]"),
            _ => format!("{id}[\"{label}\"]"),
        };
        let class = match n.kind.as_str() {
            "start" => "start",
            "end" => "finish",
            "decision" => "decision",
            "question" => "question",
            "problem" => "problem",
            _ => "step",
        };
        shapes.push((id.clone(), format!("    {shape}\n    class {id} {class}")));
        ids.push((n.id.trim().to_string(), id));
    }
    let find = |x: &str| ids.iter().find(|(m, _)| m.eq_ignore_ascii_case(x.trim())).map(|(_, o)| o.clone());
    let mut arrows: Vec<String> = vec![];
    let mut pairs: Vec<(String, String)> = vec![];
    for e in edges {
        let (Some(a), Some(b)) = (find(&e.from), find(&e.to)) else { continue };
        if a == b || pairs.contains(&(a.clone(), b.clone())) {
            continue;
        }
        let label = e.label.as_deref().map(clean).filter(|l| !l.is_empty());
        arrows.push(match label {
            Some(l) => format!("    {a} -->|{l}| {b}"),
            None => format!("    {a} --> {b}"),
        });
        pairs.push((a, b));
    }
    let mut out = vec!["flowchart TD".to_string()];
    if arrows.is_empty() {
        out.extend(shapes.iter().map(|(_, lines)| lines.clone()));
        for w in shapes.windows(2) {
            out.push(format!("    {} --> {}", w[0].0, w[1].0));
        }
    } else {
        // A step nothing leads to or from is left out: it isn't part of the flow.
        for (id, lines) in &shapes {
            if pairs.iter().any(|(a, b)| a == id || b == id) {
                out.push(lines.clone());
            }
        }
        out.extend(arrows);
    }
    out.push("    classDef start fill:#e3efe4,stroke:#3f7d4e,color:#1f3d27".into());
    out.push("    classDef finish fill:#3f7d4e,stroke:#2f6b3d,color:#ffffff".into());
    out.push("    classDef step fill:#f3f1ec,stroke:#9a978e,color:#24231f".into());
    out.push("    classDef decision fill:#fdf1dc,stroke:#d98a00,color:#5a3a06".into());
    out.push("    classDef question fill:#e8eefc,stroke:#2d4fa3,color:#1d356f".into());
    out.push("    classDef problem fill:#fde4e1,stroke:#c0392b,color:#6b1d14".into());
    out.join("\n")
}

/// Bold labels and headings most of this bed's other notes have ("Decisions", "Action items").
fn usual_sections(app: &App, seed: &Seed) -> Result<Vec<String>> {
    let (Some(p), Some(b)) = (&seed.plot, &seed.bed) else { return Ok(vec![]) };
    let siblings: Vec<Seed> = app.seeds_in(&format!("{p}/{b}"))?.into_iter().filter(|s| s.id != seed.id).collect();
    if siblings.len() < 2 {
        return Ok(vec![]);
    }
    let mut count: HashMap<String, usize> = HashMap::new();
    for s in &siblings {
        let mut mine = sections(&s.body);
        mine.sort();
        mine.dedup();
        for l in mine {
            *count.entry(l).or_default() += 1;
        }
    }
    let mut usual: Vec<String> = count.into_iter().filter(|(_, n)| *n * 2 >= siblings.len()).map(|(l, _)| l).collect();
    usual.sort();
    Ok(usual)
}

/// "## Decisions" and "**Action items**" -> ["decisions", "action items"].
fn sections(body: &str) -> Vec<String> {
    static LABEL: std::sync::LazyLock<regex::Regex> = std::sync::LazyLock::new(|| regex::Regex::new(r"^(?:#{1,4}\s+(.+?)|\*\*([^*]+?):?\*\*:?(?:\s.*)?)\s*$").unwrap());
    body.lines()
        .filter_map(|l| LABEL.captures(l.trim()).and_then(|c| c.get(1).or(c.get(2))).map(|m| m.as_str().trim_end_matches(':').trim().to_lowercase()))
        .filter(|l| l.len() <= 30)
        .collect()
}

fn missing_sections(usual: &[String], seed: &Seed) -> Vec<String> {
    let have = sections(&seed.body);
    usual.iter().filter(|u| !have.contains(u)).cloned().collect()
}

fn gaps_by_hand(usual: &[String], seed: &Seed, kind: &str) -> ToolResult {
    // Without the Gardener: the basics for this kind of note, and what this bed's notes usually have.
    let basics: Vec<(String, String, String)> = gap_fields_for(kind).iter().take(3).map(|f| (f.to_string(), String::new(), String::new())).collect();
    let qs = gap_questions(&basics, &missing_sections(usual, seed), seed);
    ToolResult { title: "What's missing".into(), markdown: gaps_markdown(&qs), insertable: false, questions: qs }
}

// ------------------------------------------------------------ suggestions

#[derive(Debug, Clone, Serialize)]
pub struct WorkflowSuggestion {
    /// "habit" (you usually do it), "expected" (most teams expect it), "remind".
    pub kind: String,
    pub message: String,
    /// The report to write, if any.
    pub report: Option<String>,
    pub farmer: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct Workflows {
    pub reports: Vec<ReportKind>,
    /// Report key -> when you last wrote one.
    pub last: HashMap<String, String>,
    pub suggestions: Vec<WorkflowSuggestion>,
    pub recent: Vec<SeedSummary>,
}

pub fn workflows(app: &App) -> Result<Workflows> {
    let (all, _) = app.garden.lock().unwrap_or_else(|p| p.into_inner()).all();
    let reports: Vec<&Seed> = all.iter().filter(|s| !s.composted && s.markers.iter().any(|m| m == "report")).collect();
    let mut last: HashMap<String, String> = HashMap::new();
    for r in &reports {
        if let Some(k) = r.markers.iter().find_map(|m| m.strip_prefix("report-")) {
            let e = last.entry(k.to_string()).or_default();
            if r.created > *e {
                *e = r.created.clone();
            }
        }
    }
    let days_since = |iso: &str| chrono::DateTime::parse_from_rfc3339(iso).map(|t| (chrono::Utc::now() - t.with_timezone(&chrono::Utc)).num_days()).unwrap_or(9999);
    let mut suggestions = vec![];
    let kinds = report_kinds();
    // You usually write it, but it's overdue.
    for k in kinds.iter().filter(|k| k.every_days > 0) {
        let n = reports.iter().filter(|r| r.markers.iter().any(|m| *m == format!("report-{}", k.key))).count();
        if let Some(when) = last.get(k.key) {
            let d = days_since(when);
            if n >= 2 && d > k.every_days + k.every_days / 2 {
                suggestions.push(WorkflowSuggestion {
                    kind: "habit".into(),
                    message: format!("You usually write a {} every {}; the last one was {d} days ago.", k.name.to_lowercase(), if k.every_days == 1 { "day".into() } else { format!("{} days", k.every_days) }),
                    report: Some(k.key.into()),
                    farmer: None,
                });
            }
        }
    }
    // What most teams expect.
    let live = app.live_seeds();
    let active = live.iter().filter(|s| matches!(s.plot.as_deref(), Some("projects" | "shipping"))).count();
    let decisions = live.iter().filter(|s| s.body.lines().any(|l| crate::threads::classify_line(l) == Some(crate::threads::ThreadKind::Decision))).count();
    let thorns = app.thorns().map(|t| t.len()).unwrap_or(0);
    let expect = |key: &str, cond: bool, msg: String, out: &mut Vec<WorkflowSuggestion>| {
        let stale = last.get(key).is_none_or(|w| days_since(w) > kinds.iter().find(|k| k.key == key).map(|k| k.every_days).unwrap_or(30));
        if cond && stale {
            out.push(WorkflowSuggestion { kind: "expected".into(), message: msg, report: Some(key.into()), farmer: None });
        }
    };
    expect("status", active >= 1 || live.len() >= 10, "Most managers expect a regular status update: on track, at risk, and what you need.".into(), &mut suggestions);
    expect("decisions", decisions >= 2, format!("{decisions} notes record decisions. A decision log keeps them findable when someone asks “why did we…?”"), &mut suggestions);
    expect("risks", thorns >= 3, format!("{thorns} friction points are open. A risks & blockers summary makes them visible before they cost you."), &mut suggestions);
    expect("value", active >= 1, "Document the value you're delivering: time saved, cost, risk avoided. It's what reviews and budgets ask for.".into(), &mut suggestions);
    // People you usually meet but haven't lately.
    if let Ok(f) = app.farmers() {
        let roster_seeds = &live;
        for p in f.people.iter().filter(|p| p.meetings >= 3) {
            let mut dates: Vec<String> = roster_seeds
                .iter()
                .filter(|s| s.soil.event.as_ref().is_some_and(|e| e.attendees.iter().any(|a| crate::farmers::norm(&a.name) == crate::farmers::norm(&p.farmer.name))))
                .map(|s| s.created.clone())
                .collect();
            dates.sort();
            if dates.len() < 3 {
                continue;
            }
            let span = days_since(&dates[0]) - days_since(dates.last().unwrap());
            let gap = (span / (dates.len() as i64 - 1)).max(1);
            let since = days_since(dates.last().unwrap());
            if since > gap * 2 && since >= 7 {
                suggestions.push(WorkflowSuggestion {
                    kind: "habit".into(),
                    message: format!("You usually meet {} about every {gap} days; it's been {since}.", p.farmer.name),
                    report: None,
                    farmer: Some(p.farmer.id.clone()),
                });
            }
        }
    }
    let mut recent: Vec<&Seed> = reports.clone();
    recent.sort_by(|a, b| b.created.cmp(&a.created));
    Ok(Workflows { reports: kinds, last, suggestions, recent: recent.into_iter().take(8).map(summarize).collect() })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_the_sections_your_notes_usually_have() {
        let body = "## Decisions\n- ship it\n**Action items**\n- [ ] x\n**Owner:** Sam\n# A very long heading that is clearly not a section label";
        assert_eq!(sections(body), vec!["decisions", "action items", "owner"]);
        let seed = Seed { body: "**Decisions**\n- y".into(), ..Default::default() };
        assert_eq!(missing_sections(&["action items".into(), "decisions".into()], &seed), vec!["action items"]);
    }

    #[test]
    fn reports_lead_with_figures_and_keep_words_short() {
        let k = report_kinds().into_iter().find(|k| k.key == "weekly").unwrap();
        let words = "**In short:** Shipped the login fix.\n\n## Highlights\n\n- a · [[x]]";
        let f = Facts {
            notes: 3, new: 1, done: 2, open: vec![Sprout { text: "Call Sam".into(), seed_title: "1:1".into(), due: Some("2000-01-01".into()), ..Default::default() }],
            overdue: 1, meetings: 1, activity: vec![("Mon 1".into(), 1), ("Tue 2".into(), 2)], activity_unit: "day",
            fields: vec![("Shipping".into(), 2), ("Parked".into(), 1)], people: vec![], decisions: vec![("Use Postgres".into(), "Arch".into(), "2026-12-01".into())], thorns: vec![],
        };
        let body = compose(&k, &f, &words, &[Seed { title: "x".into(), ..Default::default() }], "everything");
        assert!(body.starts_with("**In short:**"));
        assert!(body.contains("```chart\nstats At a glance\nNotes: 3"));
        assert!(body.contains("Overdue: 1 !"));
        assert!(body.contains("```chart\ncolumns Notes written, by day\nMon 1: 1"));
        assert!(f.standing().contains("1 to-do overdue"));
        assert!(body.contains("```chart\nbars Where the work went\nShipping: 2"));
        assert!(body.contains("Call Sam | 1:1 | 2000-01-01 !"));
        assert!(body.contains("Use Postgres | Arch | 2026-12-01"));
        assert!(body.find("## Highlights").unwrap() < body.find("Decisions\nDecision |").unwrap());
    }

    #[test]
    fn missing_pieces_become_questions() {
        let mut seed = Seed::default();
        seed.body = "Plan the cutover.\n\n**Owner:** [@Tom Becker](person:Tom Becker)\n".into();
        let picked = vec![
            ("owner".to_string(), "Who owns it?".to_string(), "Tom".to_string()),
            ("due".to_string(), "When?".to_string(), "next Friday".to_string()),
            ("risks".to_string(), "".to_string(), "Data loss during cutover".to_string()),
            ("nonsense".to_string(), "?".to_string(), "".to_string()),
        ];
        let qs = gap_questions(&picked, &["rollback plan".to_string()], &seed);
        let fields: Vec<&str> = qs.iter().map(|q| q.field.as_str()).collect();
        // the owner is already there; the field we don't know is dropped
        assert_eq!(fields, vec!["due", "risks", "other"], "{qs:?}");
        // a date that isn't one is no suggestion
        assert_eq!(qs[0].kind, "date");
        assert_eq!(qs[0].suggestion, "");
        assert_eq!(qs[1].question, "What could go wrong?");
        assert_eq!(qs[2].label, "Rollback plan");
    }

    #[test]
    fn flowcharts_are_always_drawable() {
        let n = |id: &str, label: &str, kind: &str| FlowNode { id: id.into(), label: label.into(), kind: kind.into() };
        let nodes = vec![n("a", "Paged 6 times", "problem"), n("b", "Can we auto-restart \"cache\"?", "decision"), n("c", "Auto-restart", "step"), n("d", "New rotation", "end")];
        let edges = vec![FlowEdge { from: "a".into(), to: "b".into(), label: None }, FlowEdge { from: "b".into(), to: "c".into(), label: Some("yes".into()) }, FlowEdge { from: "B".into(), to: "d".into(), label: Some("no".into()) }, FlowEdge { from: "x".into(), to: "a".into(), label: None }];
        let m = mermaid_flow(&nodes, &edges);
        assert!(m.starts_with("flowchart TD"));
        assert!(m.contains("n1{\"Can we auto-restart 'cache'?\"}"), "{m}");
        assert!(m.contains("n1 -->|yes| n2") && m.contains("n1 -->|no| n3"), "{m}");
        assert!(!m.contains("x -->"));
        // no edges: a chain
        let chain = mermaid_flow(&nodes[..3], &[]);
        assert!(chain.contains("n0 --> n1") && chain.contains("n1 --> n2"));
        // the same step twice is one box; a step that connects to nothing is left out
        let nodes = vec![n("a", "Review renewal", "step"), n("b", "Finance blocked", "problem"), n("c", "Review renewal", "decision"), n("d", "Lonely", "step")];
        let edges = vec![FlowEdge { from: "a".into(), to: "b".into(), label: None }, FlowEdge { from: "b".into(), to: "c".into(), label: None }];
        let m = mermaid_flow(&nodes, &edges);
        assert_eq!(m.matches("Review renewal").count(), 1, "{m}");
        assert!(!m.contains("Lonely"), "{m}");
        assert!(m.contains("n0 --> n1") && m.contains("n1 --> n0"), "{m}");
    }

    #[test]
    fn scopes_round_trip() {
        let s: Scope = serde_json::from_str(r#"{"kind":"bed","id":"projects/migration"}"#).unwrap();
        assert!(matches!(s, Scope::Bed(ref k) if k == "projects/migration"));
        let s: Scope = serde_json::from_str(r#"{"kind":"all"}"#).unwrap();
        assert!(matches!(s, Scope::All));
    }
}
