//! Reading meaning out of a seed's Markdown: sprouts, chips, plain text.

use crate::model::{ConfluencePage, Person, Sprout};
use regex::Regex;
use sha2::{Digest, Sha256};
use std::sync::LazyLock;

static SPROUT: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^(\s*[-*+] \[)( |x|X)(\] )(.*)$").unwrap());
static DATE_CHIP: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\]\(date:(\d{4}-\d{2}-\d{2})\)").unwrap());
static CHIP_LINK: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\[([^\]]*)\]\((?:person|bed|jira|date|theme):[^)]*\)").unwrap());
static THEME_CHIP: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\[#[^\]]*\]\(theme:([^)]+)\)").unwrap());
static HASHTAG: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?:^|[\s(,;])#([A-Za-z][\w\-]{1,40})").unwrap());
static JIRA_CHIP: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\(jira:([A-Z][A-Z0-9]{1,9}-\d+)\)").unwrap());
static PERSON_CHIP: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\[@([^\]]+)\]\(person:([^)]*)\)").unwrap());
static BED_CHIP: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\[#[^\]]*\]\(bed:([^)]+)\)").unwrap());
static LINK: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\[([^\]]*)\]\((https?://[^)\s]+)\)").unwrap());
/// Obsidian Tasks' done date: "✅ 2026-12-18".
static DONE_STAMP: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\s*✅\s*(\d{4}-\d{2}-\d{2})").unwrap());
static BARE_URL: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"https?://[^\s)>\]]+").unwrap());

pub fn slugify(text: &str) -> String {
    let mut out = String::new();
    let mut dash = false;
    for c in text.to_lowercase().chars() {
        if c.is_ascii_alphanumeric() {
            out.push(c);
            dash = false;
        } else if !dash && !out.is_empty() {
            out.push('-');
            dash = true;
        }
    }
    let trimmed = out.trim_end_matches('-');
    trimmed.chars().take(60).collect::<String>().trim_end_matches('-').to_string()
}

pub fn titleize(slug: &str) -> String {
    slug.split('-')
        .filter(|w| !w.is_empty())
        .map(|w| {
            let mut c = w.chars();
            match c.next() {
                Some(f) => f.to_uppercase().collect::<String>() + c.as_str(),
                None => String::new(),
            }
        })
        .collect::<Vec<_>>()
        .join(" ")
}

/// Every `- [ ]` / `- [x]` line in the body. `line` is the 0-based line number.
pub fn sprouts(seed_id: &str, seed_title: &str, bed: Option<&str>, body: &str) -> Vec<Sprout> {
    body.lines()
        .enumerate()
        .filter_map(|(i, line)| {
            let c = SPROUT.captures(line)?;
            let stamped = c.get(4)?.as_str();
            let done_on = DONE_STAMP.captures(stamped).map(|d| d[1].to_string());
            let raw = &*DONE_STAMP.replace_all(stamped, "");
            Some(Sprout {
                seed_id: seed_id.to_string(),
                seed_title: seed_title.to_string(),
                bed: bed.map(str::to_string),
                line: i,
                text: plain_inline(raw),
                done: c.get(2)?.as_str() != " ",
                due: DATE_CHIP.captures(raw).map(|d| d[1].to_string()),
                done_on,
            })
        })
        .collect()
}

/// Ticks or unticks the sprout on `line`. Returns false if that line isn't a sprout.
pub fn set_sprout(body: &str, line: usize, done: bool) -> Option<String> {
    let mut lines: Vec<String> = body.split('\n').map(str::to_string).collect();
    let target = lines.get(line)?;
    let c = SPROUT.captures(target)?;
    let replaced = format!("{}{}{}{}", &c[1], if done { "x" } else { " " }, &c[3], &c[4]);
    lines[line] = replaced;
    Some(lines.join("\n"))
}

/// Markdown inline text with chips reduced to their labels and marks removed.
pub fn plain_inline(md: &str) -> String {
    let s = CHIP_LINK.replace_all(md, "$1");
    let s = LINK.replace_all(&s, "$1");
    s.replace(['*', '`', '~'], "").replace("\\_", "_").replace('\\', "").trim().to_string()
}

/// The whole body as readable plain text, for search snippets and prompts.
pub fn plain_text(md: &str) -> String {
    md.lines()
        .map(|l| {
            let l = l.trim_start_matches(|c: char| c == '#' || c == '>' || c.is_whitespace());
            let l = SPROUT.replace(l, "$4");
            let l = l.strip_prefix("- ").or_else(|| l.strip_prefix("* ")).unwrap_or(&l).to_string();
            plain_inline(&l)
        })
        .filter(|l| !l.is_empty() && l != "---" && !l.starts_with("```"))
        .collect::<Vec<_>>()
        .join(" ")
}

pub fn snippet(md: &str, max: usize) -> String {
    let p = plain_text(md);
    if p.chars().count() <= max {
        p
    } else {
        p.chars().take(max).collect::<String>() + "…"
    }
}

pub fn jira_keys(md: &str) -> Vec<String> {
    let mut keys: Vec<String> = JIRA_CHIP.captures_iter(md).map(|c| c[1].to_string()).collect();
    keys.dedup();
    let mut seen = std::collections::HashSet::new();
    keys.retain(|k| seen.insert(k.clone()));
    keys
}

pub fn people(md: &str) -> Vec<Person> {
    let mut seen = std::collections::HashSet::new();
    PERSON_CHIP
        .captures_iter(md)
        .filter(|c| seen.insert(c[2].to_string()))
        .map(|c| {
            let id = c[2].to_string();
            Person {
                name: c[1].to_string(),
                email: if id.contains('@') { Some(id) } else { None },
                source: Some("note".into()),
            }
        })
        .collect()
}

/// The note with every chip taken out (for finding plain @mentions and #tags).
pub fn strip_chips(md: &str) -> String {
    CHIP_LINK.replace_all(md, "").into_owned()
}

/// The #themes a note names: theme chips and plain #tags, as slugs.
pub fn themes(md: &str) -> Vec<String> {
    let mut out: Vec<String> = THEME_CHIP.captures_iter(md).map(|c| c[1].to_string()).collect();
    let plain = strip_chips(md);
    let mut in_code = false;
    for line in plain.lines() {
        if line.trim_start().starts_with("```") {
            in_code = !in_code;
        }
        if in_code {
            continue;
        }
        // Not a color like #fff or #a1b2c3.
        // (Words like #bad or #add are kept: only 3-letter codes with a digit or one repeated letter count.)
        let is_hex = |t: &str| {
            t.chars().all(|c| c.is_ascii_hexdigit())
                && (t.len() == 6 || (t.len() == 3 && (t.chars().any(|c| c.is_ascii_digit()) || t.chars().all(|c| c == t.chars().next().unwrap()))))
        };
        out.extend(HASHTAG.captures_iter(line).filter(|c| !is_hex(&c[1])).map(|c| slugify(&c[1])));
    }
    let mut seen = std::collections::HashSet::new();
    out.retain(|t| !t.is_empty() && seen.insert(t.clone()));
    out
}

pub fn bed_refs(md: &str) -> Vec<String> {
    let mut seen = std::collections::HashSet::new();
    BED_CHIP.captures_iter(md).map(|c| c[1].to_string()).filter(|b| seen.insert(b.clone())).collect()
}

pub fn is_confluence_url(url: &str) -> bool {
    url.contains("/wiki/") && (url.contains("/pages/") || url.contains("pageId="))
}

/// Confluence pages linked from the body, titled by their link text.
pub fn confluence_links(md: &str) -> Vec<ConfluencePage> {
    let mut out: Vec<ConfluencePage> = Vec::new();
    for c in LINK.captures_iter(md) {
        let url = c[2].to_string();
        if is_confluence_url(&url) && !out.iter().any(|p| p.url == url) {
            let title = c[1].trim_start_matches("📄").trim().to_string();
            out.push(ConfluencePage { title: if title.is_empty() { title_from_confluence_url(&url) } else { title }, url });
        }
    }
    for m in BARE_URL.find_iter(md) {
        let url = m.as_str().to_string();
        if is_confluence_url(&url) && !out.iter().any(|p| p.url == url) {
            out.push(ConfluencePage { title: title_from_confluence_url(&url), url });
        }
    }
    out
}

/// `.../pages/123/Team+Offsite+Plan` -> "Team Offsite Plan".
pub fn title_from_confluence_url(url: &str) -> String {
    let path = url.split(['?', '#']).next().unwrap_or(url);
    let mut parts = path.rsplit('/');
    let last = parts.next().unwrap_or("");
    if !last.is_empty() && !last.chars().all(|c| c.is_ascii_digit()) {
        let decoded = url::form_urlencoded::parse(format!("x={last}").as_bytes())
            .next()
            .map(|(_, v)| v.to_string())
            .unwrap_or_else(|| last.to_string());
        return decoded.replace(['+', '-'], " ");
    }
    "Confluence page".into()
}

pub fn confluence_page_id(url: &str) -> Option<String> {
    static ID: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?:/pages/|pageId=)(\d+)").unwrap());
    ID.captures(url).map(|c| c[1].to_string())
}

/// A word or two saying what a note is, from its title (or first line),
/// until the Gardener writes a better one.
pub fn short_label(title: &str, body: &str) -> String {
    const SKIP: &[&str] = &[
        "a", "an", "the", "and", "or", "of", "for", "to", "in", "on", "with", "w", "re", "my", "our", "about", "notes", "note", "idea", "random", "quick", "draft",
        "weekly", "1", "1:1", "meeting", "sync", "call", "chat", "is", "it", "this", "that", "what", "if", "we", "i",
    ];
    let source = if title.trim().is_empty() { plain_text(body) } else { title.to_string() };
    let words: Vec<String> = source
        .split(|c: char| c.is_whitespace() || matches!(c, '/' | '·' | ':' | '-' | '+' | ',' | '(' | ')' | '&'))
        .map(|w| w.trim_matches(|c: char| !c.is_alphanumeric()).to_string())
        .filter(|w| !w.is_empty() && !SKIP.contains(&w.to_lowercase().as_str()) && !w.chars().all(|c| c.is_ascii_digit()))
        .take(2)
        .collect();
    let mut out = words.join(" ");
    if out.chars().count() > 16 {
        out = words.first().cloned().unwrap_or_default();
    }
    let out: String = out.chars().take(16).collect();
    let mut c = out.chars();
    match c.next() {
        Some(f) => f.to_uppercase().collect::<String>() + c.as_str(),
        None => "Note".into(),
    }
}

pub fn content_hash(s: &str) -> String {
    let digest = Sha256::digest(s.as_bytes());
    digest.iter().take(12).map(|b| format!("{b:02x}")).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    const BODY: &str = "## Hiring\n\n- Ask [@Sarah Chen](person:sarah@example.com) about [PLAT-12](jira:PLAT-12)\n- [ ] Send the **doc** by [Dec 19, 2026](date:2026-12-19)\n  - [x] Draft it\n\nSee [📄 Offsite plan](https://acme.atlassian.net/wiki/spaces/ENG/pages/42/Offsite+Plan) and [#q1-planning](bed:q1-planning)\n";

    #[test]
    fn finds_sprouts_with_due_dates() {
        let s = sprouts("id", "t", None, BODY);
        assert_eq!(s.len(), 2);
        assert_eq!(s[0].text, "Send the doc by Dec 19, 2026");
        assert_eq!(s[0].due.as_deref(), Some("2026-12-19"));
        assert!(!s[0].done);
        assert!(s[1].done);
        assert_eq!(s[1].line, 4);
    }

    #[test]
    fn ticks_a_sprout() {
        let body = set_sprout(BODY, 3, true).unwrap();
        assert!(body.contains("- [x] Send the **doc**"));
        assert!(set_sprout(BODY, 0, true).is_none());
    }

    #[test]
    fn extracts_chips() {
        assert_eq!(jira_keys(BODY), vec!["PLAT-12"]);
        assert_eq!(people(BODY)[0].email.as_deref(), Some("sarah@example.com"));
        assert_eq!(bed_refs(BODY), vec!["q1-planning"]);
        let pages = confluence_links(BODY);
        assert_eq!(pages.len(), 1);
        assert_eq!(pages[0].title, "Offsite plan");
        assert_eq!(confluence_page_id(&pages[0].url).as_deref(), Some("42"));
        assert_eq!(title_from_confluence_url(&pages[0].url), "Offsite Plan");
    }

    #[test]
    fn plain_text_reads_naturally() {
        let p = plain_text(BODY);
        assert!(p.starts_with("Hiring Ask @Sarah Chen about PLAT-12"), "{p}");
    }

    #[test]
    fn labels_notes_in_a_word_or_two() {
        assert_eq!(short_label("1:1 with Sarah: hiring + migration", ""), "Sarah hiring");
        assert_eq!(short_label("Random idea: weekly demo day", ""), "Demo day");
        assert_eq!(short_label("", "token svc still blocked"), "Token svc");
        assert_eq!(short_label("Architecture notes (everything)", ""), "Architecture");
    }

    #[test]
    fn finds_themes() {
        let md = "# Heading\n- cut costs [#Cost savings](theme:cost-savings) #hiring and #Q1\n```\n#not-this\n```\ncolor: #fff";
        assert_eq!(themes(md), vec!["cost-savings", "hiring", "q1"]);
    }

    #[test]
    fn slugs() {
        assert_eq!(slugify("1:1 · Sarah Chen!"), "1-1-sarah-chen");
        assert_eq!(slugify("  Q1 Planning  "), "q1-planning");
        assert_eq!(titleize("q1-planning"), "Q1 Planning");
    }
}
