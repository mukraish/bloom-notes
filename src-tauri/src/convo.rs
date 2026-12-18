//! Conversations with the Gardener: ask anything about one note, a bed, a
//! person, a theme or the whole farm, follow up, and come back later.
//!
//! Each conversation is a JSON file in `_conversations/` beside your notes,
//! so it travels with the garden (and its backup). Answers cite the notes
//! they came from, and the Gardener says which parts are its own reading of
//! the notes rather than what they say.

use crate::app::App;
use crate::error::Result;
use crate::gardener::{check, gardener_system, ollama};
use crate::model::Seed;
use crate::workflows::Scope;
use serde::{Deserialize, Serialize};
use std::path::PathBuf;

const DIR: &str = "_conversations";
/// How many earlier turns the Gardener rereads before answering.
const HISTORY: usize = 6;

/// What a conversation is about.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "lowercase", tag = "kind", content = "id")]
pub enum About {
    Note(String),
    All,
    Bed(String),
    Theme(String),
    Farmer(String),
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Turn {
    /// "you" or "gardener".
    pub role: String,
    pub text: String,
    pub at: String,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub sources: Vec<Source>,
}

/// A note an answer read, kept with the answer so its [1] still works later.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Source {
    pub id: String,
    pub title: String,
    #[serde(default)]
    pub bed: Option<String>,
    #[serde(default)]
    pub updated: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Conversation {
    pub id: String,
    pub title: String,
    pub about: About,
    /// "Dana 1:1 · Dec 17", "the whole farm", "#hiring"…
    pub about_label: String,
    pub created: String,
    pub updated: String,
    #[serde(default)]
    pub pinned: bool,
    pub turns: Vec<Turn>,
}

/// A conversation in a list: no turns, just enough to find it again.
#[derive(Debug, Clone, Serialize)]
pub struct ConversationSummary {
    pub id: String,
    pub title: String,
    pub about: About,
    pub about_label: String,
    pub updated: String,
    pub pinned: bool,
    pub turns: usize,
    /// The start of the last answer.
    pub last: String,
}

fn dir(app: &App) -> PathBuf {
    app.garden.lock().unwrap_or_else(|p| p.into_inner()).root.join(DIR)
}

fn path(app: &App, id: &str) -> Result<PathBuf> {
    if id.is_empty() || !id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-') {
        crate::bail!("Not a conversation.");
    }
    Ok(dir(app).join(format!("{id}.json")))
}

pub fn load(app: &App, id: &str) -> Result<Conversation> {
    let p = path(app, id)?;
    let text = std::fs::read_to_string(&p).map_err(|_| crate::error::Error::msg("That conversation is gone."))?;
    Ok(serde_json::from_str(&text)?)
}

fn save(app: &App, c: &Conversation) -> Result<()> {
    std::fs::create_dir_all(dir(app))?;
    let p = path(app, &c.id)?;
    let tmp = p.with_extension("json.tmp");
    std::fs::write(&tmp, serde_json::to_string_pretty(c)?)?;
    std::fs::rename(tmp, p)?;
    Ok(())
}

/// Every conversation, pinned first then newest; or only those about one note.
pub fn list(app: &App, note: Option<&str>) -> Result<Vec<ConversationSummary>> {
    let mut out = vec![];
    if let Ok(entries) = std::fs::read_dir(dir(app)) {
        for e in entries.flatten() {
            let Some(c) = std::fs::read_to_string(e.path()).ok().and_then(|t| serde_json::from_str::<Conversation>(&t).ok()) else { continue };
            if note.is_some_and(|n| c.about != About::Note(n.to_string())) {
                continue;
            }
            let last = c.turns.iter().rev().find(|t| t.role == "gardener").map(|t| first_words(&t.text, 24)).unwrap_or_default();
            out.push(ConversationSummary { id: c.id, title: c.title, about: c.about, about_label: c.about_label, updated: c.updated, pinned: c.pinned, turns: c.turns.len(), last });
        }
    }
    out.sort_by(|a, b| b.pinned.cmp(&a.pinned).then(b.updated.cmp(&a.updated)));
    Ok(out)
}

pub fn delete(app: &App, id: &str) -> Result<()> {
    let p = path(app, id)?;
    if p.exists() {
        std::fs::remove_file(p)?;
    }
    Ok(())
}

pub fn update(app: &App, id: &str, title: Option<String>, pinned: Option<bool>) -> Result<Conversation> {
    let mut c = load(app, id)?;
    if let Some(t) = title.map(|t| t.trim().to_string()).filter(|t| !t.is_empty()) {
        c.title = t;
    }
    if let Some(p) = pinned {
        c.pinned = p;
    }
    save(app, &c)?;
    Ok(c)
}

fn label(app: &App, about: &About) -> String {
    match about {
        About::Note(id) => app.load(id).map(|s| if s.title.is_empty() { "an untitled note".into() } else { s.title }).unwrap_or_else(|_| "a note".into()),
        About::All => "the whole farm".into(),
        About::Bed(k) => app.bed_title(k),
        About::Theme(t) => format!("#{t}"),
        About::Farmer(id) => app.farmer(id).map(|p| p.summary.farmer.name).unwrap_or_else(|_| id.clone()),
    }
}

fn title_of(question: &str) -> String {
    let q = question.trim().trim_end_matches('?').trim();
    let mut t: String = q.chars().take(70).collect();
    if q.chars().count() > 70 {
        t = format!("{}…", t.rsplit_once(' ').map(|(a, _)| a).unwrap_or(&t));
    }
    if t.is_empty() { "A question".into() } else { t }
}

/// The first `n` words of the answer, plain, for a list.
fn first_words(text: &str, n: usize) -> String {
    let plain: String = text.chars().filter(|c| !matches!(c, '#' | '*' | '`' | '>' | '[' | ']')).collect();
    let words: Vec<&str> = plain.split_whitespace().collect();
    let mut out = words.iter().take(n).copied().collect::<Vec<_>>().join(" ");
    if words.len() > n {
        out.push('…');
    }
    out
}

fn date(s: &Seed) -> &str {
    &s.updated[..10.min(s.updated.len())]
}

/// The notes a question about `about` should read, most useful first.
async fn sources(app: &App, about: &About, question: &str, history: &str) -> Result<Vec<(Seed, usize)>> {
    let mut out: Vec<(Seed, usize)> = vec![];
    let push = |out: &mut Vec<(Seed, usize)>, s: Seed, chars: usize| {
        if !s.composted && !s.body.trim().is_empty() && !out.iter().any(|(x, _)| x.id == s.id) {
            out.push((s, chars));
        }
    };
    // What the question is about, by meaning and by words (the history too, so "and next year?" still finds things).
    let a = app.almanac();
    let wanted = format!("{question}\n{history}");
    let mut near: Vec<String> = vec![];
    if let Ok(v) = ollama(app).embed(&a.embed_model, &wanted.chars().take(2000).collect::<String>()).await {
        near.extend(app.index.lock().unwrap_or_else(|p| p.into_inner()).nearest(&v, 10, 0.4)?.into_iter().map(|v| v.id));
    }
    for h in app.search(question).unwrap_or_default().into_iter().take(5) {
        if !near.contains(&h.id) {
            near.push(h.id);
        }
    }
    match about {
        About::Note(id) => {
            let s = app.load(id)?;
            let linked: Vec<String> = app.vines(id).unwrap_or_default().into_iter().filter(|v| v.hard).map(|v| v.id).collect();
            push(&mut out, s, 9000);
            for l in linked.iter().take(4) {
                if let Ok(s) = app.load(l) {
                    push(&mut out, s, 1500);
                }
            }
            for n in near.iter().filter(|n| *n != id).take(3) {
                if let Ok(s) = app.load(n) {
                    push(&mut out, s, 1000);
                }
            }
        }
        About::All => {
            for n in near.iter().take(8) {
                if let Ok(s) = app.load(n) {
                    push(&mut out, s, 1500);
                }
            }
            // The farm's own story: the latest weekly and monthly summaries.
            let mut reports: Vec<Seed> = app
                .live_seeds()
                .into_iter()
                .filter(|s| s.plot.as_deref() == Some(crate::garden::HARVEST_PLOT) || s.markers.iter().any(|m| m == "report"))
                .collect();
            reports.sort_by(|a, b| b.created.cmp(&a.created));
            for s in reports.into_iter().take(12) {
                push(&mut out, s, 700);
            }
        }
        scoped => {
            let scope = match scoped {
                About::Bed(k) => Scope::Bed(k.clone()),
                About::Theme(t) => Scope::Theme(t.clone()),
                About::Farmer(f) => Scope::Farmer(f.clone()),
                _ => Scope::All,
            };
            let inside = crate::workflows::gather(app, &scope, 3650)?;
            let ids: Vec<&str> = inside.iter().map(|s| s.id.as_str()).collect();
            // What matches the question first, then the rest newest first.
            for n in near.iter().filter(|n| ids.contains(&n.as_str())).take(6) {
                if let Ok(s) = app.load(n) {
                    push(&mut out, s, 1500);
                }
            }
            for s in inside.into_iter().take(20) {
                push(&mut out, s, 700);
            }
        }
    }
    Ok(out)
}

/// The farm at a glance: each bed and how many notes it has.
fn overview(app: &App) -> String {
    let mut counts: std::collections::BTreeMap<String, usize> = Default::default();
    for s in app.live_seeds() {
        if let (Some(p), Some(b)) = (&s.plot, &s.bed) {
            *counts.entry(format!("{p}/{b}")).or_default() += 1;
        }
    }
    counts.into_iter().map(|(k, n)| format!("- {} ({k}): {n} notes", app.bed_title(k.split('/').nth(1).unwrap_or(&k)))).collect::<Vec<_>>().join("\n")
}

/// Asks a question: in a conversation you already have (`id`), or a new one
/// about `about`. Saves both your question and the answer.
pub async fn converse(app: &App, id: Option<&str>, about: Option<About>, question: &str) -> Result<Conversation> {
    let question = question.trim();
    if question.is_empty() {
        crate::bail!("Ask something first.");
    }
    if !check(app).await.ok {
        crate::bail!("Asking needs the Gardener: set up the Gardener in the Almanac and try again.");
    }
    let now = chrono::Local::now().to_rfc3339();
    let mut c = match id {
        Some(id) => load(app, id)?,
        None => {
            let about = about.unwrap_or(About::All);
            Conversation {
                id: ulid::Ulid::generate().to_string().to_lowercase(),
                title: title_of(question),
                about_label: label(app, &about),
                about,
                created: now.clone(),
                updated: now.clone(),
                pinned: false,
                turns: vec![],
            }
        }
    };
    let history: String = c
        .turns
        .iter()
        .rev()
        .take(HISTORY)
        .rev()
        .map(|t| format!("{}: {}", if t.role == "you" { "Me" } else { "Gardener" }, t.text.chars().take(1500).collect::<String>()))
        .collect::<Vec<_>>()
        .join("\n\n");
    let seeds = sources(app, &c.about, question, &history).await?;
    let mut material = String::new();
    for (i, (s, chars)) in seeds.iter().enumerate() {
        let where_ = s.bed.as_deref().map(|b| format!(", in {}", app.bed_title(b))).unwrap_or_default();
        material.push_str(&format!(
            "\n[{}] {} (edited {}{where_})\n{}\n",
            i + 1,
            if s.title.is_empty() { "Untitled" } else { &s.title },
            date(s),
            s.body.chars().take(*chars).collect::<String>()
        ));
    }
    let farm = if c.about == About::All { format!("\nThe beds in my farm:\n{}\n", overview(app)) } else { String::new() };
    // "Who do I ask about Kafka?": what's known of the people, not just the notes.
    let people = if matches!(c.about, About::Note(_)) { String::new() } else { crate::directory::for_question(app, question) };
    let farm = if people.is_empty() { farm } else { format!("{farm}\nPeople who may know about this, from my Farmers (no citation needed):\n{people}") };
    let focus = match &c.about {
        About::Note(_) => "The question is about note [1]; the others are related notes for context.".to_string(),
        About::All => "The question is about all my notes; these are the most relevant ones and my latest summaries.".to_string(),
        _ => format!("The question is about {}; these are its notes.", c.about_label),
    };
    let earlier = if history.is_empty() { String::new() } else { format!("\nOur conversation so far:\n<<<\n{history}\n>>>\n") };
    let prompt = format!(
        "Today is {}. {focus}{farm}\nMy notes:\n{material}\n{earlier}\nMy question: {question}\n\n\
         Answer from these notes. Cite the notes you used like [1] or [2][3]. \
         When I ask you to analyse, compare or predict, reason from the patterns in the notes and keep it clear what the notes say \
         and what is your own inference (say \"I'd guess\" or \"likely\"). If the notes don't cover it, say so and say what's closest. \
         Be concrete: names, numbers and dates from the notes. Use short headings or bullets for longer answers.",
        chrono::Local::now().format("%Y-%m-%d")
    );
    let a = app.almanac();
    let answer = ollama(app).chat_text(a.model(crate::almanac::Task::Ask), &gardener_system(a.persona), &prompt).await?.trim().to_string();
    let sources: Vec<Source> = seeds.iter().map(|(s, _)| Source { id: s.id.clone(), title: s.title.clone(), bed: s.bed.clone(), updated: s.updated.clone() }).collect();
    c.turns.push(Turn { role: "you".into(), text: question.to_string(), at: now.clone(), sources: vec![] });
    c.turns.push(Turn { role: "gardener".into(), text: answer, at: chrono::Local::now().to_rfc3339(), sources });
    c.updated = chrono::Local::now().to_rfc3339();
    save(app, &c)?;
    app.index.lock().unwrap_or_else(|p| p.into_inner()).log_work("answer", 1.0)?;
    Ok(c)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn titles_come_from_the_question() {
        assert_eq!(title_of("What friction can we predict for next year?"), "What friction can we predict for next year");
        let long = "Based on this monthly review, what friction can we predict for the next year across ingestion, infrastructure and transformation?";
        let t = title_of(long);
        assert!(t.ends_with('…') && t.chars().count() <= 71, "{t}");
        assert_eq!(title_of("  ?"), "A question");
    }

    #[test]
    fn about_round_trips_like_scope() {
        let a: About = serde_json::from_str(r#"{"kind":"note","id":"01ABC"}"#).unwrap();
        assert_eq!(a, About::Note("01ABC".into()));
        let all: About = serde_json::from_str(r#"{"kind":"all"}"#).unwrap();
        assert_eq!(all, About::All);
        assert_eq!(serde_json::to_string(&About::Farmer("dana".into())).unwrap(), r#"{"kind":"farmer","id":"dana"}"#);
    }
}
