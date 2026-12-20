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

/// Like [`slugify`], without its length limit: every word of a text, dash-separated.
pub fn slugify_all(text: &str) -> String {
    text.to_lowercase().split(|c: char| !c.is_alphanumeric()).filter(|w| !w.is_empty()).collect::<Vec<_>>().join("-")
}

/// A deadline written out: "by Dec 28", "due January 5th". Weekdays aren't
/// read here, since which Wednesday depends on when it was written (the
/// editor turns those into date chips as you type).
pub fn plain_due(line: &str, today: chrono::NaiveDate) -> Option<String> {
    use chrono::Datelike;
    static DUE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)\b(?:by|before|due|until)\s+(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(\d{1,2})(?:st|nd|rd|th)?\b(?:,?\s+(\d{4}))?").unwrap());
    let c = DUE.captures(line)?;
    let month = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"].iter().position(|m| c[1].eq_ignore_ascii_case(m))? as u32 + 1;
    let day: u32 = c[2].parse().ok()?;
    if let Some(y) = c.get(3).and_then(|y| y.as_str().parse().ok()) {
        return Some(chrono::NaiveDate::from_ymd_opt(y, month, day)?.format("%Y-%m-%d").to_string());
    }
    // The nearest one: in December, "Jan 5" is next month.
    (today.year() - 1..=today.year() + 1)
        .filter_map(|y| chrono::NaiveDate::from_ymd_opt(y, month, day))
        .min_by_key(|d| (*d - today).num_days().abs())
        .map(|d| d.format("%Y-%m-%d").to_string())
}

/// A line's sentences: notes typed as one paragraph say several things in a
/// line, each with its own person and day. Quick notes are often all lowercase.
pub fn sentences(line: &str) -> Vec<&str> {
    static END: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"([\p{L}\p{N})%'’]+)[.!?]+\s+(?:[\p{L}\[@])").unwrap());
    let mut out = vec![];
    let mut from = 0;
    for m in END.captures_iter(line) {
        let (word, all) = (m.get(1).unwrap(), m.get(0).unwrap());
        // "vs. Tom", "Dr. Lee", "1. First" don't end a sentence.
        if word.as_str().chars().count() < 3 && !line[..word.start()].trim().contains(' ') || (word.len() == 1 && word.as_str().chars().all(char::is_alphabetic)) || matches!(word.as_str().to_lowercase().as_str(), "vs" | "dr" | "mr" | "ms" | "mrs" | "eg" | "ie" | "e" | "etc" | "no" | "approx" | "dept" | "est" | "inc" | "ltd" | "max" | "min" | "st" | "ave" | "jr" | "sr") {
            continue;
        }
        let next = all.end() - line[..all.end()].chars().next_back().map_or(0, char::len_utf8);
        out.push(line[from..next].trim_end());
        from = next;
    }
    out.push(&line[from..]);
    out.into_iter().filter(|s| !s.trim().is_empty()).collect()
}

/// "by Friday" → "by Friday (Dec 25)", counted from the day it was written:
/// models get this wrong when they work it out themselves.
pub fn with_dates(body: &str, written: &str) -> String {
    use chrono::Datelike;
    static DAY: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)\b(every |each |last |since |on the |next )?((mon|tues|wednes|thurs|fri|satur|sun)day)\b(,? \(?(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec|\d))?").unwrap());
    let Ok(from) = chrono::DateTime::parse_from_rfc3339(written).map(|t| t.with_timezone(&chrono::Local).date_naive()) else { return body.to_string() };
    DAY.replace_all(body, |c: &regex::Captures| {
        let at = ["mon", "tues", "wednes", "thurs", "fri", "satur", "sun"].iter().position(|d| *d == c[3].to_lowercase()).unwrap_or(0) as i64;
        if c.get(1).is_some() || c.get(4).is_some() {
            return c[0].to_string();
        }
        let ahead = (at - from.weekday().num_days_from_monday() as i64 - 1).rem_euclid(7) + 1;
        format!("{} ({})", &c[0], (from + chrono::Duration::days(ahead)).format("%b %-d"))
    })
    .into_owned()
}

/// The day a line names, for something written on `from`: "by Wednesday",
/// "Monday", "tomorrow", "by Dec 21". Of two days ("Dec 22 to Jan 4"), none.
pub fn day_in(line: &str, from: chrono::NaiveDate) -> Option<String> {
    use chrono::Datelike;
    static DAY: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)\b(today|tonight|tomorrow|(?:mon|tues|wednes|thurs|fri|satur|sun)day|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.? \d{1,2})\b").unwrap());
    let found: Vec<String> = DAY.find_iter(line).map(|m| m.as_str().to_lowercase()).collect();
    let [d] = found.as_slice() else { return None };
    let ahead = match d.as_str() {
        "today" | "tonight" => 0,
        "tomorrow" => 1,
        d => match ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"].iter().position(|x| *x == d) {
            Some(i) => (i as i64 - from.weekday().num_days_from_monday() as i64 - 1).rem_euclid(7) + 1,
            None => return plain_due(&format!("by {d}"), from),
        },
    };
    Some((from + chrono::Duration::days(ahead)).format("%Y-%m-%d").to_string())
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
                due: DATE_CHIP.captures(raw).map(|d| d[1].to_string()).or_else(|| plain_due(raw, chrono::Local::now().date_naive())),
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

    #[test]
    fn hashes_stay_the_same_across_library_updates() {
        // SHA-256 of "abc": stored hashes and locked file names depend on it.
        assert_eq!(content_hash("abc"), "ba7816bf8f01cfea414140de");
    }

    #[test]
    fn weekdays_get_their_dates() {
        let on = "2026-12-19T12:00:00-08:00";
        assert_eq!(with_dates("I owe Marta a summary by Friday. Hugo by Tuesday", on), "I owe Marta a summary by Friday (Dec 25). Hugo by Tuesday (Dec 22)");
        assert_eq!(with_dates("Every Friday we meet; last Monday was odd; Friday, Dec 25", on), "Every Friday we meet; last Monday was odd; Friday, Dec 25");
    }

    #[test]
    fn lowercase_notes_have_sentences_too() {
        assert_eq!(sentences("we get the keys march 2. jo is sorting the movers. i need quotes by friday"), vec!["we get the keys march 2.", "jo is sorting the movers.", "i need quotes by friday"]);
        assert_eq!(sentences("approx. ten desks, e.g. the oak ones"), vec!["approx. ten desks, e.g. the oak ones"]);
    }

    #[test]
    fn splits_a_paragraph_into_sentences() {
        assert_eq!(
            sentences("- We kept one cluster. Who owns the registry? I'd prototype it by Jan 6. Priya will check, e.g. Finance"),
            vec!["- We kept one cluster.", "Who owns the registry?", "I'd prototype it by Jan 6.", "Priya will check, e.g. Finance"]
        );
        assert_eq!(sentences("Us vs. Them, v1.2 and Dr. Lee"), vec!["Us vs. Them, v1.2 and Dr. Lee"]);
        assert_eq!(sentences("1. First thing"), vec!["1. First thing"]);
    }

    #[test]
    fn reads_days_in_plain_words() {
        let sat = chrono::NaiveDate::from_ymd_opt(2026, 12, 19).unwrap();
        let d = |l: &str| day_in(l, sat);
        assert_eq!(d("Tom to write it up by Wednesday").as_deref(), Some("2026-12-23"));
        assert_eq!(d("Dana will call Saturday").as_deref(), Some("2026-12-26"));
        assert_eq!(d("I'll do it tomorrow").as_deref(), Some("2026-12-20"));
        assert_eq!(d("send the notice by Dec 21").as_deref(), Some("2026-12-21"));
        assert_eq!(d("pause Dec 22 to Jan 4"), None);
        assert_eq!(d("no day here"), None);
        assert_eq!(plain_due("Sign by January 5th", sat).as_deref(), Some("2027-01-05"));
        assert_eq!(plain_due("Met on Dec 3", sat), None);
        assert_eq!(sprouts("a", "t", None, "- [ ] Sign by Dec 28, 2031")[0].due.as_deref(), Some("2031-12-28"));
    }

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
