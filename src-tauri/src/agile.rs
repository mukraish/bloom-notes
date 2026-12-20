//! Talking points for a team's regular meetings: standup, sprint planning,
//! review, retrospective, refinement, and updates to leadership or other teams. What was done, what's due and what's
//! in the way come straight from your to-dos and thorns; the Gardener adds
//! points from your notes, each with the note it came from. 1:1s are never
//! used: what's said there isn't for the team. Keep in step with src/lib/agile.ts.

use crate::app::App;
use crate::cite::{self, Tense};
use crate::error::Result;
use crate::model::{Seed, Sprout};
use crate::quality::{covered, same_todo, words};
use crate::workflows::{gather, Scope, ToolResult};
use chrono::{Datelike, Duration, Local};
use std::collections::HashMap;

struct Ceremony {
    key: &'static str,
    name: &'static str,
    days: i64,
    /// (key, heading, what belongs there, whether it may go beyond the notes)
    sections: &'static [(&'static str, &'static str, &'static str, bool)],
}

const CEREMONIES: &[Ceremony] = &[
    Ceremony {
        key: "standup",
        name: "Daily standup",
        days: 1,
        sections: &[("done", "Since last time", "work finished or moved forward", false), ("next", "Today", "what comes next", false), ("stuck", "In the way", "blockers, and things you wait on", false)],
    },
    Ceremony {
        key: "planning",
        name: "Sprint planning",
        days: 21,
        sections: &[
            ("goal", "A goal to propose", "one or two outcomes the next sprint could aim for, from the work in the notes", true),
            ("next", "Carrying over", "unfinished work to bring in", false),
            ("pull", "Worth pulling in", "work the notes say is wanted but nobody has started", false),
            ("stuck", "Risks and capacity", "dependencies, time off, deadlines", false),
        ],
    },
    Ceremony {
        key: "review",
        name: "Sprint review",
        days: 14,
        sections: &[
            ("done", "What we finished", "work delivered", false),
            ("value", "Why it matters", "the value or effect of that work, with its numbers", false),
            ("ask", "Feedback to ask for", "questions for the people watching", true),
        ],
    },
    Ceremony {
        key: "retro",
        name: "Retrospective",
        days: 14,
        sections: &[
            ("well", "Went well", "things that worked, and who to thank", false),
            ("stuck", "Didn't go well", "friction, rework, surprises, delays", false),
            ("try", "Try next", "small changes to how the team works, each answering something above", true),
        ],
    },
    Ceremony {
        key: "refinement",
        name: "Refinement",
        days: 45,
        sections: &[
            ("next", "Needs refining", "open work that is vague: no owner, date or clear finish", false),
            ("big", "Too big, split it", "work that is really several pieces, and what the pieces are", true),
            ("ask", "Questions to settle", "what has to be answered before someone can start", true),
        ],
    },
    Ceremony {
        key: "leadership",
        name: "Leadership update",
        days: 14,
        sections: &[
            ("done", "What moved", "outcomes delivered, with their numbers", false),
            ("stuck", "At risk", "what could slip or is stuck, and what it affects", false),
            ("ask", "Decisions and help needed", "what leadership has to decide or unblock, and by when", true),
            ("next", "Coming up", "the next dates that matter", false),
        ],
    },
    Ceremony {
        key: "crossteam",
        name: "Cross-team sync",
        days: 21,
        sections: &[
            ("next", "Dates to confirm", "milestones and hand-offs coming up", false),
            ("wait", "What we need from others", "work, answers or approvals another team or person owes us", false),
            ("owe", "What others need from us", "work, answers or approvals we owe another team or person", false),
            ("stuck", "Risks to raise", "dependencies that could slip", false),
        ],
    },
    Ceremony {
        key: "design",
        name: "Design review",
        days: 45,
        sections: &[
            ("goal", "The problem", "what is being solved, and for whom", false),
            ("options", "Options on the table", "the approaches in the notes, each with what it costs or gives up", false),
            ("stuck", "Risks and unknowns", "what could go wrong, and what nobody has checked yet", false),
            ("ask", "What to decide", "the decisions this review has to make", true),
        ],
    },
];

struct Point {
    text: String,
    from: String,
}

fn due(s: &Sprout) -> String {
    let today = Local::now().format("%Y-%m-%d").to_string();
    match s.due.as_deref() {
        Some(d) if d < today.as_str() => format!(", was due {}", day(d)),
        Some(d) if d == today => ", due today".into(),
        Some(d) => format!(", due {}", day(d)),
        None => String::new(),
    }
}

/// "Dec 11"
fn day(d: &str) -> String {
    chrono::NaiveDate::parse_from_str(d, "%Y-%m-%d").map(|d| d.format("%b %-d").to_string()).unwrap_or_else(|_| d.into())
}

/// Someone else's to-do: it starts by naming them.
fn theirs(s: &Sprout) -> bool {
    s.text.trim_start().trim_start_matches('[').starts_with('@')
}

/// "Blocked by: nothing yet" isn't in the way of anything.
fn no_blocker(s: &str) -> bool {
    static NONE: std::sync::LazyLock<regex::Regex> = std::sync::LazyLock::new(|| regex::Regex::new(r"(?i)\b(?:blocked by|blockers?|blocked)\W+(?:nothing|none|no one|nobody|n/a|no\b)").expect("none"));
    NONE.is_match(s)
}

/// A note about something that's over: good for what went well, not for what's next.
fn finished(title: &str) -> bool {
    title.contains('🎉') || words(title).contains("done")
}

/// The first few that say different things.
fn distinct<'a>(list: impl Iterator<Item = &'a Sprout>, most: usize) -> Vec<&'a Sprout> {
    let mut out: Vec<&Sprout> = vec![];
    for s in list {
        if out.len() < most && !out.iter().any(|o| plain(&o.text) == plain(&s.text) || same_todo(&o.text, &s.text)) {
            out.push(s);
        }
    }
    out
}

/// Plain words: no checkbox, date chip or links.
fn plain(s: &str) -> String {
    static DATE: std::sync::LazyLock<regex::Regex> = std::sync::LazyLock::new(|| regex::Regex::new(r"(?:\s+(?:by|on))?\s*\[[^\]]*\]\(date:[^)]*\)").expect("date chip"));
    // Lists hold to-dos with their chips already flattened: "Sign it Jun 1, 2026".
    static TAIL: std::sync::LazyLock<regex::Regex> = std::sync::LazyLock::new(|| regex::Regex::new(r"(?:\s+(?:by|on))?\s+(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) \d{1,2}(?:, \d{4})?$").expect("date tail"));
    let t = crate::text::plain_inline(&DATE.replace_all(s, ""));
    TAIL.replace(t.trim(), "").trim().to_string()
}

pub async fn talking_points(app: &App, key: &str, scope: Scope) -> Result<ToolResult> {
    let Some(c) = CEREMONIES.iter().find(|c| c.key == key) else { crate::bail!("Unknown meeting.") };
    let now = Local::now();
    // Monday's standup covers the weekend too.
    let days = if key == "standup" && now.weekday() == chrono::Weekday::Mon { 3 } else { c.days };
    let since = (now - Duration::days(days)).format("%Y-%m-%d").to_string();
    let soon = (now + Duration::days(if key == "standup" { 0 } else { 14 })).format("%Y-%m-%d").to_string();
    let public = |s: &Seed| App::shareable(s);
    let wide: HashMap<String, Seed> = gather(app, &scope, 3650)?.into_iter().filter(public).map(|s| (s.id.clone(), s)).collect();
    let recent: Vec<Seed> = gather(app, &scope, days.max(2))?.into_iter().filter(public).collect();

    // From your to-dos and thorns, exactly as they are.
    let point = |s: &Sprout, extra: String| Point { text: format!("{}{extra}", plain(&s.text)), from: s.seed_title.clone() };
    let done: Vec<Sprout> = app.sprouts(true, Some(&since))?.into_iter().filter(|s| s.done && s.done_on.as_deref().is_some_and(|d| d >= since.as_str()) && wide.contains_key(&s.seed_id)).collect();
    let mut open: Vec<Sprout> = app.sprouts(false, None)?.into_iter().filter(|s| !s.done && wide.contains_key(&s.seed_id)).collect();
    open.sort_by(|a, b| a.due.as_deref().unwrap_or("9999").cmp(b.due.as_deref().unwrap_or("9999")));
    // What slipped months ago belongs in a tidy-up, not in every meeting.
    let old = (now - Duration::days(60)).format("%Y-%m-%d").to_string();
    let timely = |s: &&Sprout| s.due.as_deref().is_some_and(|d| d <= soon.as_str() && d >= old.as_str());
    let thorns: Vec<_> = app
        .thorns()
        .unwrap_or_default()
        .into_iter()
        .filter(|t| wide.contains_key(&t.seed_id) && t.quiet_days <= days.max(14) && !no_blocker(&t.text))
        .filter(|t| key == "retro" || matches!(t.category.as_deref(), Some("blocker") | Some("scope-creep")))
        .collect();
    let mut points: HashMap<&str, Vec<Point>> = HashMap::new();
    for (k, ..) in c.sections {
        let got: Vec<Point> = match *k {
            "done" => distinct(done.iter().filter(|s| key != "standup" || !theirs(s)), 6).into_iter().map(|s| point(s, String::new())).collect(),
            "next" if key == "refinement" => distinct(open.iter().filter(|s| s.due.is_none() && words(&s.text).len() <= 5), 6).into_iter().map(|s| point(s, " (no date)".into())).collect(),
            "next" => distinct(open.iter().filter(|s| key != "standup" || !theirs(s)).filter(timely), 6).into_iter().map(|s| point(s, due(s))).collect(),
            "stuck" => {
                let today = now.format("%Y-%m-%d").to_string();
                let late = open.iter().filter(|s| key != "retro" && theirs(s) && s.due.as_deref().is_some_and(|d| d < today.as_str())).filter(timely);
                let waits = distinct(late, 3).into_iter().map(|s| point(s, due(s)));
                waits.chain(thorns.iter().take(4).map(|t| Point { text: plain(&t.text), from: t.seed_title.clone() })).collect()
            }
            _ => vec![],
        };
        points.insert(k, got);
    }

    // The Gardener reads the recent notes for what the to-dos don't say.
    let mut helped = false;
    if !recent.is_empty() && crate::gardener::check(app).await.ok {
        let read: &[Seed] = &recent[..recent.len().min(14)];
        let numbered = cite::number(read, 12000);
        let notes = &numbered.text;
        let have: String = c.sections.iter().flat_map(|(k, t, ..)| points[k].iter().map(move |p| format!("- {t}: {}\n", p.text))).collect();
        let props: serde_json::Map<String, serde_json::Value> = c
            .sections
            .iter()
            .map(|(k, _, what, _)| (k.to_string(), cite::points_schema(what, 3)))
            .collect();
        let schema = serde_json::json!({ "type": "object", "properties": props, "required": c.sections.iter().map(|s| s.0).collect::<Vec<_>>() });
        let prompt = format!(
            "Today is {}. I'm getting ready for my team's {}. My notes from the last {days} days, with every line numbered (`- [ ]` is an open to-do):\n{notes}\n\nAlready on my list:\n{}\n\
             Add what I should raise, at most 3 points a section:\n{}\n\
             Each point: `text`, under 16 words, specific (name the system, ticket, person or number), said the way I'd say it out loud; \
             `lines`, the numbers of the lines it comes from. Keep who does what for whom exactly as written, and never say something planned is done. A note whose title says it's done is finished work: use it only for what went well or got done, never as a goal or next step. Don't repeat my list or say the same thing twice. Leave a section empty rather than fill it with something vague.",
            now.format("%Y-%m-%d (%A)"),
            c.name.to_lowercase(),
            if have.is_empty() { "(nothing)\n" } else { &have },
            c.sections.iter().map(|(k, t, what, _)| format!("- `{k}` ({t}): {what}")).collect::<Vec<_>>().join("\n"),
        );
        let a = app.almanac();
        match crate::gardener::ollama(app).chat_json(a.model(crate::almanac::Task::Writing), "You help someone prepare for a team meeting from their own notes. Plain and specific. Never invent facts.", &prompt, schema).await {
            Ok(v) => {
                helped = true;
                for (k, _, _, beyond) in c.sections {
                    for x in v[*k].as_array().into_iter().flatten().take(3) {
                        let Some(t) = x["text"].as_str().map(str::trim) else { continue };
                        let lines = cite::lines_of(x);
                        // What the notes say must be there line for line; a goal or a question to ask only has to fit its note.
                        let tense = if matches!(*k, "done" | "value" | "well") { Tense::Done } else { Tense::Any };
                        let from = if *beyond { numbered.note(&lines).filter(|s| cite::plausible(t, s)) } else { numbered.supports(t, &lines, tense) };
                        let Some(src) = from else { continue };
                        let body = format!("{} {}", src.title, src.body);
                        // What I owe isn't something to ask others for.
                        let low = format!("{} ", t.to_lowercase().trim_end_matches('.'));
                        let mine = low.starts_with("i owe") || low.contains(" from us ") || low.contains(" from me ");
                        let fits = !(*k == "wait" && mine) && (!*beyond || covered(&words(t), &words(&body)) >= 0.25);
                        if (matches!(*k, "goal" | "next" | "pull" | "try") && finished(&src.title)) || no_blocker(t) {
                            continue;
                        }
                        let said = points.values().flatten().any(|p| same_todo(&p.text, t));
                        if words(t).len() >= 3 && fits && !said && crate::summary::grounded(t, &crate::summary::figures(&body)) {
                            points.get_mut(k).expect("section").push(Point { text: t.trim_start_matches(['-', ' ']).to_string(), from: src.title.clone() });
                        }
                    }
                }
                let _ = app.index.lock().unwrap_or_else(|p| p.into_inner()).log_work("tool", 1.0);
            }
            Err(e) => eprintln!("bloom: talking points: {e}"),
        }
    }

    let mut md = String::new();
    for (k, title, ..) in c.sections {
        if points[k].is_empty() {
            continue;
        }
        md.push_str(&format!("**{title}**\n\n"));
        for p in &points[k] {
            md.push_str(&format!("- {}{}\n", p.text, if p.from.trim().is_empty() { String::new() } else { format!(" · [[{}]]", p.from.trim()) }));
        }
        md.push('\n');
    }
    let title = format!("{} · {}", c.name, now.format("%b %-d"));
    if md.is_empty() {
        let why = if recent.is_empty() { "There are no notes or to-dos here from that long ago to draw on." } else { "Nothing in your notes stood out for this one." };
        return Ok(ToolResult { title, markdown: why.into(), insertable: false, questions: vec![] });
    }
    if !helped && !recent.is_empty() {
        md.push_str("_From your to-dos only: the Gardener was offline._\n");
    }
    Ok(ToolResult { title, markdown: md.trim().to_string(), insertable: true, questions: vec![] })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn todo(text: &str) -> Sprout {
        Sprout { seed_id: "a".into(), seed_title: "Staff".into(), bed: None, line: 1, text: text.into(), done: false, due: None, done_on: None }
    }

    #[test]
    fn todos_read_as_points() {
        assert_eq!(plain("Sign the 2-year Confluent deal Jun 1, 2026"), "Sign the 2-year Confluent deal");
        assert_eq!(plain("Ship it by [Dec 20](date:2026-12-20)"), "Ship it");
        assert_eq!(plain("Plan for May"), "Plan for May");
        assert!(theirs(&todo("@Raj Malhotra roll out the rest")) && theirs(&todo("[@Raj](person:raj) roll out")) && !theirs(&todo("Ping @Raj")));
        assert!(no_blocker("Blocked by: nothing yet; query tags need a merge") && !no_blocker("Blocked by the Network review"));
        let l = [todo("@Dana update the platform dashboard"), todo("@Dana update the platform dashboard"), todo("Sign the contract")];
        assert_eq!(distinct(l.iter(), 6).len(), 2);
    }
}
