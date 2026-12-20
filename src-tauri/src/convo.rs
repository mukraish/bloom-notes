//! Conversations with the Gardener: ask anything about one note, a bed, a
//! person, a theme or the whole farm, follow up, and come back later.
//!
//! Each conversation is a JSON file in `_conversations/` beside your notes,
//! so it travels with the garden (and its backup). Answers cite the notes
//! they came from, and the Gardener says which parts are its own reading of
//! the notes rather than what they say.

use std::sync::LazyLock;
use regex::Regex;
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
    /// How many notes there were to read, for a question about everything.
    #[serde(default)]
    pub of: usize,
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
        About::All => "all my notes".into(),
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
        if !s.composted && app.may_read(&s) && !s.body.trim().is_empty() && !out.iter().any(|(x, _)| x.id == s.id) {
            out.push((s, chars));
        }
    };
    // What the question is about, by meaning and by words (the history too, so "and next year?" still finds things).
    let a = app.almanac();
    // Notes written in the last minute count too.
    crate::gardener::embed_missing(app, 80).await;
    let wanted = format!("{question}\n{history}");
    let mut near: Vec<String> = vec![];
    if let Ok(v) = ollama(app).embed(&a.embed_model, &wanted.chars().take(2000).collect::<String>()).await {
        near.extend(app.index.lock().unwrap_or_else(|p| p.into_inner()).nearest(&v, 10, 0.4)?.into_iter().map(|v| v.id));
    }
    for id in by_words(app, question).into_iter().take(5) {
        if !near.contains(&id) {
            near.push(id);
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
            // Notes you linked to those belong to the same story.
            let top: Vec<String> = out.iter().take(4).map(|(s, _)| s.id.clone()).collect();
            for l in top.iter().flat_map(|id| app.vines(id).unwrap_or_default()).filter(|v| v.hard).take(6) {
                if let Ok(s) = app.load(&l.id) {
                    push(&mut out, s, 1200);
                }
            }
            // A small garden fits whole, so nothing is missed.
            let mut rest = app.live_seeds();
            rest.sort_by(|a, b| b.updated.cmp(&a.updated));
            for s in rest {
                if out.len() >= WHOLE_GARDEN {
                    break;
                }
                push(&mut out, s, 1200);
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

/// Up to this many notes are all read for a question about everything.
const WHOLE_GARDEN: usize = 16;

/// Notes that use the question's own words, those with the most of them first.
/// (Searching for the whole question at once finds only notes with every word.)
fn by_words(app: &App, question: &str) -> Vec<String> {
    let mut hits: Vec<(String, usize)> = vec![];
    for w in key_words(question) {
        for h in app.search(&w).unwrap_or_default().into_iter().take(12) {
            match hits.iter_mut().find(|(id, _)| *id == h.id) {
                Some(x) => x.1 += 1,
                None => hits.push((h.id, 1)),
            }
        }
    }
    hits.sort_by(|a, b| b.1.cmp(&a.1));
    hits.into_iter().map(|(id, _)| id).collect()
}

/// The words of a question worth searching for.
pub(crate) fn key_words(question: &str) -> Vec<String> {
    const ASKING: &[&str] = &[
        "what", "when", "where", "which", "who", "whom", "whose", "why", "how", "did", "does", "do", "is", "are", "was", "were", "have", "has", "had", "will", "would", "can", "could", "should", "the", "and", "for",
        "with", "from", "that", "this", "there", "their", "they", "them", "about", "into", "our", "you", "your", "any", "all", "some", "anyone", "anything", "been", "notes", "note", "tell", "said", "say", "still", "need", "not",
    ];
    let mut out: Vec<String> = vec![];
    for w in question.to_lowercase().split(|c: char| !c.is_alphanumeric()).filter(|w| w.chars().count() >= 3 && !ASKING.contains(w)) {
        if !out.iter().any(|x| x == w) {
            out.push(w.to_string());
        }
    }
    out.truncate(8);
    out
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

/// Today and the week ahead by name: models get "Friday" wrong when they count for themselves.
fn calendar(today: chrono::NaiveDate) -> String {
    let days: Vec<String> = (1..=7).map(|n| (today + chrono::Duration::days(n)).format("%A %b %-d").to_string()).collect();
    format!("{} (coming up: {})", today.format("%A, %b %-d, %Y"), days.join(", "))
}

/// Asks a question: in a conversation you already have (`id`), or a new one
/// about `about`. Saves both your question and the answer.
pub async fn converse(app: &App, id: Option<&str>, about: Option<About>, question: &str) -> Result<Conversation> {
    let question = question.trim();
    if question.is_empty() {
        crate::bail!("Ask something first.");
    }
    if !check(app).await.ok {
        crate::bail!("Asking needs the Gardener: set up the Gardener in Settings and try again.");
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
    let mut seeds = sources(app, &c.about, question, &history).await?;
    // Bloom already knows your to-dos and whose they are. Better that than
    // having a model hunt for them in whichever notes it was given.
    let todos = if c.about == About::All && about_todos(question) { todo_list(app, question, &mut seeds)? } else { String::new() };
    let mut material = String::new();
    for (i, (s, chars)) in seeds.iter().enumerate() {
        let where_ = s.bed.as_deref().map(|b| format!(", in {}", app.bed_title(b))).unwrap_or_default();
        material.push_str(&format!(
            "\n[{}] {} (edited {}{where_})\n{}\n",
            i + 1,
            if s.title.is_empty() { "Untitled" } else { &s.title },
            date(s),
            crate::text::with_dates(&s.body.chars().take(*chars).collect::<String>(), &s.updated)
        ));
    }
    let farm = if c.about == About::All { format!("\nThe beds in my farm:\n{}\n", overview(app)) } else { String::new() };
    // "Who do I ask about Kafka?": what's known of the people, not just the notes.
    let people = if matches!(c.about, About::Note(_)) { String::new() } else { crate::directory::for_question(app, question) };
    let farm = format!("{farm}{todos}");
    let farm = if people.is_empty() { farm } else { format!("{farm}\nPeople who may know about this, from my Farmers (no citation needed):\n{people}") };
    // How much of the garden the answer rests on, shown with it.
    let total = app.live_seeds().iter().filter(|s| !s.body.trim().is_empty()).count();
    let read = seeds.iter().filter(|(s, _)| s.plot.as_deref() != Some(crate::garden::HARVEST_PLOT)).count();
    let focus = match &c.about {
        About::Note(_) => "The question is about note [1]; the others are related notes for context.".to_string(),
        About::All if read >= total => format!("The question is about all my notes: here are all {total} of them."),
        About::All => format!("The question is about all my notes; here are the {read} most relevant of {total}. There may be more on it in the others."),
        _ => format!("The question is about {}; these are its notes.", c.about_label),
    };
    let earlier = if history.is_empty() { String::new() } else { format!("\nOur conversation so far:\n<<<\n{history}\n>>>\n") };
    let prompt = format!(
        "Today is {}. {focus}{farm}\nMy notes:\n{material}\n{earlier}\nMy question: {question}\n\n\
         Answer from these notes first. Cite the notes you used like [1] or [2][3]. \
         When I ask you to analyse, compare or predict, reason from the patterns in the notes and keep it clear what the notes say \
         and what is your own inference (say \"I'd guess\" or \"likely\"). \
         For what happened in my work (who said what, what was decided, what's done), only the notes count: if they don't cover it, say so and say what's closest; never turn that into \"it didn't happen\". \
         {general}\
         When I ask for a chart or graph, never say you can't: draw one by adding a block like this, after a one-line answer: \
         ```chart\n{{\"title\": \"Birthday lunches by month\", \"unit\": \"$\", \"estimate\": true, \"total\": true, \"items\": [[\"Feb\", 0], [\"Mar\", \"5 × $30\"], [\"Apr\", \"10 × $30\"]]}}\n``` \
         Use figures from the notes, or the ones worked out in our conversation (then \"estimate\": true); if I ask to chart what you just said, don't repeat it, just add the chart. \
         Write each value as the sum that makes it, like \"5 × $30\", or a plain number: Bloom works it out. Set \"total\": true when the items add up to one whole; don't write the total yourself. \
         The unit is what's plotted: \"$\" only for money, empty for a count. Count things (notes, people, meetings) when there's nothing else to plot. \
         Quarters: Q1 is Jan–Mar, Q2 Apr–Jun, Q3 Jul–Sep, Q4 Oct–Dec. \
         When notes disagree, or one changed what another said, say so and give both. \
         Be concrete: names, numbers and dates. Never say a note gives a figure, currency or reason that it doesn't. \
         Answer only what I asked, in under 120 words unless I ask for detail: the answer first, then short one-line bullets only for what it leaves out. \
         For a list (what I owe, what's open), go through every note and give each item its own bullet. Nothing that isn't asked for, no closing summary.",
        calendar(chrono::Local::now().date_naive()),
        general = general(app.almanac().ask_general)
    );
    let a = app.almanac();
    let chart = wants_chart(question);
    let prompt = if chart { format!("{prompt}\nI'm asking for a chart: your answer must include a ```chart block.") } else { prompt };
    let model = a.model(crate::almanac::Task::Ask);
    let mut answer = ollama(app).chat_text(model, &gardener_system(a.persona), &prompt).await?.trim().to_string();
    // Asked for a chart and none came: ask once more, for just the chart.
    if chart && !answer.contains("```chart") {
        let again = format!("{prompt}\n\nYou answered:\n<<<\n{answer}\n>>>\nThat has no chart. Reply with only the ```chart block for it, nothing else.");
        let block = ollama(app).chat_text(model, &gardener_system(a.persona), &again).await?;
        if let Some(b) = block.find("```chart").map(|i| &block[i..]) {
            let end = b[8..].find("```").map_or(b.len(), |e| e + 11);
            answer = format!("{}\n\n{}", b[..end].trim(), answer);
        }
    }
    let sources: Vec<Source> = seeds.iter().map(|(s, _)| Source { id: s.id.clone(), title: s.title.clone(), bed: s.bed.clone(), updated: s.updated.clone() }).collect();
    c.turns.push(Turn { role: "you".into(), text: question.to_string(), at: now.clone(), sources: vec![], of: 0 });
    c.turns.push(Turn { role: "gardener".into(), text: answer, at: chrono::Local::now().to_rfc3339(), sources, of: if c.about == About::All { total } else { 0 } });
    c.updated = chrono::Local::now().to_rfc3339();
    save(app, &c)?;
    app.index.lock().unwrap_or_else(|p| p.into_inner()).log_work("answer", 1.0)?;
    Ok(c)
}

/// What Ask may say beyond the notes: what the model knows in general, marked
/// as such, or nothing at all.
fn general(allowed: bool) -> &'static str {
    if allowed {
        "For anything else the notes don't hold (what things usually cost, how something is usually done, general facts or advice), answer from what you know, the way a well-informed colleague would: a useful figure or range, with the assumptions behind it, combined with what the notes do give (how many people, when). Put that part after the word \"Generally:\", without citations, so I can tell it's not from my notes, and lead with it rather than with what the notes lack. Add a \"Generally:\" part only when I asked for something like that; a question about my own work gets none. Never refuse because the notes don't say. When you multiply or add, write the sum out (5 × $30 = $150) and check it."
    } else {
        "Answer only from what's here: my notes, and what came in from my calendar, Jira and other connections. If they don't hold the answer, say so and say what's closest. Don't add facts, prices or advice from general knowledge."
    }
}

/// Whether a question asks to see something drawn.
fn wants_chart(q: &str) -> bool {
    static DRAW: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)\b(graphs?|charts?|plot|visuali[sz]e|bar chart|diagram)\b").expect("draw"));
    DRAW.is_match(q)
}

/// Whether a question is after what's still to do, or who owes whom.
fn about_todos(q: &str) -> bool {
    static ASKS: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)\b(owe[sd]?|to-?dos?|overdue|waiting (on|for)|on my plate|promised|(need|have|supposed) to do|still open|(should|do) i (do|work on|start)( next| today| first|\?|$)|what.s next)\b").expect("asks"));
    ASKS.is_match(q) && !Regex::new(r"(?i)\b(did|finished|completed|last (week|month|year))\b").expect("past").is_match(q)
}

/// The open to-dos, most pressing first, each with the note it's in. Those
/// notes lead `seeds`, so they can be cited.
fn todo_list(app: &App, question: &str, seeds: &mut Vec<(Seed, usize)>) -> Result<String> {
    let all = app.attention()?.todos;
    let aside = all.iter().filter(|t| t.group == "later").count();
    let owing = Regex::new(r"(?i)\b(owe[sd]?|waiting|promised)\b").expect("owing").is_match(question);
    // Nobody named in any of them: show them all rather than guess from prose.
    let named = all.iter().any(|t| t.group != "later" && !t.people.is_empty());
    let unnamed = owing && !named;
    let owing = owing && named;
    // Which way round it goes is settled here, not by the model.
    let waiting = Regex::new(r"(?i)\b(waiting (on|for)|owes? me)\b").expect("waiting").is_match(question);
    if waiting && !all.iter().any(|t| t.group != "later" && t.theirs) {
        return Ok("\nNone of my open to-dos is someone else's to do. Say that first. Then name only what a note says, in so many words, we are waiting on or blocked by, and don't say a person owes it unless the note does. My own to-dos (reviewing, replying, fixing) are never something I'm waiting for.\n".into());
    }
    let mut lead: Vec<(Seed, usize)> = vec![];
    let mut list = String::new();
    for t in all.iter().filter(|t| t.group != "later" && !(owing && t.people.is_empty()) && (!waiting || t.theirs)).take(25) {
        let at = match lead.iter().position(|(s, _)| s.id == t.todo.seed_id) {
            Some(i) => i,
            None => {
                let Ok(s) = app.load(&t.todo.seed_id) else { continue };
                if !app.may_read(&s) {
                    continue;
                }
                lead.push((s, 500));
                lead.len() - 1
            }
        };
        let who = match (t.people.first(), t.theirs) {
            (Some(p), true) => format!("{p} does this, not me"),
            (Some(p), false) => format!("mine; involves {p}"),
            _ => "mine".into(),
        };
        let due = t.todo.due.as_deref().map(|d| format!(", due {d}")).unwrap_or_default();
        list.push_str(&format!("- {} ({who}{due}) [{}]\n", crate::text::plain_text(&t.todo.text).trim(), at + 1));
    }
    if list.is_empty() {
        return Ok(String::new());
    }
    let others = std::mem::take(seeds).into_iter().filter(|(s, _)| !lead.iter().any(|(l, _)| l.id == s.id)).take(5).collect::<Vec<_>>();
    *seeds = lead;
    seeds.extend(others);
    Ok(format!(
        "\nMy open to-dos, most pressing first. This list is complete: answer from it, one bullet for each that fits the question, and leave out anything else in the notes:\n{list}{}{}",
        if unnamed { "(None of these is marked as between me and someone I keep in People. Say that first, then list the ones whose words name somebody.)\n" } else { "" },
        if aside > 0 { format!("({aside} more are in things I set aside on purpose; mention only the number.)\n") } else { String::new() }
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    /// With the real model: BLOOM_TRY=1 cargo test try_general -- --ignored --nocapture
    #[tokio::test]
    #[ignore]
    async fn try_general() {
        if std::env::var("BLOOM_TRY").is_err() {
            return;
        }
        let tmp = tempfile::tempdir().unwrap();
        let app = App::new(crate::almanac::Almanac { garden_path: tmp.path().to_string_lossy().into(), chat_model: "qwen3.5:9b".into(), ask_general: std::env::var("BLOOM_STRICT").is_err(), ..Default::default() }, crate::index::Index::in_memory().unwrap()).unwrap();
        let at = "2026-12-19T10:00:00Z".to_string();
        app.add_shared(Seed { id: "B1".into(), title: "Team birthdays".into(), created: at.clone(), updated: at.clone(), body: "We take each person out for a birthday lunch.\n\n- Dana: March\n- Tom: May\n- Priya: July\n- Sam: October\n- Lee: December".into(), ..Default::default() }).unwrap();
        app.add_shared(Seed { id: "K1".into(), title: "Kafka sync".into(), created: at.clone(), updated: at, body: "Elena wants the lag numbers by Friday. Decided to stay on 3.6 until Q2.".into(), ..Default::default() }).unwrap();
        let only = std::env::var("BLOOM_CHART").is_ok();
        for q in [
            "Can you look up what birthday lunches usually cost per person, and what that means for our team next year?",
            "What did we decide about the Kafka upgrade?",
            "Who decided on the birthday lunch budget?",
        ]
        .into_iter()
        .filter(|_| !only)
        {
            let t = std::time::Instant::now();
            let c = converse(&app, None, None, q).await.unwrap();
            println!("\nQ: {q} ({:?})\nA: {}", t.elapsed(), c.turns.last().unwrap().text);
        }
        let first = converse(&app, None, None, "What would birthday lunches cost us next year, by month?").await.unwrap();
        println!("\nQ: by month\nA: {}", first.turns.last().unwrap().text);
        for q in ["Can you show this as a graph?", "Show me how many birthdays fall in each quarter as a chart"] {
            let c = converse(&app, Some(&first.id), None, q).await.unwrap();
            println!("\nQ: {q}\nA: {}", c.turns.last().unwrap().text);
        }
    }

    #[test]
    fn knows_the_days_ahead() {
        let c = calendar(chrono::NaiveDate::from_ymd_opt(2026, 12, 19).unwrap());
        assert!(c.starts_with("Saturday, Dec 19, 2026") && c.contains("Friday Dec 25"), "{c}");
    }

    #[test]
    fn knows_when_a_chart_is_wanted() {
        assert!(wants_chart("Can you show this as a graph?") && wants_chart("plot spend by month") && wants_chart("Visualize it"));
        assert!(!wants_chart("What did we decide about Kafka?") && !wants_chart("Who's charting the roadmap?"));
    }

    #[test]
    fn knows_a_question_about_todos() {
        for q in ["What do I owe people right now?", "what's on my plate", "Who am I waiting on?", "what should I work on next", "What's overdue?"] {
            assert!(about_todos(q), "{q}");
        }
        for q in ["What did I finish last week?", "What did Harlow want from the API?", "Why did we open the sandbox?"] {
            assert!(!about_todos(q), "{q}");
        }
    }

    #[test]
    fn searches_for_what_a_question_is_about() {
        assert_eq!(key_words("Who disagreed about the Kafka upgrade, and why?"), vec!["disagreed", "kafka", "upgrade"]);
        assert!(key_words("What did they say?").is_empty());
    }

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
