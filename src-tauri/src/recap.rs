//! The numbers behind the recap page ("Your garden so far"): one dated row per
//! seed, per bloom, per day of activity and per piece of the Gardener's work,
//! so the page can add them up for whichever months you pick.

use crate::model::{Seed, TITLE_GARDENER};
use crate::text;
use regex::Regex;
use serde::Serialize;
use std::sync::LazyLock;

static WORD: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"[\p{L}\p{N}][\p{L}\p{N}'’\-]*").unwrap());
static PERSON: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\[@([^\]]+)\]\(person:").unwrap());
static JIRA: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\(jira:[A-Z][A-Z0-9]{1,9}-\d+\)").unwrap());
static DATE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\]\(date:\d{4}-\d{2}-\d{2}").unwrap());
static URL: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"https?://[^\s)>\]]+").unwrap());
static IMAGE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"!\[[^\]]*\]\(").unwrap());
static WIKILINK: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\[\[[^\]]+\]\]").unwrap());

/// One seed, reduced to what the recap counts.
#[derive(Debug, Clone, Serialize, Default, PartialEq)]
pub struct RecapSeed {
    /// When it was planted: local "YYYY-MM-DDTHH" (the hour shows when you write).
    pub created: String,
    pub title: String,
    pub bed: Option<String>,
    pub words: usize,
    pub chars: usize,
    pub sprouts: usize,
    /// People named with @ chips, by name.
    pub people: Vec<String>,
    pub jira: usize,
    pub confluence: usize,
    pub dates: usize,
    pub links: usize,
    pub note_links: usize,
    pub images: usize,
    pub diagrams: usize,
    pub charts: usize,
    pub meeting: bool,
    pub tags: Vec<String>,
    /// The Gardener's work on it.
    pub named_by_gardener: bool,
    pub related_found: usize,
    pub sprouts_suggested: usize,
    pub composted: bool,
    pub harvest: bool,
    pub practice: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct RecapDay {
    pub day: String,
    pub visits: f32,
    pub searches: f32,
    pub active_mins: f32,
}

#[derive(Debug, Clone, Serialize)]
pub struct WorkEntry {
    pub day: String,
    pub kind: String,
    pub amount: f32,
}

#[derive(Debug, Clone, Serialize)]
pub struct Connection {
    pub name: String,
    pub connected: bool,
    /// What it's for, or how to connect it.
    pub hint: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct RecapData {
    pub seeds: Vec<RecapSeed>,
    /// Days sprouts bloomed on.
    pub blooms: Vec<String>,
    pub open_sprouts: usize,
    pub activity: Vec<RecapDay>,
    /// What the Gardener did, logged as it works (since this version).
    pub work: Vec<WorkEntry>,
    /// Summaries the Gardener keeps for fields and beds, by day written.
    pub summaries: Vec<String>,
    pub connections: Vec<Connection>,
    /// Who the Gardener writes with, e.g. "Claude (claude-opus-5-5)".
    pub gardener: String,
}

/// A local "YYYY-MM-DDTHH" for an RFC 3339 time.
fn local_hour(ts: &str) -> String {
    chrono::DateTime::parse_from_rfc3339(ts)
        .map(|t| t.with_timezone(&chrono::Local).format("%Y-%m-%dT%H").to_string())
        .unwrap_or_else(|_| ts.chars().take(13).collect())
}

pub fn seed(s: &Seed, harvest: bool) -> RecapSeed {
    let body = &s.body;
    let plain = text::plain_text(body);
    let mut people: Vec<String> = PERSON.captures_iter(body).map(|c| c[1].trim().to_string()).collect();
    people.sort();
    people.dedup();
    let fences = |lang: &str| body.lines().filter(|l| l.trim_start().starts_with(&format!("```{lang}"))).count();
    let urls: Vec<&str> = URL.find_iter(body).map(|m| m.as_str()).collect();
    let confluence_urls = urls.iter().filter(|u| u.contains("atlassian.net/wiki") || u.contains("confluence")).count();
    RecapSeed {
        created: local_hour(&s.created),
        title: s.title.clone(),
        bed: s.bed.clone(),
        words: WORD.find_iter(&plain).count(),
        chars: plain.chars().filter(|c| !c.is_whitespace()).count(),
        sprouts: text::sprouts(&s.id, &s.title, None, body).len(),
        people,
        jira: JIRA.find_iter(body).count().max(s.soil.jira.len()),
        confluence: confluence_urls.max(s.soil.confluence.len()),
        dates: DATE.find_iter(body).count(),
        links: urls.len(),
        note_links: WIKILINK.find_iter(body).count(),
        images: IMAGE.find_iter(body).count(),
        diagrams: fences("mermaid"),
        charts: fences("chart"),
        meeting: s.soil.event.is_some(),
        tags: s.markers.iter().filter(|m| m.as_str() != crate::health::DUPLICATE_MARKER).cloned().collect(),
        named_by_gardener: s.title_from.as_deref() == Some(TITLE_GARDENER),
        related_found: s.vines.len(),
        sprouts_suggested: s.suggested_sprouts.len(),
        composted: s.composted,
        harvest,
        practice: s.practice,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn counts_what_a_seed_holds() {
        let s = Seed {
            id: "a".into(),
            title: "Sync".into(),
            created: "2026-12-01T15:30:00Z".into(),
            updated: "2026-12-01T15:30:00Z".into(),
            title_from: Some(TITLE_GARDENER.into()),
            markers: vec!["auth".into()],
            body: "Met [@Ana Ruiz](person:ana) about [DINF-1](jira:DINF-1) by [Dec 19](date:2026-12-19).\n- [ ] ship it\n- [x] plan\n![x](attachments/a.png)\n```mermaid\nflowchart TD\n```\nSee https://acme.atlassian.net/wiki/x and [[Other note]]".into(),
            ..Default::default()
        };
        let r = seed(&s, false);
        assert_eq!((r.sprouts, r.jira, r.dates, r.images, r.diagrams, r.confluence, r.note_links), (2, 1, 1, 1, 1, 1, 1));
        assert_eq!(r.people, vec!["Ana Ruiz"]);
        assert!(r.named_by_gardener && r.words > 8 && r.created.len() == 13);
    }
}
