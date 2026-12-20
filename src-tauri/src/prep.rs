//! Getting ready for a conversation. A 1:1 isn't a project: it doesn't need a
//! "value" or a "next action", it needs things to talk about. From your notes
//! with that person (or that recurring meeting) this gathers what to follow
//! up on (open asks either way, quiet threads, overdue items) and drafts
//! talking points (what you finished, what you worked on that involves them,
//! tickets to update them on, questions left open last time).

use crate::app::App;
use crate::error::Result;
use crate::model::{BedKind, Seed};
use crate::text;
use crate::threads::{self, ThreadKind};
use crate::workflows::ToolResult;
use chrono::{DateTime, Duration, Local};
use regex::Regex;
use serde::Serialize;
use std::collections::HashSet;
use std::sync::LazyLock;

/// What kind of note this is, which decides what to suggest for it.
#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct NoteContext {
    /// "one-on-one", "meeting", "project" or "note".
    pub kind: String,
    /// For a 1:1: who with (their Farmers id and name).
    pub person: Option<(String, String)>,
}

static ONE_ON_ONE: std::sync::LazyLock<regex::Regex> =
    std::sync::LazyLock::new(|| regex::Regex::new(r"(?i)(?:^|[^\w])(1:1|1-1|1on1|1-on-1|one[- ]on[- ]one)(?:$|[^\w])").expect("1:1"));

/// A 1:1 by its own look, wherever it's filed: "Dana 1:1", a one-on-one tag,
/// or the 1:1 template's "Their topics" and "My topics".
pub fn looks_like_one_on_one(seed: &Seed) -> bool {
    let body = seed.body.to_lowercase();
    ONE_ON_ONE.is_match(&seed.title)
        || seed.markers.iter().any(|m| m == "one-on-one" || m == "1-1" || m == "1on1")
        || (body.contains("their topics") && body.contains("my topics"))
}

/// Who a 1:1 is with, from its title ("Dana 1:1 · Dec 17"), or the one person it mentions.
fn person_in(app: &App, seed: &Seed) -> Option<(String, String)> {
    let r = app.roster();
    let named: String = ONE_ON_ONE.split(&seed.title).next().unwrap_or("").replace(['/', '·', '|', '-', ':'], " ").trim().to_string();
    let named = named.trim_end_matches(|c: char| !c.is_alphanumeric()).trim();
    let found = (!named.is_empty() && !named.eq_ignore_ascii_case("me"))
        .then(|| {
            r.resolve(named, None).or_else(|| {
                // A first name alone: the one farmer whose name starts with it.
                let first = crate::farmers::norm(named.split_whitespace().next().unwrap_or(""));
                let hits: Vec<usize> = r.farmers.iter().enumerate().filter(|(_, f)| crate::farmers::norm(f.name.split_whitespace().next().unwrap_or("")) == first).map(|(i, _)| i).collect();
                (hits.len() == 1).then(|| hits[0])
            })
        })
        .flatten()
        .or_else(|| match seed.soil.people.as_slice() {
            [p] => r.resolve(&p.name, p.email.as_deref()),
            _ => None,
        });
    found.map(|i| (r.farmers[i].id.clone(), r.farmers[i].name.clone()))
}

pub fn context(app: &App, seed: &Seed) -> NoteContext {
    let meta = match (&seed.plot, &seed.bed) {
        (Some(p), Some(b)) => app.garden.lock().unwrap_or_else(|e| e.into_inner()).bed_meta(p, b),
        _ => None,
    };
    let one_on_one = meta.as_ref().is_some_and(|m| m.kind == BedKind::OneOnOne) || seed.soil.event.as_ref().is_some_and(|e| e.is_one_on_one) || looks_like_one_on_one(seed);
    let kind = if one_on_one {
        "one-on-one"
    } else if meta.as_ref().is_some_and(|m| m.kind == BedKind::Meeting) || seed.soil.event.is_some() {
        "meeting"
    } else if meta.as_ref().is_some_and(|m| m.kind == BedKind::Project) {
        "project"
    } else {
        "note"
    };
    let person = if one_on_one {
        let r = app.roster();
        // The bed's person, or else the meeting's other attendee.
        let candidates: Vec<crate::model::Person> = meta
            .as_ref()
            .and_then(|m| m.person.clone())
            .into_iter()
            .chain(seed.soil.event.iter().flat_map(|e| e.attendees.clone()))
            .collect();
        candidates.iter().find_map(|p| r.resolve(&p.name, p.email.as_deref()).map(|i| (r.farmers[i].id.clone(), r.farmers[i].name.clone()))).or_else(|| person_in(app, seed))
    } else {
        None
    };
    NoteContext { kind: kind.into(), person }
}

#[derive(Debug, Clone, PartialEq)]
struct Item {
    text: String,
    why: String,
    from: Option<String>,
}

fn days_ago(ts: &str) -> i64 {
    DateTime::parse_from_rfc3339(ts).map(|t| (Local::now().date_naive() - t.with_timezone(&Local).date_naive()).num_days()).unwrap_or(0)
}

/// A due date as people say it: "Dec 10", or "Wed" within the coming week.
fn day_label(d: &str) -> String {
    let Ok(date) = chrono::NaiveDate::parse_from_str(d, "%Y-%m-%d") else { return d.to_string() };
    let days = (date - Local::now().date_naive()).num_days();
    match days {
        0 => "today".into(),
        1 => "tomorrow".into(),
        2..=6 => date.format("%a").to_string(),
        _ => date.format("%b %-d").to_string(),
    }
}

fn when(ts: &str) -> String {
    match days_ago(ts) {
        0 => "today".into(),
        1 => "yesterday".into(),
        d if d < 7 => format!("{d} days ago"),
        _ => DateTime::parse_from_rfc3339(ts).map(|t| t.format("%b %-d").to_string()).unwrap_or_default(),
    }
}

/// What's open with this person or in this meeting: to-dos, quiet threads, overdue items.
fn follow_ups(app: &App, seed: &Seed, ctx: &NoteContext, others: &[&Seed]) -> Result<Vec<Item>> {
    let today = Local::now().format("%Y-%m-%d").to_string();
    let mut out: Vec<Item> = vec![];
    let mut seen: HashSet<String> = HashSet::new();
    let mut add = |out: &mut Vec<Item>, text: String, why: String, from: Option<String>| {
        let key = text.to_lowercase();
        if seen.insert(key) {
            out.push(Item { text, why, from });
        }
    };
    // Open to-dos from earlier notes in this bed (and with this person anywhere).
    let mut open: Vec<(crate::model::Sprout, String)> = vec![];
    for s in others.iter().filter(|s| s.id != seed.id) {
        for p in text::sprouts(&s.id, &s.title, s.bed.as_deref(), &s.body).into_iter().filter(|p| !p.done) {
            open.push((p, s.created.clone()));
        }
    }
    if let Some((id, _)) = &ctx.person {
        if let Ok(page) = app.farmer(id) {
            for p in page.todos.into_iter().filter(|p| p.seed_id != seed.id) {
                let created = app.load(&p.seed_id).map(|s| s.created).unwrap_or_default();
                open.push((p, created));
            }
        }
    }
    open.sort_by(|a, b| a.0.due.clone().unwrap_or_else(|| "9999".into()).cmp(&b.0.due.clone().unwrap_or_else(|| "9999".into())).then(a.1.cmp(&b.1)));
    for (p, created) in open {
        let t = text::plain_text(&p.text);
        let why = match p.due.as_deref() {
            Some(d) if d < today.as_str() => format!("overdue since {}", day_label(d)),
            Some(d) => format!("due {}", day_label(d)),
            None => format!("open since {}", when(&created)),
        };
        add(&mut out, t, why, Some(p.seed_title.clone()));
    }
    // Things said in earlier conversations that never went anywhere.
    for s in others.iter().filter(|s| s.id != seed.id && days_ago(&s.created) <= 90) {
        for th in threads::in_seed(s, days_ago(&s.updated), 1.0) {
            if matches!(th.kind, ThreadKind::FollowUp | ThreadKind::Question | ThreadKind::Decision) && !th.text.trim().is_empty() {
                let why = match th.kind {
                    ThreadKind::Question => format!("asked {} and not answered since", when(&s.created)),
                    ThreadKind::Decision => format!("decided {}: check it happened", when(&s.created)),
                    _ => format!("said {}, nothing since", when(&s.created)),
                };
                add(&mut out, th.text.clone(), why, Some(s.title.clone()));
            }
        }
    }
    out.truncate(12);
    Ok(out)
}

/// Things worth raising: what got done, what you worked on that involves them, tickets.
fn candidates(app: &App, seed: &Seed, ctx: &NoteContext, others: &[&Seed], since: &str) -> Result<Vec<Item>> {
    let mut out: Vec<Item> = vec![];
    let in_bed: HashSet<&str> = others.iter().map(|s| s.id.as_str()).collect();
    let theirs: HashSet<String> = match &ctx.person {
        Some((id, _)) => app.farmer(id).map(|p| p.seeds.into_iter().map(|s| s.id).collect()).unwrap_or_default(),
        None => HashSet::new(),
    };
    // Finished since last time.
    for p in app.sprouts(true, Some(since))?.into_iter().filter(|p| p.done && p.done_on.as_deref().is_some_and(|d| d >= since)) {
        if in_bed.contains(p.seed_id.as_str()) || theirs.contains(&p.seed_id) {
            out.push(Item { text: format!("Done: {}", text::plain_text(&p.text)), why: "finished since you last met".into(), from: Some(p.seed_title.clone()) });
        }
    }
    // Your other work since then that involves them.
    let seeds = app.live_seeds();
    let mut recent: Vec<&Seed> = seeds.iter().filter(|s| s.id != seed.id && !in_bed.contains(s.id.as_str()) && theirs.contains(&s.id) && s.updated.as_str() >= since).collect();
    recent.sort_by(|a, b| b.updated.cmp(&a.updated));
    for s in recent.into_iter().take(5) {
        out.push(Item { text: format!("Update on {}", if s.title.is_empty() { "a note" } else { &s.title }), why: format!("you worked on it {}", when(&s.updated)), from: Some(s.title.clone()) });
    }
    // Tickets that come up between you.
    let mut keys: Vec<String> = others.iter().filter(|s| days_ago(&s.updated) <= 45).flat_map(|s| s.soil.jira.clone()).collect();
    keys.sort();
    keys.dedup();
    for k in keys.into_iter().take(4) {
        out.push(Item { text: format!("Where {k} stands"), why: "came up in earlier conversations".into(), from: None });
    }
    Ok(out)
}

fn markdown(points: &[Item], follow: &[Item], who: &str) -> String {
    let mut md = String::new();
    if !points.is_empty() {
        md.push_str(&format!("## Talking points{who}\n"));
        for p in points {
            md.push_str(&format!("- {}{}\n", p.text, if p.why.is_empty() { String::new() } else { format!(" _({})_", p.why) }));
        }
    }
    if !follow.is_empty() {
        md.push_str("\n## Follow up\n");
        for f in follow {
            let from = f.from.as_deref().filter(|t| !t.is_empty()).map(|t| format!(" · from [[{t}]]")).unwrap_or_default();
            // Plain bullets: they are already to-dos in the notes they came from.
            md.push_str(&format!("- {} _({})_{from}\n", f.text, f.why));
        }
    }
    md.trim().to_string()
}

/// "talking" (talking points, plus what to follow up on) or "followups" (just those).
pub async fn prep(app: &App, seed_id: &str, what: &str) -> Result<ToolResult> {
    let seed = app.load(seed_id)?;
    let ctx = context(app, &seed);
    let seeds = app.live_seeds();
    // Earlier notes in the same bed (the same 1:1 or meeting series), newest first.
    let mut others: Vec<&Seed> = seeds.iter().filter(|s| s.id != seed.id && s.bed.is_some() && s.plot == seed.plot && s.bed == seed.bed).collect();
    others.sort_by(|a, b| b.created.cmp(&a.created));
    let since = others
        .first()
        .and_then(|s| DateTime::parse_from_rfc3339(&s.created).ok())
        .map(|t| t.with_timezone(&Local).format("%Y-%m-%d").to_string())
        .unwrap_or_else(|| (Local::now() - Duration::days(14)).format("%Y-%m-%d").to_string());
    let follow = follow_ups(app, &seed, &ctx, &others)?;
    let who = ctx.person.as_ref().map(|(_, n)| format!(" with {n}")).unwrap_or_default();
    if what == "followups" {
        let md = if follow.is_empty() { "Nothing open to follow up on. 🌤".to_string() } else { markdown(&[], &follow, &who) };
        return Ok(ToolResult { title: format!("Follow-ups{who}"), markdown: md, insertable: !follow.is_empty(), questions: vec![] });
    }
    let mut points = candidates(app, &seed, &ctx, &others, &since)?;
    // The Gardener turns the raw material into a conversation.
    if crate::gardener::check(app).await.ok {
        let last: String = others.first().map(|s| s.body.chars().take(2500).collect()).unwrap_or_default();
        let list = |xs: &[Item]| xs.iter().map(|x| format!("- {} ({})", x.text, x.why)).collect::<Vec<_>>().join("\n");
        let prompt = format!(
            "Today is {}. Prepare talking points for {}.\n\nLast time's notes:\n<<<\n{}\n>>>\n\nStill open between us:\n{}\n\nSince then:\n{}\n\n\
             Write 3 to 7 talking points for this conversation, most important first. Each: `text` (under 14 words, a topic or question to raise, \
             not a to-do) and `why` (under 10 words: what in the notes prompted it). Use only what's above; include asking about anything they're blocked on \
             or were asked to do, sharing what was finished, and questions left open. Don't repeat the follow-up items word for word.",
            Local::now().format("%Y-%m-%d (%A)"),
            if who.is_empty() { "this meeting".to_string() } else { format!("a 1:1{who}") },
            if last.is_empty() { "(none yet)" } else { &last },
            if follow.is_empty() { "(nothing)".to_string() } else { list(&follow) },
            if points.is_empty() { "(nothing recorded)".to_string() } else { list(&points) },
        );
        let schema = serde_json::json!({
            "type": "object",
            "properties": { "points": { "type": "array", "items": { "type": "object",
                "properties": { "text": { "type": "string" }, "why": { "type": "string" } }, "required": ["text", "why"] } } },
            "required": ["points"]
        });
        let a = app.almanac();
        if let Ok(v) = crate::gardener::ollama(app).chat_json(a.model(crate::almanac::Task::Writing), "You help someone prepare for a conversation at work. Plain, specific, brief.", &prompt, schema).await {
            let drafted: Vec<Item> = v["points"]
                .as_array()
                .map(|xs| {
                    xs.iter()
                        .filter_map(|x| {
                            let t = x["text"].as_str()?.trim().to_string();
                            (!t.is_empty()).then(|| Item { text: t, why: x["why"].as_str().unwrap_or("").trim().to_string(), from: None })
                        })
                        .take(7)
                        .collect()
                })
                .unwrap_or_default();
            if !drafted.is_empty() {
                points = drafted;
                app.index.lock().unwrap_or_else(|p| p.into_inner()).log_work("tool", 1.0)?;
            }
        }
    }
    if points.is_empty() && follow.is_empty() {
        return Ok(ToolResult {
            title: format!("Talking points{who}"),
            markdown: "Nothing in your notes yet to build on. After this conversation, write down what was asked either way: next time, it comes back here.".into(),
            insertable: false,
            questions: vec![],
        });
    }
    Ok(ToolResult { title: format!("Talking points{who}"), markdown: markdown(&points, &follow, &who), insertable: true, questions: vec![] })
}

/// Lines in `seeds` that mention someone (by full or first name), as plain text with where they came from.
fn lines_about(seeds: &[&Seed], name: &str) -> Vec<(String, String)> {
    let first = name.split_whitespace().next().unwrap_or(name);
    let re = regex::Regex::new(&format!(r"(?i)\b({}|{})\b", regex::escape(name), regex::escape(first))).expect("name");
    let mut out = vec![];
    for s in seeds {
        for line in s.body.lines() {
            let t = text::plain_text(line.trim().trim_start_matches(['-', '*', '+', '#']).trim().trim_start_matches("[ ]").trim_start_matches("[x]").trim());
            if t.len() >= 12 && re.is_match(&t) {
                out.push((t.chars().take(200).collect(), s.title.clone()));
            }
        }
    }
    out
}

fn bullets(xs: &[String], empty: &str) -> String {
    if xs.is_empty() {
        format!("- {empty}\n")
    } else {
        xs.iter().map(|x| format!("- {x}\n")).collect()
    }
}

/// A new 1:1 note with someone, filled in from your notes: how things are going for
/// them, what they've been working on, issues that came up, talking points and
/// follow-ups, then room for the conversation itself. Filed with your earlier 1:1s.
pub async fn new_one_on_one(app: &App, farmer_id: &str) -> Result<Seed> {
    let page = app.farmer(farmer_id)?;
    let name = page.summary.farmer.name.clone();
    if page.summary.farmer.my_manager {
        return with_my_manager(app, &page).await;
    }
    let ids: HashSet<String> = page.seeds.iter().map(|s| s.id.clone()).collect();
    let seeds = app.live_seeds();
    let theirs: Vec<&Seed> = seeds.iter().filter(|s| ids.contains(&s.id) && s.plot.as_deref() != Some(crate::garden::HARVEST_PLOT)).collect();
    let mut ones: Vec<&Seed> = theirs.iter().copied().filter(|s| looks_like_one_on_one(s) || context(app, s).kind == "one-on-one").collect();
    ones.sort_by(|a, b| b.created.cmp(&a.created));
    let ctx = NoteContext { kind: "one-on-one".into(), person: Some((farmer_id.to_string(), name.clone())) };
    let none = Seed::default();
    let since = ones
        .first()
        .and_then(|s| DateTime::parse_from_rfc3339(&s.created).ok())
        .map(|t| t.with_timezone(&Local).format("%Y-%m-%d").to_string())
        .unwrap_or_else(|| (Local::now() - Duration::days(21)).format("%Y-%m-%d").to_string());
    let follow = follow_ups(app, &none, &ctx, &ones)?;
    let mut points = candidates(app, &none, &ctx, &ones, &since)?;
    // What their notes say since you last met (or the last three weeks).
    let recent: Vec<&Seed> = theirs.iter().copied().filter(|s| s.updated.as_str() >= since.as_str()).collect();
    let about = lines_about(&recent, &name);
    let mut doing: Vec<String> = about.iter().take(6).map(|(t, from)| format!("{t} · [[{from}]]")).collect();
    let mut issues: Vec<String> = recent.iter().flat_map(|s| threads::thorns_in(s).into_iter().map(move |t| format!("{} · [[{}]]", t.text, s.title))).take(5).collect();
    let mut going = String::new();

    if crate::gardener::check(app).await.ok && (!about.is_empty() || !follow.is_empty() || !points.is_empty()) {
        let raw = about.iter().take(40).map(|(t, from)| format!("- {t} (from “{from}”)")).collect::<Vec<_>>().join("\n");
        let open = follow.iter().map(|f| format!("- {} ({})", f.text, f.why)).collect::<Vec<_>>().join("\n");
        let since_then = points.iter().map(|p| format!("- {} ({})", p.text, p.why)).collect::<Vec<_>>().join("\n");
        let last: String = ones.first().map(|s| s.body.chars().take(2000).collect()).unwrap_or_default();
        let prompt = format!(
            "Today is {}. I'm preparing for a 1:1 with {name}. From my notes only:\n\nLines that mention them:\n{}\n\nStill open between us:\n{}\n\nSince we last met:\n{}\n\nOur last 1:1:\n<<<\n{}\n>>>\n\n\
             Write: `going`: one or two plain sentences on how things seem to be going for them; `doing`: up to 5 things they've been working on or doing (under 14 words each); \
             `issues`: up to 4 problems, blockers or concerns that came up involving them; `points`: 3 to 6 talking points for the 1:1, each `text` (a topic or question, under 14 words) \
             and `why` (under 10 words). Only use what's in the notes; leave a list empty rather than guess.",
            Local::now().format("%Y-%m-%d (%A)"),
            if raw.is_empty() { "(none)".into() } else { raw },
            if open.is_empty() { "(nothing)".into() } else { open },
            if since_then.is_empty() { "(nothing recorded)".into() } else { since_then },
            if last.is_empty() { "(this is the first)" } else { &last },
        );
        let list = serde_json::json!({ "type": "array", "items": { "type": "string" } });
        let schema = serde_json::json!({
            "type": "object",
            "properties": {
                "going": { "type": "string" }, "doing": list, "issues": list,
                "points": { "type": "array", "items": { "type": "object", "properties": { "text": { "type": "string" }, "why": { "type": "string" } }, "required": ["text", "why"] } }
            },
            "required": ["going", "doing", "issues", "points"]
        });
        let a = app.almanac();
        if let Ok(v) = crate::gardener::ollama(app).chat_json(a.model(crate::almanac::Task::Writing), "You help a manager prepare for a 1:1. Plain, specific, kind, brief.", &prompt, schema).await {
            let strs = |k: &str| -> Vec<String> { v[k].as_array().map(|xs| xs.iter().filter_map(|x| x.as_str()).map(|x| x.trim().to_string()).filter(|x| !x.is_empty()).collect()).unwrap_or_default() };
            going = v["going"].as_str().unwrap_or("").trim().to_string();
            let d = strs("doing");
            if !d.is_empty() {
                doing = d;
            }
            let i = strs("issues");
            if !i.is_empty() {
                issues = i;
            }
            let p: Vec<Item> = v["points"]
                .as_array()
                .map(|xs| xs.iter().filter_map(|x| Some(Item { text: x["text"].as_str()?.trim().to_string(), why: x["why"].as_str().unwrap_or("").trim().to_string(), from: None })).filter(|x| !x.text.is_empty()).take(6).collect())
                .unwrap_or_default();
            if !p.is_empty() {
                points = p;
            }
            app.index.lock().unwrap_or_else(|p| p.into_inner()).log_work("tool", 1.0)?;
        }
    }

    let mut body = String::new();
    body.push_str(&format!("## How things are going\n{}\n\n", if going.is_empty() { "?".to_string() } else { going }));
    body.push_str(&format!("## What they've been working on\n{}\n", bullets(&doing, "Nothing in your notes since you last met.")));
    body.push_str(&format!("## Issues that came up\n{}\n", bullets(&issues, "None noted.")));
    let prepared = markdown(&points, &follow, "");
    if !prepared.is_empty() {
        body.push_str(&prepared);
        body.push_str("\n\n");
    }
    body.push_str("## Their topics\n- \n\n## My topics\n- \n\n## Notes\n");

    plant_one_on_one(app, &page, body).await
}

/// A 1:1 with the person you report to, prepared from your side: what you
/// finished, what you're on, where you need them, and what they asked of you.
/// Written straight from your to-dos and notes, so there's nothing to check.
/// What a note says you got done: lines under "Yesterday" or "Done", and ones
/// that start "Finished…" or "Merged…". Checkboxes are counted on their own.
fn finished_in(body: &str) -> Vec<String> {
    static HEAD: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)^(?:#+\s*|\*\*)?(yesterday|done|finished|shipped|completed|delivered|since last time)\b[^.!?]{0,20}$").expect("done heading"));
    static VERB: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)^(?:i |we )?(?:just )?(finished|shipped|merged|completed|delivered|released|launched|deployed|fixed|closed|wrapped up|landed)\b").expect("done verb"));
    let mut under = false;
    let mut out: Vec<String> = vec![];
    for line in body.lines() {
        let t = line.trim();
        if t.is_empty() || t.starts_with('>') || t.starts_with('|') {
            continue;
        }
        let item = t.strip_prefix("- ").or_else(|| t.strip_prefix("* "));
        let plain = text::plain_text(item.unwrap_or(t));
        if item.is_none() && (t.starts_with('#') || t.starts_with("**") || t.ends_with(':') || HEAD.is_match(&plain)) {
            under = HEAD.is_match(plain.trim_end_matches(':'));
            continue;
        }
        if t.starts_with("- [") || plain.split_whitespace().count() < 3 {
            continue;
        }
        if ((under && item.is_some()) || VERB.is_match(&plain)) && !out.contains(&plain) {
            out.push(plain);
        }
    }
    out
}

async fn with_my_manager(app: &App, page: &crate::model::FarmerPage) -> Result<Seed> {
    let name = page.summary.farmer.name.clone();
    let ids: HashSet<String> = page.seeds.iter().map(|s| s.id.clone()).collect();
    let seeds = app.live_seeds();
    let mut ones: Vec<&Seed> = seeds.iter().filter(|s| ids.contains(&s.id) && context(app, s).kind == "one-on-one").collect();
    ones.sort_by(|a, b| b.created.cmp(&a.created));
    let since = ones
        .first()
        .and_then(|s| DateTime::parse_from_rfc3339(&s.created).ok())
        .map(|t| t.with_timezone(&Local).format("%Y-%m-%d").to_string())
        .unwrap_or_else(|| (Local::now() - Duration::days(14)).format("%Y-%m-%d").to_string());
    let ctx = NoteContext { kind: "one-on-one".into(), person: Some((page.summary.farmer.id.clone(), name.clone())) };
    let follow = follow_ups(app, &Seed::default(), &ctx, &ones)?;
    // Your work is everything that isn't a 1:1 or private.
    let mine: HashSet<&str> = seeds.iter().filter(|s| App::shareable(s)).map(|s| s.id.as_str()).collect();
    let from = |p: &crate::model::Sprout| format!("{} · [[{}]]", text::plain_text(&p.text), p.seed_title);
    let todos: Vec<crate::model::Sprout> = app.sprouts(true, Some(&since))?.into_iter().filter(|p| mine.contains(p.seed_id.as_str()) && !p.text.trim_start().starts_with('@')).collect();
    let mut done: Vec<String> = todos.iter().filter(|p| p.done && p.done_on.as_deref().is_some_and(|d| d >= since.as_str())).take(8).map(from).collect();
    let mut recent: Vec<&Seed> = seeds.iter().filter(|s| mine.contains(s.id.as_str()) && s.created.as_str() >= since.as_str()).collect();
    recent.sort_by(|a, b| b.created.cmp(&a.created));
    done.extend(recent.iter().flat_map(|s| finished_in(&s.body).into_iter().map(move |l| format!("{l} · [[{}]]", s.title))));
    done.truncate(8);
    let mut open: Vec<&crate::model::Sprout> = todos.iter().filter(|p| !p.done).collect();
    open.sort_by(|a, b| a.due.as_deref().unwrap_or("9999").cmp(b.due.as_deref().unwrap_or("9999")));
    let doing: Vec<String> = open.iter().take(6).map(|p| format!("{}{}", from(p), p.due.as_deref().map(|d| format!(" _(due {})_", day_label(d))).unwrap_or_default())).collect();
    let stuck: Vec<String> = app
        .thorns()?
        .into_iter()
        .filter(|t| mine.contains(t.seed_id.as_str()) && t.line.is_some() && t.quiet_days <= 21)
        .take(5)
        .map(|t| format!("{} · [[{}]]", t.text, t.seed_title))
        .collect();
    let mut body = String::new();
    body.push_str(&format!("## What I finished\n{}\n", bullets(&done, "Nothing in your notes since you last met. Add what you're proud of.")));
    body.push_str(&format!("## What I'm working on\n{}\n", bullets(&doing, "No open to-dos in your notes.")));
    body.push_str(&format!("## Where I could use help\n{}\n", bullets(&stuck, "Nothing in your notes looks stuck.")));
    let prepared = markdown(&[], &follow, "");
    if !prepared.is_empty() {
        body.push_str(&prepared);
        body.push_str("\n\n");
    }
    body.push_str("## My topics\n- \n\n## Their topics\n- \n\n## Feedback and growth\n- \n\n## Notes\n");
    plant_one_on_one(app, page, body).await
}

/// Files a prepared 1:1 in the 1:1s bed, apart from your projects.
async fn plant_one_on_one(app: &App, page: &crate::model::FarmerPage, body: String) -> Result<Seed> {
    let name = page.summary.farmer.name.clone();
    let bed = {
        let garden = app.garden.lock().unwrap_or_else(|p| p.into_inner());
        let (p, b, meta) = App::one_on_one_bed(&garden);
        if garden.bed_meta(&p, &b).is_none() {
            garden.write_bed_meta(&p, &b, &meta)?;
        }
        Some(crate::model::BedRef { plot: p, slug: b, title: meta.title })
    };
    let seed = app.create(false, None, bed).await?;
    let person = crate::farmers::as_person(&page.summary.farmer);
    let title = format!("{name} 1:1 · {}", Local::now().format("%b %-d"));
    let s = app.update(&seed.id, |s| {
        s.title = title.clone();
        s.title_from = Some(crate::model::TITLE_YOURS.into());
        s.body = body.clone();
        s.soil.people = vec![person.clone()];
        s.markers = vec!["one-on-one".into()];
        s.updated = crate::app::now();
        Ok(())
    })?;
    app.emit("garden-changed");
    Ok(s)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_what_you_finished() {
        let b = "**Yesterday**\n\n- Finished the retry logic, PR is up\n- Paired with Sam on the flaky test\n\n**Today**\n\n- [ ] Pick up PAY-212\n- Fix the export\n\n**In the way**\n- Waiting on Lena for keys\n\nMerged the webhook change\nWe should have shipped by now";
        assert_eq!(finished_in(b), vec!["Finished the retry logic, PR is up", "Paired with Sam on the flaky test", "Merged the webhook change"]);
    }

    #[test]
    fn finds_what_notes_say_about_someone() {
        let a = Seed { title: "Platform sync".into(), body: "- Dana is rolling out resource monitors to prod\n- Unrelated line about budgets\n- [ ] [@Dana Whitfield](person:dana) to send the cost-per-TB slide".into(), ..Default::default() };
        let got = lines_about(&[&a], "Dana Whitfield");
        assert_eq!(got.len(), 2);
        assert!(got[0].0.starts_with("Dana is rolling out"));
        assert_eq!(got[0].1, "Platform sync");
        assert!(!got.iter().any(|(t, _)| t.contains("budgets")));
    }

    #[test]
    fn knows_a_one_on_one_wherever_it_is_filed() {
        let s = |title: &str, body: &str| Seed { title: title.into(), body: body.into(), ..Default::default() };
        assert!(looks_like_one_on_one(&s("Dana 1:1 · Dec 17", "")));
        assert!(looks_like_one_on_one(&s("Sarah / Me 1-on-1", "")));
        assert!(looks_like_one_on_one(&s("Catch-up", "## Their topics\n- x\n## My topics\n- y")));
        assert!(!looks_like_one_on_one(&s("Q1 planning 11:15", "")));
        assert!(!looks_like_one_on_one(&s("Snowflake cost plan", "")));
    }

    #[test]
    fn writes_points_and_follow_ups() {
        let md = markdown(
            &[Item { text: "Share the cutover date".into(), why: "finished since you last met".into(), from: None }],
            &[Item { text: "Send the leveling doc".into(), why: "overdue since 2026-12-10".into(), from: Some("Sarah 1:1 · Dec 3".into()) }],
            " with Sarah",
        );
        assert!(md.starts_with("## Talking points with Sarah\n- Share the cutover date _(finished since you last met)_"));
        assert!(md.contains("## Follow up\n- Send the leveling doc _(overdue since 2026-12-10)_ · from [[Sarah 1:1 · Dec 3]]"));
    }
}
