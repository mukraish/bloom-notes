//! Obsidian-style links between notes: `[[Title]]` wikilinks, backlinks,
//! unlinked mentions, links that follow a rename, and one note per title.
//!
//! Links are plain text in the Markdown (`[[Q1 Priorities]]`,
//! `[[Q1 Priorities|the plan]]`, `[[Q1 Priorities#Risks]]`), so the garden
//! still opens as an Obsidian vault.

use crate::model::Seed;
use crate::text;
use regex::Regex;
use serde::Serialize;
use std::sync::LazyLock;

static WIKILINK: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\[\[([^\[\]\n|#]+)(#[^\[\]\n|]*)?(\|[^\[\]\n]*)?\]\]").expect("wikilink pattern"));

/// The notes a body links to, by title, in order, without repeats.
pub fn wikilinks(body: &str) -> Vec<String> {
    let mut out: Vec<String> = vec![];
    for c in WIKILINK.captures_iter(body) {
        let t = c[1].trim().to_string();
        if !t.is_empty() && !out.iter().any(|o| same(o, &t)) {
            out.push(t);
        }
    }
    out
}

/// Titles match ignoring case and surrounding space.
pub fn same(a: &str, b: &str) -> bool {
    a.trim().to_lowercase() == b.trim().to_lowercase()
}

/// The note a link points at.
pub fn resolve<'a>(target: &str, seeds: &'a [Seed]) -> Option<&'a Seed> {
    seeds.iter().find(|s| same(&s.title, target)).or_else(|| seeds.iter().find(|s| s.id == target))
}

#[derive(Debug, Clone, Serialize)]
pub struct Mention {
    pub id: String,
    pub title: String,
    /// The line it's mentioned on, as plain text.
    pub snippet: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct OutLink {
    pub title: String,
    /// `None` when no note has that title yet: clicking it plants one.
    pub id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Default)]
pub struct Backlinks {
    /// Notes that link here with `[[…]]`.
    pub linked: Vec<Mention>,
    /// Notes that name this one in plain text, without a link.
    pub unlinked: Vec<Mention>,
    /// What this note links to.
    pub outgoing: Vec<OutLink>,
    /// Other notes with the same title.
    pub same_title: Vec<Mention>,
}

fn snippet(line: &str) -> String {
    let plain = text::plain_inline(line.trim_start_matches(|c: char| c == '-' || c == '*' || c == '#' || c == '>' || c.is_whitespace()));
    if plain.chars().count() > 160 {
        plain.chars().take(159).collect::<String>() + "…"
    } else {
        plain
    }
}

/// A plain-text mention of `title` ("q1 priorities" in a sentence), outside any link.
fn mention_pattern(title: &str) -> Option<Regex> {
    let t = title.trim();
    // Short or generic titles ("Notes", "Plan") would match everywhere.
    if t.chars().count() < 5 || !t.contains(|c: char| c.is_alphabetic()) {
        return None;
    }
    Regex::new(&format!(r"(?i)(^|[^\w\[])({})($|[^\w\]])", regex::escape(t))).ok()
}

pub fn backlinks(seed: &Seed, seeds: &[Seed]) -> Backlinks {
    let mut b = Backlinks::default();
    let pattern = mention_pattern(&seed.title);
    for other in seeds.iter().filter(|o| o.id != seed.id) {
        if same(&other.title, &seed.title) && !seed.title.trim().is_empty() {
            b.same_title.push(Mention { id: other.id.clone(), title: other.title.clone(), snippet: snippet(other.body.lines().find(|l| !l.trim().is_empty()).unwrap_or("")) });
        }
        let linking = other.body.lines().find(|l| WIKILINK.captures_iter(l).any(|c| same(&c[1], &seed.title)));
        if let Some(line) = linking {
            b.linked.push(Mention { id: other.id.clone(), title: other.title.clone(), snippet: snippet(line) });
            continue;
        }
        if let Some(p) = &pattern {
            if let Some(line) = other.body.lines().find(|l| crate::quality::can_mention(l) && p.is_match(&WIKILINK.replace_all(l, " "))) {
                b.unlinked.push(Mention { id: other.id.clone(), title: other.title.clone(), snippet: snippet(line) });
            }
        }
    }
    // Everyday wording and section names aren't references to this note.
    if !b.unlinked.is_empty() {
        let others: Vec<&Seed> = seeds.iter().filter(|o| o.id != seed.id).collect();
        if b.linked.len() + b.unlinked.len() > crate::quality::COMMON_MENTIONS || crate::quality::generic_title(&seed.title, &others) {
            b.unlinked.clear();
        }
    }
    b.outgoing = wikilinks(&seed.body).into_iter().map(|t| OutLink { id: resolve(&t, seeds).map(|s| s.id.clone()), title: t }).collect();
    b
}

/// Turns the first plain mention of `title` into a link; `None` if there's none.
pub fn link_mention(body: &str, title: &str) -> Option<String> {
    let p = mention_pattern(title)?;
    let mut done = false;
    let lines: Vec<String> = body
        .lines()
        .map(|l| {
            if done || WIKILINK.is_match(l) && !p.is_match(&WIKILINK.replace_all(l, " ")) {
                return l.to_string();
            }
            match p.captures(l).filter(|_| crate::quality::can_mention(l)) {
                // Skip a line whose only mention sits inside a link.
                Some(c) if !inside_link(l, c.get(2).map_or(0, |m| m.start())) => {
                    done = true;
                    let m = c.get(2).expect("group 2");
                    format!("{}[[{}]]{}", &l[..m.start()], if m.as_str() == title.trim() { m.as_str().to_string() } else { format!("{}|{}", title.trim(), m.as_str()) }, &l[m.end()..])
                }
                _ => l.to_string(),
            }
        })
        .collect();
    done.then(|| lines.join("\n") + if body.ends_with('\n') { "\n" } else { "" })
}

fn inside_link(line: &str, at: usize) -> bool {
    WIKILINK.find_iter(line).any(|m| m.start() <= at && at < m.end())
}

/// Rewrites links to `old` so they point at `new`, keeping any #heading and
/// |alias. `None` when nothing changed.
pub fn rename(body: &str, old: &str, new: &str) -> Option<String> {
    let mut changed = false;
    let out = WIKILINK.replace_all(body, |c: &regex::Captures| {
        if same(&c[1], old) {
            changed = true;
            format!("[[{}{}{}]]", new.trim(), c.get(2).map_or("", |m| m.as_str()), c.get(3).map_or("", |m| m.as_str()))
        } else {
            c[0].to_string()
        }
    });
    changed.then(|| out.into_owned())
}

/// A title no other note has. When `title` is taken, it gains what sets this
/// note apart: its meeting, the first person in it, or the day it was written,
/// so "Q1 Priorities" becomes "Q1 Priorities · Sarah 1:1".
pub fn unique_title(title: &str, seed: &Seed, seeds: &[Seed]) -> String {
    let taken = |t: &str| seeds.iter().any(|o| o.id != seed.id && same(&o.title, t));
    if !taken(title) {
        return title.to_string();
    }
    let mut tries: Vec<String> = vec![];
    if let Some(e) = &seed.soil.event {
        tries.push(e.title.clone());
    }
    // A bold opening like "**Sarah 1:1** · Q1 priorities" usually names the meeting.
    if let Some(first) = seed.body.lines().find(|l| !l.trim().is_empty()) {
        if let Some(bold) = first.trim().strip_prefix("**").and_then(|r| r.split("**").next()) {
            tries.push(text::plain_inline(bold));
        }
    }
    tries.extend(seed.soil.people.iter().take(1).map(|p| p.name.clone()));
    tries.push(day(&seed.created));
    for extra in tries.into_iter().map(|e| e.trim().to_string()).filter(|e| !e.is_empty() && !title.to_lowercase().contains(&e.to_lowercase())) {
        let t = format!("{title} · {extra}");
        if !taken(&t) {
            return t;
        }
    }
    (2..).map(|n| format!("{title} ({n})")).find(|t| !taken(t)).expect("some number is free")
}

/// "2026-12-16T…" → "Dec 16".
fn day(ts: &str) -> String {
    chrono::DateTime::parse_from_rfc3339(ts).map(|t| t.format("%b %-d").to_string()).unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn seed(id: &str, title: &str, body: &str) -> Seed {
        Seed { id: id.into(), title: title.into(), body: body.into(), created: "2026-12-16T10:00:00Z".into(), ..Default::default() }
    }

    #[test]
    fn finds_links_backlinks_and_mentions() {
        assert_eq!(wikilinks("see [[Q1 Plan]], [[q1 plan|it]] and [[Hiring#Loop]]"), vec!["Q1 Plan", "Hiring"]);
        let plan = seed("a", "Q1 Plan", "- [[Hiring]] first\n- [[Budget]]");
        let seeds = vec![
            plan.clone(),
            seed("b", "Hiring", "Ties into the [[Q1 Plan|plan]]."),
            seed("c", "Standup", "Talked about the q1 plan again"),
            seed("d", "Other", "nothing here"),
        ];
        let b = backlinks(&plan, &seeds);
        assert_eq!(b.linked.iter().map(|m| m.id.as_str()).collect::<Vec<_>>(), vec!["b"]);
        assert_eq!(b.unlinked.iter().map(|m| m.id.as_str()).collect::<Vec<_>>(), vec!["c"]);
        assert_eq!(b.outgoing.iter().map(|o| (o.title.as_str(), o.id.is_some())).collect::<Vec<_>>(), vec![("Hiring", true), ("Budget", false)]);
    }

    #[test]
    fn links_follow_renames_and_mentions_become_links() {
        assert_eq!(rename("a [[Q1 Plan#Risks|risks]] b [[Other]]", "q1 plan", "Q1 Roadmap").as_deref(), Some("a [[Q1 Roadmap#Risks|risks]] b [[Other]]"));
        assert_eq!(rename("[[Other]]", "Q1 Plan", "X"), None);
        assert_eq!(link_mention("Talked about the q1 plan again", "Q1 Plan").as_deref(), Some("Talked about the [[Q1 Plan|q1 plan]] again"));
        assert_eq!(link_mention("Already [[Q1 Plan]]", "Q1 Plan"), None);
    }

    #[test]
    fn titles_stay_unique() {
        let a = seed("a", "Q1 Priorities", "x");
        let b = seed("b", "Q1 Priorities", "**Sarah 1:1** · Q1 priorities\n- migration");
        let c = seed("c", "Q1 Priorities", "- wins");
        let seeds = vec![a.clone(), b.clone(), c.clone()];
        assert_eq!(unique_title("Q1 Priorities", &b, &seeds), "Q1 Priorities · Sarah 1:1");
        assert_eq!(unique_title("Q1 Priorities", &c, &seeds), "Q1 Priorities · Dec 16");
        assert_eq!(unique_title("Hiring", &c, &seeds), "Hiring");
    }
}
