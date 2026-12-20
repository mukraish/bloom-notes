//! 🌿 What a bed or field is worth knowing: not a list of its notes (those are
//! right below it) but why it matters, the value it brings, how that value is
//! seen, the value people miss, who's part of it, and what needs a decision.
//! The same facts are also told for an executive, a manager, an engineer and
//! sales. The model fills a form; the checks here keep it to your notes: a
//! figure that isn't in them is dropped, and people come from your farmers.

use crate::almanac::Task;
use crate::app::{now, App};
use crate::error::Result;
use crate::model::{BedSummary, Seed, SummaryView};
use crate::text;
use regex::Regex;
use serde_json::{json, Value};
use std::collections::HashSet;
use std::sync::LazyLock;

/// Written without the Gardener: rewritten as soon as it's back.
const BY_HAND: &str = "by-hand";
/// How much the model reads: newest notes first, this many, this much of each.
const NOTES: usize = 20;
const CHARS: usize = 1100;

const READERS: &[(&str, &str, &str)] = &[
    ("executive", "Executive", "outcomes, money, risk to the business, and any decision they need to make"),
    ("manager", "Manager", "who owns what, capacity, blockers, and deadlines at risk"),
    ("engineer", "Engineer", "technical choices and why, what's fragile, and what changes for their work"),
    ("sales", "Sales & customers", "what customers or internal users get out of it, and what can honestly be promised"),
];

/// 1:1s are private: no versions for other readers.
fn private(key: &str) -> bool {
    key.split('/').next() == Some(crate::garden::ONE_ON_ONE_PLOT)
}

/// Writes (or rewrites) the summary of a bed ("plot/bed"), field or the
/// seedbed. Unchanged ones keep their summary unless `force`.
pub async fn summarize(app: &App, key: &str, force: bool) -> Result<BedSummary> {
    let seeds = app.summed_up(key)?;
    let hash = App::summary_hash(&seeds);
    let saved = app.index.lock().unwrap_or_else(|p| p.into_inner()).summary(key)?;
    let put = |text: &str, views: &[SummaryView], hash: &str| -> Result<()> {
        let ix = app.index.lock().unwrap_or_else(|p| p.into_inner());
        ix.put_views(key, &serde_json::to_string(views)?)?;
        ix.put_summary(key, text, &now(), hash)
    };
    if seeds.is_empty() {
        put("Nothing here yet.", &[], &hash)?;
    } else if force || saved.as_ref().map_or(true, |(_, _, h)| *h != hash) {
        let written = if crate::gardener::check(app).await.ok { Some(by_llm(app, key, &seeds).await) } else { None };
        match written {
            Some(Ok((text, views))) => put(&text, &views, &hash)?,
            other => {
                if let Some(Err(e)) = other {
                    eprintln!("bloom: summary failed: {e}");
                }
                // Never trade a summary the Gardener wrote for a plainer one.
                if saved.as_ref().map_or(true, |(_, _, h)| h == BY_HAND) {
                    let text = by_hand(app, &seeds);
                    if saved.as_ref().map_or(true, |(t, _, _)| *t != text) {
                        put(&text, &[], BY_HAND)?;
                    }
                }
            }
        }
    }
    let (plants, _, mulch) = app.plants()?;
    let all: Vec<_> = plants.into_iter().chain(mulch).collect();
    app.bed_summary(key, &all)
}

struct Someone {
    id: String,
    name: String,
    role: Option<String>,
    notes: usize,
}

/// Who's part of it, most involved first.
fn people(app: &App, seeds: &[Seed]) -> Vec<Someone> {
    let r = app.roster();
    let mut out: Vec<Someone> = vec![];
    for (id, _) in crate::farmers::who_is_where(&r, seeds).into_values().flatten() {
        if let Some(p) = out.iter_mut().find(|p| p.id == id) {
            p.notes += 1;
        } else if let Some(f) = r.farmers.iter().find(|f| f.id == id) {
            out.push(Someone { id, name: f.name.clone(), role: f.role.clone(), notes: 1 });
        }
    }
    out.sort_by(|a, b| b.notes.cmp(&a.notes).then(a.name.cmp(&b.name)));
    out.truncate(8);
    out
}

async fn by_llm(app: &App, key: &str, seeds: &[Seed]) -> Result<(String, Vec<SummaryView>)> {
    let a = app.almanac();
    let who = people(app, seeds);
    let mut newest: Vec<&Seed> = seeds.iter().collect();
    newest.sort_by(|x, y| y.updated.cmp(&x.updated));
    let material: String = newest
        .iter()
        .take(NOTES)
        .map(|s| format!("### {} ({})\n{}\n", if s.title.is_empty() { "Untitled" } else { &s.title }, &s.updated[..10.min(s.updated.len())], text::plain_text(&s.body).chars().take(CHARS).collect::<String>()))
        .collect::<Vec<_>>()
        .join("\n");
    let names = who.iter().map(|p| format!("- {}{}", p.name, p.role.as_deref().map(|r| format!(" ({r})")).unwrap_or_default())).collect::<Vec<_>>().join("\n");
    let (value_rules, view_rules) = if private(key) {
        ("These are private 1:1 notes: highlights are what matters to these people and what was promised. Leave value, perceived_value and hidden_value empty.\n".to_string(), String::new())
    } else {
        (
            "- value: the value it brings, as the notes state it: money, time, risk removed, customers helped. With the figure when there is one. Up to 3.\n\
             - perceived_value: how people see it, right or wrong: an opinion the notes attribute to someone, doubts included, without adding to it. Name who. Up to 2.\n\
             - hidden_value: worth the notes' facts add up to but nobody points out: something it also unblocks, protects or makes possible. \
               Say which fact it follows from. Up to 2.\n"
                .to_string(),
            format!(
                "\nThen, for each reader, 1 to 3 plain sentences with only what that reader would care about (different for each; empty if there's nothing for them):\n{}",
                READERS.iter().map(|(k, _, cares)| format!("- {k}: {cares}\n")).collect::<String>()
            ),
        )
    };
    let prompt = format!(
        "Today is {}. Notes in \"{}\", newest first:\n\n{material}\n\nPeople in these notes:\n{names}\n\n\
         The reader can already see the list of notes. Do NOT list, count or describe the notes, and don't repeat ticket titles or open to-dos. \
         Say what matters and why. Older notes may be out of date: trust newer ones.\n\n\
         - headline: the one thing to know: the result or stakes, and where it stands now. One sentence.\n\
         - highlights: up to 3 things of real importance: results, big decisions and their reason, turning points. Each says why it matters.\n\
         {value_rules}\
         - people: the part each person plays here (leads, decides, pays, blocks, depends on it), in a few words. Names exactly as listed. Skip anyone whose part isn't clear.\n\
         - attention: up to 3 risks or decisions that could change the outcome. Not routine follow-up; empty when the work is finished and nothing is at risk.\n\
         {view_rules}\n\
         Use only facts and figures written in the notes. Keep units right (credits aren't dollars). At most 25 words an item. Leave a part empty rather than fill it with something obvious.",
        chrono::Local::now().format("%Y-%m-%d"),
        app.bed_title(key)
    );
    let list = json!({ "type": "array", "items": { "type": "string" } });
    let mut props = json!({
        "headline": { "type": "string" }, "highlights": list, "value": list, "perceived_value": list, "hidden_value": list,
        "people": { "type": "array", "items": { "type": "object", "properties": { "name": { "type": "string" }, "part": { "type": "string" } }, "required": ["name", "part"] } },
        "attention": list,
    });
    if !private(key) {
        for (k, _, _) in READERS {
            props[*k] = json!({ "type": "string" });
        }
    }
    let required: Vec<String> = props.as_object().map(|o| o.keys().cloned().collect()).unwrap_or_default();
    let schema = json!({ "type": "object", "properties": props, "required": required });
    let v = crate::gardener::ollama(app).chat_json(a.model(Task::Writing), &crate::gardener::gardener_system(a.persona), &prompt, schema).await?;
    let facts = figures(&format!("{} {material} {names}", chrono::Local::now().format("%Y-%m-%d")));
    let text = render(&v, &who, &facts, private(key));
    if text.is_empty() {
        crate::bail!("the Gardener's summary was empty");
    }
    let views = if private(key) {
        vec![]
    } else {
        READERS
            .iter()
            .filter_map(|(k, label, _)| {
                let mut t = grounded_sentences(v[*k].as_str().unwrap_or_default(), &facts);
                // The headline is what an executive would want anyway.
                if t.is_empty() && *k == "executive" {
                    t = text.lines().next().and_then(|l| l.strip_prefix("**In short:** ")).unwrap_or_default().to_string();
                }
                (!t.is_empty()).then(|| SummaryView { reader: k.to_string(), label: label.to_string(), text: t })
            })
            .collect()
    };
    Ok((text, views))
}

/// Every figure in a text, with its unit and bare: "$9k" → "$9k", "9";
/// "114k credits" → "114k", "114". So "$114k" isn't found where only credits are.
pub(crate) fn figures(s: &str) -> HashSet<String> {
    claims(s).into_iter().flat_map(|(full, bare)| [full, bare]).collect()
}

/// Each figure as (with its unit, bare). Commas and trailing zeros don't count.
fn claims(s: &str) -> Vec<(String, String)> {
    static N: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"([$€£]\s?)?(\d[\d,]*(?:\.\d+)?)\s?(%|[kKmM]\b)?").expect("figures"));
    N.captures_iter(s)
        .map(|c| {
            let n = c[2].replace(',', "");
            let bare = if n.contains('.') { n.trim_end_matches('0').trim_end_matches('.').to_string() } else { n.trim_start_matches('0').to_string() };
            let unit = |i: usize| c.get(i).map(|m| m.as_str().trim().to_lowercase()).unwrap_or_default();
            (format!("{}{bare}{}", unit(1), unit(3)), bare)
        })
        .collect()
}

/// Whether every figure in a claim is one the notes have.
pub(crate) fn grounded(claim: &str, facts: &HashSet<String>) -> bool {
    claims(claim).iter().all(|(full, _)| facts.contains(full))
}

fn grounded_sentences(s: &str, facts: &HashSet<String>) -> String {
    // Split only where a sentence ends and another starts, so "$2.55" holds.
    static END: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"([.!?])\s+").expect("sentence end"));
    END.replace_all(s.trim(), "$1\n").lines().map(str::trim).filter(|x| !x.is_empty() && grounded(x, facts)).collect::<Vec<_>>().join(" ")
}

/// "Attended staff meetings" says nothing about someone's part.
static FILLER: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)^(participat|attend|mention|involved|present|part of|listed|team member)").expect("filler"));

/// The form as Markdown, without empty parts, unfounded figures or repeats.
fn render(v: &Value, who: &[Someone], facts: &HashSet<String>, private: bool) -> String {
    let mut seen: Vec<String> = vec![];
    let mut items = |key: &str, max: usize| -> Vec<String> {
        let mut out = vec![];
        for t in v[key].as_array().into_iter().flatten().filter_map(|x| x.as_str()) {
            let t = t.trim().trim_start_matches(['-', '*', ' ']).trim().to_string();
            if t.len() < 8 || !grounded(&t, facts) || seen.iter().any(|s| crate::quality::same_todo(s, &t)) || out.len() >= max {
                continue;
            }
            seen.push(t.clone());
            out.push(t);
        }
        out
    };
    let mut value: Vec<String> = items("value", 3);
    let mut perceived = items("perceived_value", 2);
    let mut hidden = items("hidden_value", 2);
    let highlights = items("highlights", 3);
    let attention = items("attention", 3);
    if private {
        (value, perceived, hidden) = (vec![], vec![], vec![]);
    }
    let mut out = vec![];
    // A headline with a figure that isn't in the notes gives way to the next best line.
    let headline = [v["headline"].as_str(), v["executive"].as_str()]
        .into_iter()
        .flatten()
        .map(|t| grounded_sentences(t, facts))
        .find(|t| !t.is_empty())
        .or_else(|| highlights.first().cloned())
        .unwrap_or_default();
    if !headline.is_empty() {
        out.push(format!("**In short:** {headline}"));
    }
    let mut part = |title: &str, list: Vec<String>| {
        if !list.is_empty() {
            out.push(format!("**{title}**\n{}", list.iter().map(|x| format!("- {x}")).collect::<Vec<_>>().join("\n")));
        }
    };
    part("✨ Highlights", highlights);
    part("💎 Value it brings", value);
    part("👀 How it's seen", perceived);
    part("🔍 Hidden value (the Gardener's read)", hidden);
    part("⚠️ Watch or decide", attention);
    let parts: Vec<(String, String)> = v["people"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|p| Some((crate::farmers::norm(p["name"].as_str()?), p["part"].as_str()?.trim().trim_end_matches('.').to_string())))
        .filter(|(_, p)| !p.is_empty() && !FILLER.is_match(p) && grounded(p, facts))
        .collect();
    part("🧑‍🌾 Who's part of it", people_lines(who, &parts));
    out.join("\n\n")
}

fn people_lines(who: &[Someone], parts: &[(String, String)]) -> Vec<String> {
    who.iter()
        .filter_map(|p| {
            let does = parts.iter().find(|(n, _)| *n == crate::farmers::norm(&p.name)).map(|(_, d)| d.clone());
            let detail = match (&p.role, does) {
                (Some(r), Some(d)) => format!("{d} · _{r}_"),
                (None, Some(d)) => d,
                (Some(r), None) => format!("_{r}_"),
                (None, None) => return None,
            };
            Some(format!("[@{}](person:{}): {detail}", p.name, p.id))
        })
        .collect()
}

/// Without the Gardener: the value, results and decisions you labelled, and who's involved.
fn by_hand(app: &App, seeds: &[Seed]) -> String {
    static LABELLED: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)\*\*(value|why(?: it matters)?|impact|result|outcome|savings|goal|risk|decision)s?:\*\*\s*(.{8,240})").expect("labelled"));
    let mut newest: Vec<&Seed> = seeds.iter().collect();
    newest.sort_by(|x, y| y.updated.cmp(&x.updated));
    let mut out = vec![];
    let found: Vec<String> = newest.iter().flat_map(|s| LABELLED.captures_iter(&s.body).map(|c| format!("- **{}:** {}", &c[1], text::plain_inline(&c[2]))).collect::<Vec<_>>()).take(6).collect();
    if !found.is_empty() {
        out.push(format!("**✨ Highlights**\n{}", found.join("\n")));
    }
    let who = people_lines(&people(app, seeds), &[]);
    if !who.is_empty() {
        out.push(format!("**🧑‍🌾 Who's part of it**\n{}", who.iter().map(|x| format!("- {x}")).collect::<Vec<_>>().join("\n")));
    }
    out.push("_The Gardener is offline. It will write the full summary when it's back._".into());
    out.join("\n\n")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_to_the_notes_and_leaves_out_empty_parts() {
        let facts = figures("Turns off Airflow (~$9k/month). 1,140 credits at $2.50");
        assert!(grounded("Saves $9k a month and 1140 credits at $2.5", &facts));
        assert!(!grounded("Saves $108k a year", &facts));
        // Right number, wrong unit: credits aren't dollars.
        assert!(!grounded("Costs $1,140", &facts));
        assert!(grounded("114k credits", &figures("~114k credits")) && !grounded("$114k", &figures("~114k credits")));
        assert_eq!(grounded_sentences("It costs $2.50 each. It saves $50k. Done soon.", &facts), "It costs $2.50 each. Done soon.");
        let who = vec![Someone { id: "dana".into(), name: "Dana Whitfield".into(), role: Some("Manager".into()), notes: 3 }, Someone { id: "x".into(), name: "Unknown Person".into(), role: None, notes: 1 }];
        let v = json!({
            "headline": "The old Airflow goes away, saving $9k a month.",
            "highlights": ["Every DAG now has an owner, so upgrades stop stalling", "Saves $500k"],
            "value": ["$9k a month once the old cluster is off"], "perceived_value": [], "hidden_value": [],
            "people": [{"name": "dana whitfield", "part": "leads the migration."}, {"name": "Made Up", "part": "pays"}],
            "attention": []
        });
        let md = render(&v, &who, &facts, false);
        assert!(md.starts_with("**In short:** The old Airflow"));
        assert!(md.contains("[@Dana Whitfield](person:dana): leads the migration · _Manager_"));
        for no in ["500k", "Made Up", "Unknown Person", "How it's seen", "Hidden value", "Watch"] {
            assert!(!md.contains(no), "{no} in {md}");
        }
        assert!(!render(&v, &who, &facts, true).contains("Value it brings"));
    }

    #[tokio::test]
    async fn offline_is_said_and_never_costs_a_good_summary() {
        let dir = tempfile::tempdir().unwrap();
        let almanac = crate::almanac::Almanac { garden_path: dir.path().join("g").to_string_lossy().into(), ollama_url: "http://127.0.0.1:1".into(), ..Default::default() };
        let app = App::new(almanac, crate::index::Index::in_memory().unwrap()).unwrap();
        assert!(!crate::gardener::watch(&app).await);
        assert_eq!(app.status().message, "Gardener offline: Ollama isn't running");
        let note = app.create(false, None, None).await.unwrap();
        app.save_from_ui(Seed { title: "Plan".into(), body: "**Value:** saves $9k a month".into(), ..note }).unwrap();
        let s = summarize(&app, "seedbed", false).await.unwrap();
        assert!(s.text.contains("saves $9k a month") && s.stale, "a plain summary, to be redone: {}", s.text);
        app.index.lock().unwrap().put_summary("seedbed", "**In short:** good one", &now(), "old").unwrap();
        assert_eq!(summarize(&app, "seedbed", true).await.unwrap().text, "**In short:** good one");
    }

    /// `BLOOM_TRY_GARDEN=<copy> BLOOM_TRY_KEYS=plot/bed,plot cargo test try_summaries -- --ignored --nocapture`
    #[tokio::test]
    #[ignore]
    async fn try_summaries() {
        let (Ok(garden), Ok(keys)) = (std::env::var("BLOOM_TRY_GARDEN"), std::env::var("BLOOM_TRY_KEYS")) else { return };
        let mut almanac = crate::almanac::Almanac { garden_path: garden, ..Default::default() };
        almanac.models.writing = std::env::var("BLOOM_TRY_MODEL").unwrap_or("qwen3.5:9b".into());
        let app = App::new(almanac, crate::index::Index::in_memory().unwrap()).unwrap();
        for k in keys.split(',') {
            let t = std::time::Instant::now();
            let (text, views) = by_llm(&app, k, &app.seeds_in(k).unwrap()).await.unwrap();
            println!("\n######## {k} ({}s)\n{text}\n", t.elapsed().as_secs());
            for v in views {
                println!("[{}] {}", v.label, v.text);
            }
        }
    }
}
