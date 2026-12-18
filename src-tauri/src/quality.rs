//! Is a suggestion worth your time? Everything the Gardener proposes passes
//! through here first. Models over-suggest, and recurring notes look alike, so
//! these checks are strict: a missed suggestion costs less than a wrong one.

use crate::model::Seed;
use crate::text;
use regex::Regex;
use std::collections::HashSet;
use std::sync::LazyLock;

/// A phrase found in more notes than this is everyday wording, not a reference.
pub const COMMON_MENTIONS: usize = 5;
/// Notes untouched this long don't raise new to-dos.
const STALE_DAYS: i64 = 45;

static CHECKBOX: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^\s*(?:[-*+]|\d+\.)\s+\[[ xX]\]").expect("checkbox"));
static BULLET: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^\s*(?:[-*+]|\d+\.|>)\s+").expect("bullet"));
/// Dates and numbers, which are all that tells a series' notes apart.
static DATED: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)\b(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec|january|february|march|april|june|july|august|september|october|november|december|mon|tue|wed|thu|fri|sat|sun|monday|tuesday|wednesday|thursday|friday|saturday|sunday|q[1-4]|week|fy\d+|\d+(st|nd|rd|th)?)\b").expect("dated")
});
/// Words that mean someone said they'd do something.
static COMMITS: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)(^needs?\b|\b(i|we|they|he|she)['’]ll\b|\bwill\b|\bneeds? to\b|\b(have|has|going|agreed|promised|remember|want me|asked me|asked us) to\b|\bmust\b|\bshould\b|\blet['’]s\b|\bdon['’]t forget\b|\bto-?do\b|\bnext steps?\b|\baction items?\b|\bfollow[- ]up\b)").expect("commits")
});
/// A plain line that starts with a verb ("Email Diego the plan") is a to-do too.
static IMPERATIVE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)^(send|email|ask|book|schedule|call|write|draft|update|fix|review|check|ping|share|create|prepare|confirm|finish|order|buy|renew|cancel|submit|reply|talk to|set up|find out|look into|import|sign|add|remove|move|migrate)\b").expect("imperative")
});
static HEDGED: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)\b(if (needed|necessary|required|no|possible)|as needed|only if)\b").expect("hedged"));

/// The words that carry meaning, roughly stemmed.
pub fn words(s: &str) -> HashSet<String> {
    const SKIP: &[&str] = &["the", "and", "for", "with", "from", "that", "this", "into", "about", "our", "your", "their", "are", "was", "will", "have", "has", "its", "out", "any", "all"];
    text::plain_inline(s)
        .to_lowercase()
        .split(|c: char| !c.is_alphanumeric())
        .filter(|w| (w.len() >= 3 || w.chars().any(|c| c.is_ascii_digit())) && !SKIP.contains(w))
        .map(|w| {
            let stem = ["ing", "ed", "es", "s"].iter().find_map(|e| w.strip_suffix(e).filter(|r| r.chars().count() >= 3)).unwrap_or(w);
            stem.trim_end_matches('e').to_string()
        })
        .collect()
}

/// How much of `a` is also in `b`, 0 to 1.
pub fn covered(a: &HashSet<String>, b: &HashSet<String>) -> f32 {
    if a.is_empty() { 0.0 } else { a.intersection(b).count() as f32 / a.len() as f32 }
}

/// A title without its dates and numbers: "Platform staff · Jul 29" → "platform staff".
fn stem(title: &str) -> String {
    let t = DATED.replace_all(title, " ").to_lowercase();
    t.split(|c: char| !c.is_alphanumeric()).filter(|w| !w.is_empty()).collect::<Vec<_>>().join(" ")
}

/// Notes in a series (the same meeting or report, on different dates).
pub fn same_series(a: &Seed, b: &Seed) -> bool {
    let recurring = |s: &Seed| s.soil.event.as_ref().and_then(|e| e.recurring_id.clone());
    if recurring(a).is_some() && recurring(a) == recurring(b) {
        return true;
    }
    let (x, y) = (stem(&a.title), stem(&b.title));
    !x.is_empty() && x == y && DATED.is_match(&a.title) && DATED.is_match(&b.title)
}

/// Whether two notes with close embeddings really say the same thing. A series
/// shares its layout and people, so only a copy counts there; 1:1s never do.
pub fn is_duplicate(a: &Seed, b: &Seed) -> bool {
    if crate::app::App::is_one_on_one(a) || crate::app::App::is_one_on_one(b) {
        return false;
    }
    let (x, y) = (words(&a.body), words(&b.body));
    if x.len().min(y.len()) < 8 {
        return false;
    }
    let shared = x.intersection(&y).count() as f32 / x.union(&y).count() as f32;
    let meeting = a.soil.event.is_some() || b.soil.event.is_some();
    shared >= if meeting || same_series(a, b) { 0.97 } else { 0.8 }
}

/// The heading or bold label a line is, if that's all it is: "## **Their topics**".
fn label(line: &str) -> Option<String> {
    let t = line.trim();
    let is_label = t.starts_with('#') || (t.starts_with("**") && t.trim_end_matches(':').ends_with("**"));
    is_label.then(|| text::plain_inline(t.trim_start_matches('#')).trim_matches(|c: char| c == ':' || c.is_whitespace()).to_lowercase())
}

/// A line where a title could be a real reference, not a section's name or a
/// table cell (a report's tables list where each thing came from).
pub fn can_mention(line: &str) -> bool {
    label(line).is_none() && line.matches(" | ").count() < 2 && !line.trim_start().starts_with('|')
}

/// Titles that are ordinary wording, so finding them in a note means nothing:
/// section names ("Their topics", "Decision:"), and single plain words ("Hiring").
pub fn generic_title(title: &str, others: &[&Seed]) -> bool {
    let t = title.trim();
    if t.ends_with(':') {
        return true;
    }
    let distinctive = t.chars().any(|c| c.is_ascii_digit()) || t.chars().skip(1).any(|c| c.is_uppercase());
    if t.split_whitespace().count() < 2 && !distinctive {
        return true;
    }
    let want = t.to_lowercase();
    others.iter().filter(|s| s.body.lines().any(|l| label(l).as_deref() == Some(want.as_str()))).take(2).count() >= 2
}

/// Whether a suggested to-do is real: a line of the note commits to it, no
/// checkbox (open or done) covers it already, and the note isn't old news.
pub fn worthwhile_todo(what: &str, seed: &Seed) -> bool {
    let todo = words(what);
    if todo.len() < 2 || HEDGED.is_match(what) {
        return false;
    }
    let old = chrono::DateTime::parse_from_rfc3339(&seed.updated).is_ok_and(|t| (chrono::Utc::now() - t.with_timezone(&chrono::Utc)).num_days() > STALE_DAYS);
    if old {
        return false;
    }
    let mut said = false;
    for line in seed.body.lines().filter(|l| can_mention(l)) {
        let here = covered(&todo, &words(line));
        if CHECKBOX.is_match(line) {
            if here >= 0.5 {
                return false;
            }
            continue;
        }
        let plain = text::plain_inline(&BULLET.replace(line, ""));
        said |= here >= 0.6 && !HEDGED.is_match(&plain) && (COMMITS.is_match(&plain) || IMPERATIVE.is_match(&plain));
    }
    said
}

/// Whether two to-dos ask for the same thing, however they're worded.
pub fn same_todo(a: &str, b: &str) -> bool {
    let (x, y) = (words(a), words(b));
    covered(&x, &y).max(covered(&y, &x)) >= 0.7
}

#[cfg(test)]
mod tests {
    use super::*;

    fn seed(id: &str, title: &str, body: &str) -> Seed {
        let now = chrono::Utc::now().to_rfc3339();
        Seed { id: id.into(), title: title.into(), body: body.into(), created: now.clone(), updated: now, ..Default::default() }
    }

    const STAFF: &str = "**Notes**\n- Snowflake: 10,550 credits this month so far\n- Freshness SLA: 97.6% (target 99.5%)\n- Astronomer renewal and the data quality incident\n\n**Decisions**\n- Every incremental model gets a lookback";

    #[test]
    fn a_series_is_not_duplicates_but_a_copy_is() {
        let a = seed("a", "Platform staff · Jul 29", STAFF);
        let b = seed("b", "Platform Staff - Aug 12", &STAFF.replace("10,550", "11,020").replace("97.6", "98.8"));
        assert!(same_series(&a, &b));
        assert!(!is_duplicate(&a, &b));
        // Same date and title, different numbers: still two meetings.
        assert!(!is_duplicate(&a, &Seed { title: a.title.clone(), ..b }));
        assert!(is_duplicate(&a, &seed("c", "Platform staff · Jul 29", STAFF)));
        assert!(is_duplicate(&seed("d", "Cost plan", STAFF), &seed("e", "Snowflake costs", STAFF)));
        assert!(!is_duplicate(&a, &seed("f", "Kafka", "Topic retention, connector lag, broker rebalance and schema registry notes for the on-call team")));
    }

    #[test]
    fn section_names_and_plain_words_are_generic() {
        let (a, b) = (seed("a", "Dana 1:1", "## **Their topics**\n- x"), seed("b", "Raj 1:1", "**Their topics:**\n- y"));
        assert!(generic_title("Their topics", &[&a, &b]));
        assert!(generic_title("Decision:", &[]));
        assert!(generic_title("Hiring", &[]));
        assert!(!generic_title("Platform SLOs", &[&a, &b]));
        assert!(!generic_title("DING-141", &[]));
        assert!(!can_mention("## **Their topics**") && !can_mention("**Their topics:**"));
        assert!(!can_mention("Send Ben the numbers | Snowflake cost plan | 2026-12-20"));
        assert!(can_mention("**Metrics:** see Platform SLOs"));
    }

    #[test]
    fn todos_need_a_commitment_not_already_tracked() {
        let s = |body: &str| seed("a", "t", body);
        assert!(worthwhile_todo("Send Priya the renewal numbers", &s("- I'll send Priya the renewal numbers Friday")));
        assert!(worthwhile_todo("Email Diego the plan", &s("- Email Diego the plan")));
        assert!(worthwhile_todo("Get req approved before contractor leaves", &s("- Need the req approved before the contractor leaves (Mar)")));
        // Made up from a glossary, or a statement of fact.
        assert!(!worthwhile_todo("Research SCD2 implementation", &s("- **SCD2**: slowly changing dimension, keeps history rows")));
        assert!(!worthwhile_todo("Review Kafka Snowflake lag report", &s("Kafka → Snowflake lag | < 15 min p95 | 6 min")));
        // Already a checkbox, done or not, in other words.
        assert!(!worthwhile_todo("Run late-row test on every incremental model", &s("We need to run a late-row test on every incremental model\n- [x] Late-row test on every incremental model")));
        assert!(!worthwhile_todo("Resize scheduler to Medium if needed", &s("- We'll resize the scheduler to Medium only if needed")));
        assert!(!worthwhile_todo("Email Diego the plan", &Seed { updated: "2020-01-01T00:00:00Z".into(), ..s("- Email Diego the plan") }));
        assert!(same_todo("Email Diego the plan", "Send the plan by email to Diego"));
    }
}
