//! Two small helpers that work on what you wrote rather than adding to it.
//!
//! **Recall**: as you write, what your other notes already say about the
//! people, themes and tickets you just mentioned ("Dec 10, 1:1 with Sam:
//! prefers tacos"). Shown as a card beside the note; nothing goes in unless
//! you choose to link it.
//!
//! **Tidy**: spelling, grammar and punctuation only. Links, chips, code and
//! the shape of the note are kept exactly; you see the changes and accept them.

use crate::app::App;
use crate::error::Result;
use crate::gardener::{check, gardener_system, ollama};
use crate::model::Seed;
use crate::text;
use chrono::{DateTime, Local};
use serde::Serialize;
use std::collections::HashSet;
use std::sync::LazyLock;

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct RecallCard {
    pub seed_id: String,
    pub title: String,
    /// "Dec 10"
    pub when: String,
    /// What that note said, as plain text.
    pub text: String,
    /// Who or what it's about: "@Sam", "#hiring", "PLAT-12".
    pub about: String,
}

/// What a line or note mentions that can be looked up: people, themes, tickets.
fn subjects(md: &str, seed: Option<&Seed>) -> Vec<String> {
    let mut out: Vec<String> = vec![];
    if let Some(s) = seed {
        out.extend(crate::farmers::mentions(s).into_iter().filter(|m| !m.from_meeting).map(|m| format!("@{}", m.name)));
    }
    out.extend(text::themes(md).into_iter().map(|t| format!("#{t}")));
    out.extend(text::jira_keys(md));
    let mut seen = HashSet::new();
    out.retain(|x| seen.insert(x.to_lowercase()));
    out
}

/// How a subject is found in other notes' text.
fn finder(subject: &str) -> Option<regex::Regex> {
    let s = subject.trim_start_matches(['@', '#']);
    let first = s.split_whitespace().next().unwrap_or(s);
    let pat = if subject.starts_with('@') {
        // Full name, or the first name as a word ("Sam" for "Sam Lee").
        format!(r"(?i)\b({}|{})\b", regex::escape(s), regex::escape(first))
    } else if subject.starts_with('#') {
        format!(r"(?i)#{}\b|\b{}\b", regex::escape(s), regex::escape(&s.replace('-', " ")))
    } else {
        format!(r"\b{}\b", regex::escape(s))
    };
    regex::Regex::new(&pat).ok()
}

/// Words that make a remembered line worth surfacing.
static TELLING: LazyLock<regex::Regex> = LazyLock::new(|| {
    regex::Regex::new(r"(?i)\b(prefer|prefers|hate|hates|love|loves|likes?|dislikes?|allerg|decid|agreed|won't|wont|can't|cannot|never|always|promised|committed|asked|wants?|needs?|blocked|concern|worried|risk|deadline|due|budget|by (mon|tue|wed|thu|fri|eod|end))").unwrap()
});

fn when(ts: &str) -> String {
    DateTime::parse_from_rfc3339(ts).map(|t| t.with_timezone(&Local).format("%b %-d").to_string()).unwrap_or_default()
}

/// Candidate memories: lines in other notes about what this note mentions,
/// the telling and recent ones first. `recent` is the part just written.
pub fn candidates(seed: &Seed, recent: &str, others: &[Seed], linked: &HashSet<String>) -> Vec<RecallCard> {
    // What you just wrote decides what to look up; the whole note is the fallback.
    let mut wanted = subjects(recent, Some(&Seed { body: recent.into(), ..Default::default() }));
    if wanted.is_empty() {
        wanted = subjects(&seed.body, Some(seed));
    }
    let mut out: Vec<(i32, RecallCard)> = vec![];
    for subject in wanted.iter().take(6) {
        let Some(re) = finder(subject) else { continue };
        for o in others.iter().filter(|o| o.id != seed.id && !o.composted && !linked.contains(&o.id)) {
            for line in o.body.lines() {
                let plain = text::plain_text(line.trim().trim_start_matches(['-', '*', '+', '#', '>']).trim().trim_start_matches("[ ]").trim_start_matches("[x]").trim());
                if plain.chars().count() < 12 || !re.is_match(&plain) {
                    continue;
                }
                // Already in this note? Nothing to recall.
                if seed.body.contains(plain.as_str()) {
                    continue;
                }
                let days = DateTime::parse_from_rfc3339(&o.updated).map(|t| (Local::now() - t.with_timezone(&Local)).num_days()).unwrap_or(365);
                let score = if TELLING.is_match(&plain) { 100 } else { 0 } - (days.min(365) as i32) / 3;
                out.push((score, RecallCard { seed_id: o.id.clone(), title: o.title.clone(), when: when(&o.updated), text: plain.chars().take(220).collect(), about: subject.clone() }));
            }
        }
    }
    out.sort_by(|a, b| b.0.cmp(&a.0));
    let mut seen = HashSet::new();
    out.into_iter().map(|(_, c)| c).filter(|c| seen.insert(c.text.clone())).take(12).collect()
}

/// Up to two things your other notes say that matter to what you're writing.
pub async fn recall(app: &App, seed_id: &str, recent: &str, skip: &[String]) -> Result<Vec<RecallCard>> {
    let seed = app.load(seed_id)?;
    let others = app.live_seeds();
    // Notes this one already links to (or is a vine of) aren't news.
    let linked: HashSet<String> = {
        let bl = crate::links::backlinks(&seed, &others);
        let mut l: HashSet<String> = bl.outgoing.into_iter().filter_map(|o| o.id).chain(bl.linked.into_iter().map(|m| m.id)).collect();
        let said = crate::connections::Connections::load(&app.garden.lock().unwrap_or_else(|p| p.into_inner()).root);
        l.extend(said.connection.iter().filter(|c| c.a == seed.id || c.b == seed.id).map(|c| if c.a == seed.id { c.b.clone() } else { c.a.clone() }));
        l
    };
    let mut cands = candidates(&seed, recent, &others, &linked);
    cands.retain(|c| !skip.contains(&c.text));
    if cands.is_empty() {
        return Ok(vec![]);
    }
    if !check(app).await.ok {
        // Without the Gardener: the most telling one, if it's telling at all.
        return Ok(cands.into_iter().filter(|c| TELLING.is_match(&c.text)).take(1).collect());
    }
    let listing = cands.iter().enumerate().map(|(i, c)| format!("{i}. [{} · {}] {}", c.title, c.when, c.text)).collect::<Vec<_>>().join("\n");
    let tail: String = recent.chars().rev().take(800).collect::<Vec<_>>().into_iter().rev().collect();
    let prompt = format!(
        "Someone is writing a note titled “{}”. What they just wrote:\n<<<\n{}\n>>>\n\nLines from their other notes about the same people or topics:\n{listing}\n\n\
         Pick at most 2 lines they'd be glad to be reminded of right now: a preference, a decision, a promise, a concern, or something that contradicts what they're writing. \
         Pick none if nothing really matters here. Return their numbers.",
        seed.title,
        if tail.trim().is_empty() { seed.body.chars().take(800).collect::<String>() } else { tail },
    );
    let schema = serde_json::json!({ "type": "object", "properties": { "picks": { "type": "array", "items": { "type": "integer" } } }, "required": ["picks"] });
    let a = app.almanac();
    let v = ollama(app).chat_json(a.model(crate::almanac::Task::Quick), &gardener_system(a.persona), &prompt, schema).await?;
    let picks: Vec<usize> = v["picks"].as_array().map(|xs| xs.iter().filter_map(|x| x.as_u64()).map(|x| x as usize).collect()).unwrap_or_default();
    let mut seen = HashSet::new();
    Ok(picks.into_iter().filter(|i| seen.insert(*i)).filter_map(|i| cands.get(i).cloned()).take(2).collect())
}

// ------------------------------------------------------------------ tidy

static KEEP: LazyLock<regex::Regex> = LazyLock::new(|| {
    // Chips, [[links]], links, inline code, URLs: never sent to be "corrected".
    regex::Regex::new(r"\[[^\]\n]*\]\([^)\s]*\)|\[\[[^\]\n]*\]\]|`[^`\n]*`|https?://\S+|#[\w-]+|\b[A-Z][A-Z0-9]{1,9}-\d+\b").unwrap()
});

/// Text with what must not change swapped for numbered markers, and the originals.
fn shield(md: &str) -> (String, Vec<String>) {
    let mut kept = vec![];
    let mut out = String::new();
    let mut in_code = false;
    for (i, line) in md.split('\n').enumerate() {
        if i > 0 {
            out.push('\n');
        }
        // Code blocks are kept whole.
        if line.trim_start().starts_with("```") || in_code {
            if line.trim_start().starts_with("```") {
                in_code = !in_code;
            }
            out.push_str(&format!("⟦{}⟧", kept.len()));
            kept.push(line.to_string());
            continue;
        }
        let mut last = 0;
        for m in KEEP.find_iter(line) {
            out.push_str(&line[last..m.start()]);
            out.push_str(&format!("⟦{}⟧", kept.len()));
            kept.push(m.as_str().to_string());
            last = m.end();
        }
        out.push_str(&line[last..]);
    }
    (out, kept)
}

fn unshield(text: &str, kept: &[String]) -> Option<String> {
    let mut out = text.to_string();
    for (i, k) in kept.iter().enumerate() {
        let mark = format!("⟦{i}⟧");
        if out.matches(&mark).count() != 1 {
            return None;
        }
        out = out.replacen(&mark, k, 1);
    }
    Some(out)
}

/// Spelling, grammar and punctuation fixed; nothing else. Errors rather than
/// return a version that lost a link, chip or line.
pub async fn tidy(app: &App, md: &str) -> Result<String> {
    if md.trim().is_empty() {
        return Ok(md.to_string());
    }
    if !check(app).await.ok {
        crate::bail!("Tidy needs the Gardener: set up the Gardener in the Almanac and try again.");
    }
    let (shielded, kept) = shield(md);
    let prompt = format!(
        "Fix spelling, grammar and punctuation in this Markdown. Change nothing else: keep every word choice, abbreviation, line break, list mark, \
         heading and the order of everything. Keep markers like ⟦3⟧ exactly where they are. Don't add or remove sentences. \
         If nothing needs fixing, return it unchanged.\n<<<\n{shielded}\n>>>"
    );
    let schema = serde_json::json!({ "type": "object", "properties": { "text": { "type": "string" } }, "required": ["text"] });
    let a = app.almanac();
    let v = ollama(app).chat_json(a.model(crate::almanac::Task::Quick), "You are a careful copy editor. You fix mistakes and never rewrite.", &prompt, schema).await?;
    let fixed = v["text"].as_str().unwrap_or("").trim_matches('\n').to_string();
    let Some(out) = unshield(&fixed, &kept) else {
        crate::bail!("Tidy lost part of the note (a link or chip), so nothing was changed. Try a smaller selection.");
    };
    // Same shape: as many lines, give or take a trailing blank one.
    if out.trim_end().lines().count() != md.trim_end().lines().count() {
        crate::bail!("Tidy changed the note's lines, so nothing was changed. Try a smaller selection.");
    }
    // Keep the original's trailing whitespace.
    let trail = &md[md.trim_end().len()..];
    Ok(format!("{}{trail}", out.trim_end()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn shields_links_and_chips() {
        let md = "Ask [@Sam Lee](person:sam) abuot [[Q1 plan]] and PLAT-12 #hiring\n```\nlet teh = 1;\n```";
        let (s, kept) = shield(md);
        assert!(!s.contains("[@Sam"));
        assert!(!s.contains("teh"));
        assert!(s.contains("abuot"));
        assert_eq!(unshield(&s.replace("abuot", "about"), &kept).unwrap(), md.replace("abuot", "about"));
        // A lost marker is refused.
        assert!(unshield(&s.replace("⟦0⟧", ""), &kept).is_none());
    }

    #[test]
    fn recalls_what_notes_said_about_someone() {
        let now = chrono::Utc::now().to_rfc3339();
        let here = Seed { id: "a".into(), title: "Lunch planning".into(), body: "Team lunch Friday, ask [@Sam Lee](person:sam)".into(), updated: now.clone(), ..Default::default() };
        let old = Seed { id: "b".into(), title: "Sam 1:1".into(), body: "- Sam hates burritos, prefers tacos\n- Sam is out next week".into(), updated: now, ..Default::default() };
        let got = candidates(&here, &here.body, &[old], &HashSet::new());
        assert_eq!(got[0].text, "Sam hates burritos, prefers tacos");
        assert_eq!(got[0].about, "@Sam Lee");
        assert_eq!(got[0].seed_id, "b");
    }
}
