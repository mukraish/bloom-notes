//! 🪢 Vines: every connection in the garden in one place, and the ones that
//! look missing. You make, name, explain or cut them, one or many at a time;
//! the Gardener only recommends.

use crate::app::App;
use crate::connections::{Connections, KINDS};
use crate::error::Result;
use crate::model::Seed;
use crate::text;
use serde::Serialize;
use std::collections::{HashMap, HashSet};

/// How alike two notes must read before a connection is worth suggesting.
const ALIKE: f32 = 0.7;
/// Alike enough to suggest with nothing else in common.
const VERY_ALIKE: f32 = 0.84;
/// A theme on more notes than this says nothing about any two of them.
const COMMON_THEME: usize = 8;
const PER_NOTE: usize = 2;
const MOST: usize = 30;

#[derive(Debug, Clone, Serialize)]
pub struct VineEnd {
    pub id: String,
    pub title: String,
    /// The bed's name, if it's in one.
    pub bed: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct VineRow {
    pub a: VineEnd,
    pub b: VineEnd,
    /// "you" (made or described by you), "link" (a [[link]] in `a`) or "gardener" (a recommendation).
    pub source: String,
    pub kind: String,
    pub why: String,
    pub effects: String,
    /// For a recommendation: what they share.
    pub because: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct VinesPage {
    pub vines: Vec<VineRow>,
    pub suggested: Vec<VineRow>,
    pub kinds: Vec<String>,
}

/// How alike two notes must read when all they share is one theme.
const ONE_THEME: f32 = 0.74;

fn pair(a: &str, b: &str) -> (String, String) {
    if a <= b { (a.into(), b.into()) } else { (b.into(), a.into()) }
}

pub fn page(app: &App) -> Result<VinesPage> {
    let seeds = app.live_seeds();
    let by_id: HashMap<&str, &Seed> = seeds.iter().map(|s| (s.id.as_str(), s)).collect();
    let root = app.garden.lock().unwrap_or_else(|p| p.into_inner()).root.clone();
    let said = Connections::load(&root);
    let end = |s: &Seed| VineEnd {
        id: s.id.clone(),
        title: if s.title.trim().is_empty() { "Untitled note".into() } else { s.title.clone() },
        bed: match (&s.plot, &s.bed) {
            (Some(p), Some(b)) => Some(app.bed_title(&format!("{p}/{b}"))),
            _ => None,
        },
    };
    let mut vines: Vec<VineRow> = vec![];
    let mut known: HashSet<(String, String)> = said.connection.iter().map(|c| pair(&c.a, &c.b)).collect();
    for c in said.connection.iter().filter(|c| c.real()) {
        if let (Some(a), Some(b)) = (by_id.get(c.a.as_str()), by_id.get(c.b.as_str())) {
            vines.push(VineRow { a: end(a), b: end(b), source: "you".into(), kind: c.kind.clone(), why: c.why.clone(), effects: c.effects.clone(), because: vec![] });
        }
    }
    for s in &seeds {
        for t in crate::links::wikilinks(&s.body) {
            let Some(o) = crate::links::resolve(&t, &seeds).filter(|o| o.id != s.id) else { continue };
            if known.insert(pair(&s.id, &o.id)) {
                vines.push(VineRow { a: end(s), b: end(o), source: "link".into(), kind: String::new(), why: String::new(), effects: String::new(), because: vec![] });
            }
        }
    }

    // What looks missing. Strict: a missed suggestion costs less than a wrong one.
    let mut theme_use: HashMap<String, usize> = HashMap::new();
    for s in &seeds {
        for t in text::themes(&s.body) {
            *theme_use.entry(t).or_default() += 1;
        }
    }
    let all: Vec<&Seed> = seeds.iter().collect();
    // The Gardener's own round-ups mention everything, so they'd connect to everything.
    static ROUND_UP: std::sync::LazyLock<regex::Regex> = std::sync::LazyLock::new(|| regex::Regex::new(r"(?i)^(?:daily|weekly|monthly|quarterly) (?:summary|report|review|recap|update|digest)\b").expect("round-up"));
    let fits = |s: &Seed| !ROUND_UP.is_match(s.title.trim()) && !s.title.trim().is_empty() && !s.body.trim().is_empty() && !s.mulched && !crate::app::is_draft(s) && !App::is_one_on_one(s) && !crate::quality::generic_title(&s.title, &all);
    let fit: HashMap<&str, &Seed> = seeds.iter().filter(|s| fits(s)).map(|s| (s.id.as_str(), s)).collect();
    let related = app.index.lock().unwrap_or_else(|p| p.into_inner()).related(ALIKE)?;
    let mut found: Vec<(f32, &Seed, &Seed, f32)> = vec![];
    for (a, near) in &related {
        for (b, score) in near.iter().filter(|(b, _)| a < b) {
            let (Some(x), Some(y)) = (fit.get(a.as_str()), fit.get(b.as_str())) else { continue };
            if known.contains(&pair(a, b)) || crate::quality::same_series(x, y) || crate::quality::is_duplicate(x, y) {
                continue;
            }
            let tickets = x.soil.jira.iter().filter(|j| y.soil.jira.contains(j)).count();
            let ty = text::themes(&y.body);
            let themes = text::themes(&x.body).iter().filter(|t| ty.contains(t) && theme_use.get(*t).is_some_and(|n| *n <= COMMON_THEME)).count();
            // One shared tag, like #cost, isn't much unless they read alike too.
            if (tickets + themes == 0 && *score < VERY_ALIKE) || (tickets == 0 && themes == 1 && *score < ONE_THEME) {
                continue;
            }
            // Notes in the same bed are already together: across beds is what you'd miss.
            let apart = if x.plot == y.plot && x.bed == y.bed { 0.0 } else { 0.05 };
            found.push((score + 0.08 * tickets.min(2) as f32 + 0.04 * themes.min(2) as f32 + apart, x, y, *score));
        }
    }
    found.sort_by(|x, y| y.0.total_cmp(&x.0).then_with(|| x.1.id.cmp(&y.1.id)));
    let mut used: HashMap<&str, usize> = HashMap::new();
    let mut suggested = vec![];
    for (_, x, y, score) in found {
        if suggested.len() >= MOST {
            break;
        }
        if used.get(x.id.as_str()).is_some_and(|n| *n >= PER_NOTE) || used.get(y.id.as_str()).is_some_and(|n| *n >= PER_NOTE) {
            continue;
        }
        *used.entry(&x.id).or_default() += 1;
        *used.entry(&y.id).or_default() += 1;
        let mut because = app.shared(x, y);
        because.push(format!("They read {}% alike", (score * 100.0).round()));
        suggested.push(VineRow { a: end(x), b: end(y), source: "gardener".into(), kind: String::new(), why: String::new(), effects: String::new(), because });
    }
    Ok(VinesPage { vines, suggested, kinds: KINDS.iter().map(|k| k.to_string()).collect() })
}

/// What the Gardener would write about a connection, for you to edit: nothing is saved.
#[derive(Debug, Clone, Serialize)]
pub struct Draft {
    pub kind: String,
    pub why: String,
    pub effects: String,
}

pub async fn draft(app: &App, a: &str, b: &str) -> Result<Draft> {
    let (x, y) = (app.load(a)?, app.load(b)?);
    if !crate::gardener::check(app).await.ok {
        crate::bail!("This needs the Gardener, and it's offline.");
    }
    let part = |s: &Seed| format!("{}\n{}", s.title, s.body.chars().take(3000).collect::<String>());
    let prompt = format!(
        "Two notes.\n\nNOTE1: <<<\n{}\n>>>\n\nNOTE2: <<<\n{}\n>>>\n\nHow does NOTE1 connect to NOTE2?\n\
         - `kind`: one of {}. Read as \"NOTE1 <kind> NOTE2\". If unsure, \"related\".\n\
         - `why`: one sentence under 20 words naming the specific thing that ties them.\n\
         - `effects`: one sentence under 20 words: if one of them changes or slips, what happens to the other. Empty if the notes don't say or clearly imply it.\n\
         Name the work, system or ticket itself (\"the warehouse resize\"), not NOTE1, NOTE2, A or B. Only use what the notes say.",
        part(&x),
        part(&y),
        KINDS.join(", "),
    );
    let schema = serde_json::json!({ "type": "object", "properties": { "kind": { "type": "string", "enum": KINDS }, "why": { "type": "string" }, "effects": { "type": "string" } }, "required": ["kind", "why", "effects"] });
    let al = app.almanac();
    let v = crate::gardener::ollama(app).chat_json(al.model(crate::almanac::Task::Writing), "You explain how notes at work connect. Plain, specific, brief. Never invent facts.", &prompt, schema).await?;
    let facts = crate::summary::figures(&format!("{} {} {} {}", x.title, x.body, y.title, y.body));
    static N1: std::sync::LazyLock<regex::Regex> = std::sync::LazyLock::new(|| regex::Regex::new(r"(?i)\bnote ?(?:1|A)\b").expect("first"));
    static N2: std::sync::LazyLock<regex::Regex> = std::sync::LazyLock::new(|| regex::Regex::new(r"(?i)\bnote ?(?:2|B)\b").expect("second"));
    let named = |t: &str| {
        let t = N1.replace_all(t, regex::NoExpand(&format!("“{}”", x.title.trim()))).into_owned();
        N2.replace_all(&t, regex::NoExpand(&format!("“{}”", y.title.trim()))).into_owned()
    };
    let said = |k: &str| Some(named(v[k].as_str().unwrap_or("").trim())).filter(|t| crate::summary::grounded(t, &facts)).unwrap_or_default();
    Ok(Draft { kind: said("kind"), why: said("why"), effects: said("effects") })
}
