//! Points the Gardener writes, each held to the lines of the notes it came
//! from. Notes are handed over with their lines numbered; every point names
//! its lines, and is kept only if those lines really say it: the same words
//! and figures, nobody new, nothing settled that was left open, and nothing
//! finished that was only planned. A report with fewer points beats a wrong one.

use crate::model::Seed;
use crate::quality::{covered, words};
use crate::summary::{figures, grounded};
use crate::text;
use regex::Regex;
use std::sync::LazyLock;

/// What a section holds, which decides what may go in it.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Tense {
    /// Things that happened: a plan can't go here.
    Done,
    /// Anything the notes say.
    Any,
}

/// The notes with every line numbered, and where each line came from.
pub struct Numbered<'a> {
    pub text: String,
    lines: Vec<(&'a Seed, String)>,
}

static NOT: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)\b(not|never|nothing|undecided|unresolved|tbd|pending|unclear|unless|if|no (decision|agreement|answer|reply|one|date|owner|budget))\b|n['’]t\b").expect("not"));
static FINISHED: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)\b(shipped|delivered|completed|finished|launched|accepted|signed|extended|approved|achieved|resolved|fixed|closed|done|migrated|saved|reduced|cut|hired|released|merged|landed|decided|agreed|confirmed|won|finali[sz]ed|complete|sent|shared|written|deployed|rolled out|production)\b").expect("finished")
});
static PLANNED: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)(^\s*[-*+]\s+\[ \]|\b(will|would|could|should|may|might|plans?|planning|planned|propos\w+|going to|wants? to|needs? to|aims?|targets?|goals?|expects?|expected|hopes?|if|next|todo|to-do|draft|estimated?|by (mon|tue|wed|thu|fri|sat|sun|jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec|q[1-4]|eod|end of))\b|['’]ll\b)").expect("planned")
});

/// Words that tie two things together. Two true lines joined by a reason
/// nobody gave make a false one ("paused until Finance gets the report").
static BECAUSE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)\b(because|until|due to|pending|so that|in order to|caused|causing|as a result|therefore|thanks to|led to|leads to|depends? on|to align with|to avoid|to prevent|while|if|blocked by|delayed by|after which)\b").expect("because"));

/// Numbers the lines of `seeds`, sharing `budget` characters between them.
pub fn number(seeds: &[Seed], budget: usize) -> Numbered<'_> {
    let each = (budget / seeds.len().max(1)).clamp(400, 2500);
    let mut text = String::new();
    let mut lines = vec![];
    for s in seeds {
        if text.len() > budget {
            break;
        }
        text.push_str(&format!("\n### {} ({})\n", if s.title.is_empty() { "Untitled" } else { &s.title }, s.updated.get(..10).unwrap_or("")));
        let mut used = 0;
        for l in s.body.lines().filter(|l| !l.trim().is_empty() && !l.starts_with("```")).flat_map(text::sentences) {
            if used > each {
                break;
            }
            used += l.len();
            lines.push((s, l.to_string()));
            text.push_str(&format!("{}| {}\n", lines.len(), text::plain_inline(l)));
        }
    }
    Numbered { text, lines }
}

/// Names a sentence gives: capitalized words that don't just start it.
fn names(s: &str) -> Vec<String> {
    s.split_whitespace()
        .skip(1)
        .map(|w| w.trim_matches(|c: char| !c.is_alphanumeric()).trim_end_matches("'s").trim_end_matches("’s").to_string())
        .filter(|w| w.len() > 1 && w.chars().next().is_some_and(char::is_uppercase))
        .collect()
}

/// Whether what a claim says is done is said to be done.
fn overstated(claim: &str, said: &str) -> bool {
    let have = words(said);
    FINISHED.find_iter(claim).any(|m| !words(m.as_str()).iter().all(|w| have.contains(w)) || (PLANNED.is_match(said) && !FINISHED.is_match(said)))
}

/// Whether a claim turns round who owes whom: "numbers from Elena" when the
/// note says "I owe Elena the numbers".
fn reversed(claim: &str, said: &str) -> bool {
    static FROM: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\b(?:[Ff]rom|[Ww]aiting (?:on|for)|[Aa]sk) (\p{Lu}[\p{L}]+)").expect("from"));
    static TO: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\b(?:[Tt]o|[Oo]we) (\p{Lu}[\p{L}]+)").expect("to"));
    let low = said.to_lowercase();
    let ours = low.contains("from us") || low.contains("from me");
    FROM.captures_iter(claim).any(|c| {
        let who = c[1].to_lowercase();
        low.contains(&format!("owe {who}")) || (ours && low.contains(&who))
    }) || TO.captures_iter(claim).any(|c| {
        let who = c[1].to_lowercase();
        low.contains(&format!("{who} owes")) && low.contains(&who)
    })
}

/// Whether the sentences a claim is about are denied or hedged in the note.
/// "Not decided. Tom to write it up" leaves Tom's part as it is.
fn denied(claim: &str, said: &str) -> bool {
    let c = words(claim);
    said.split(['\n', '.', ';']).filter(|s| NOT.is_match(s)).any(|s| covered(&words(s), &c) >= 0.3)
}

impl<'a> Numbered<'a> {
    /// The note a point comes from, if its lines bear it out. Models often name
    /// the line above or below, so the lines that fit best get a try as well.
    pub fn supports(&self, claim: &str, cited: &[usize], tense: Tense) -> Option<&'a Seed> {
        let mut tries: Vec<Vec<usize>> = vec![cited.iter().filter_map(|n| n.checked_sub(1)).filter(|i| *i < self.lines.len()).take(4).collect()];
        if tries[0].is_empty() {
            return None;
        }
        let c = words(claim);
        let mut near: Vec<(f32, usize)> = self.lines.iter().enumerate().map(|(i, (s, l))| (covered(&c, &words(&format!("{l} {}", s.title))), i)).filter(|(f, _)| *f >= 0.5).collect();
        near.sort_by(|a, b| b.0.total_cmp(&a.0));
        tries.extend(near.iter().take(3).map(|(_, i)| vec![*i]));
        let found = tries.iter().find_map(|t| self.borne_out(claim, t, tense));
        if cfg!(test) && found.is_none() {
            println!("  dropped: {claim}");
        }
        found
    }

    /// The note the cited lines are in.
    pub fn note(&self, cited: &[usize]) -> Option<&'a Seed> {
        cited.iter().find_map(|n| self.lines.get(n.checked_sub(1)?)).map(|(s, _)| *s)
    }

    fn borne_out(&self, claim: &str, at: &[usize], tense: Tense) -> Option<&'a Seed> {
        let got: Vec<&(&Seed, String)> = at.iter().map(|i| &self.lines[*i]).collect();
        let first = self.lines[*at.first()?].0;
        let said = got.iter().map(|(_, l)| text::plain_inline(l)).collect::<Vec<_>>().join("\n");
        let with_titles = got.iter().fold(said.clone(), |t, (s, _)| format!("{t}\n{}", s.title));
        let whole = got.iter().fold(String::new(), |t, (s, _)| format!("{t}\n{}\n{}", s.title, s.body)).to_lowercase();
        let raw = got.iter().map(|(_, l)| l.as_str()).collect::<Vec<_>>().join("\n");
        let c = words(claim);
        let hedges = NOT.is_match(claim);
        let fits = c.len() >= 2
            && covered(&c, &words(&with_titles)) >= 0.5
            // More than the note's title said again.
            && covered(&c, &words(&said)) >= 0.35
            && grounded(claim, &figures(&with_titles))
            && names(claim).iter().all(|n| whole.contains(&n.to_lowercase()))
            && (hedges || !denied(claim, &said))
            && BECAUSE.find_iter(claim).all(|m| {
                let m = m.as_str().to_lowercase();
                said.to_lowercase().contains(&m) || (m == "pending" && NOT.is_match(&said))
            })
            && !reversed(claim, &said)
            && !overstated(claim, &said)
            && (tense == Tense::Any || !PLANNED.is_match(&raw) || FINISHED.is_match(&said));
        fits.then_some(first)
    }
}

/// For a point that may go beyond the notes (a goal, a question to ask): it
/// still can't claim something happened, or why, that its note doesn't say.
pub fn plausible(claim: &str, note: &Seed) -> bool {
    let body = format!("{}\n{}", note.title, note.body);
    !overstated(claim, &body) && !reversed(claim, &body) && BECAUSE.find_iter(claim).all(|m| body.to_lowercase().contains(&m.as_str().to_lowercase()))
}

/// A list of points, as the model returns them: text, and its lines.
pub fn points_schema(what: &str, most: usize) -> serde_json::Value {
    serde_json::json!({ "type": "array", "description": what, "maxItems": most, "items": { "type": "object",
        "properties": { "text": { "type": "string" }, "lines": { "type": "array", "items": { "type": "integer" } } }, "required": ["text", "lines"] } })
}

pub fn lines_of(v: &serde_json::Value) -> Vec<usize> {
    v["lines"].as_array().into_iter().flatten().filter_map(|n| n.as_u64()).map(|n| n as usize).collect()
}

/// "- The offer goes out Monday · [[Hiring plan]]"
pub fn bullet(text: &str, from: &Seed) -> String {
    let t = text.trim().trim_start_matches(['-', '*', ' ']).trim();
    if from.title.trim().is_empty() { format!("- {t}") } else { format!("- {t} · [[{}]]", from.title.trim()) }
}

/// A claim beside the words it rests on.
#[derive(Debug, Clone, serde::Serialize)]
pub struct Evidence {
    pub claim: String,
    /// The closest line of the note it cites, as you wrote it.
    pub quote: String,
    pub id: String,
    pub title: String,
    /// The line says the same: the same names, figures and direction.
    pub sure: bool,
}

/// Puts each claim next to the line of its notes that fits it best.
pub fn evidence(claims: &[(String, Vec<&Seed>)]) -> Vec<Evidence> {
    let mut out = vec![];
    for (claim, from) in claims {
        let plain = text::plain_inline(claim);
        let c = words(&plain);
        if c.len() < 2 {
            continue;
        }
        let seeds: Vec<Seed> = from.iter().map(|s| (*s).clone()).collect();
        let lines = number(&seeds, 200_000);
        let best = lines.lines.iter().enumerate().map(|(i, (_, l))| (covered(&c, &words(l)), i)).max_by(|a, b| a.0.total_cmp(&b.0).then(b.1.cmp(&a.1)));
        let Some((fit, i)) = best else { continue };
        let (s, l) = &lines.lines[i];
        // Every word of the line is in the claim, and nobody's turned round.
        let same = words(l).len() >= 2 && covered(&words(l), &c) >= 0.99 && covered(&c, &words(&format!("{l} {}", s.title))) >= 0.6 && !reversed(&plain, l) && grounded(&plain, &figures(&format!("{l} {}", s.title)));
        out.push(Evidence { sure: same || lines.supports(&plain, &[i + 1], Tense::Any).is_some(), claim: plain, quote: if fit > 0.0 { text::plain_inline(l) } else { String::new() }, id: s.id.clone(), title: s.title.clone() });
    }
    out
}

/// The claims of an answer: each line that cites a note, with those notes.
pub fn cited_claims<'a>(answer: &str, sources: &[Option<&'a Seed>]) -> Vec<(String, Vec<&'a Seed>)> {
    static CITE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\[(\d+)\]").expect("cite"));
    // "…by Friday [9]. You owe…" is two claims, each with its own note.
    static ENDS: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(\[\d+\])([.;])\s+").expect("ends"));
    let apart = ENDS.replace_all(answer, "$1$2\n").into_owned();
    apart
        .lines()
        .flat_map(text::sentences)
        .filter_map(|l| {
            let from: Vec<&Seed> = CITE.captures_iter(l).filter_map(|c| *sources.get(c[1].parse::<usize>().ok()?.checked_sub(1)?)?).collect();
            let said = CITE.replace_all(l, "").replace(" .", ".").trim().trim_start_matches(['-', '*', ' ']).to_string();
            (!from.is_empty()).then_some((said, from))
        })
        .collect()
}

/// The claims of a report: "- I shipped it · [[Standup]]".
pub fn report_claims<'a>(body: &str, seeds: &'a [Seed]) -> Vec<(String, Vec<&'a Seed>)> {
    body.lines()
        .filter_map(|l| {
            let (said, rest) = l.trim().strip_prefix("- ")?.rsplit_once(" · [[")?;
            let title = rest.strip_suffix("]]")?;
            let s = seeds.iter().find(|s| crate::links::same(&s.title, title))?;
            Some((said.to_string(), vec![s]))
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn seed(title: &str, body: &str) -> Seed {
        Seed { id: title.into(), title: title.into(), body: body.into(), updated: "2026-12-19T00:00:00Z".into(), ..Default::default() }
    }

    #[test]
    fn keeps_only_what_the_lines_say() {
        let notes = [
            seed("Q1 planning", "- Kafka upgrade: not decided, waiting on sizing\n- Tom shipped the billing cutover on Dec 12\n- [ ] Finalize the staffing plan\n- We'd save about $40k a year if we drop the old cluster"),
            seed("Hiring", "- Offer to Karen goes out Monday at $185k\n- 340 of 1,200 moved, no failed invoices so far\n- Finance needs the report from us"),
        ];
        let n = number(&notes, 4000);
        assert!(n.text.contains("1| Kafka upgrade") || n.text.contains("1| - Kafka upgrade"), "{}", n.text);
        // True, and said there.
        assert_eq!(n.supports("Tom shipped the billing cutover", &[2], Tense::Done).map(|s| s.title.as_str()), Some("Q1 planning"));
        assert!(n.supports("Offer to Karen goes out Monday", &[5], Tense::Any).is_some());
        // Invented in round one of testing: a deferral, an acceptance, a saving already made.
        assert!(n.supports("Kafka upgrade deferred while waiting on sizing", &[1], Tense::Any).is_none());
        assert!(n.supports("Karen accepted the offer", &[5], Tense::Done).is_none());
        assert!(n.supports("Saved $40k a year by dropping the old cluster", &[4], Tense::Done).is_none());
        // A denial about something else doesn't count against it; an invented reason does.
        assert!(n.supports("340 of 1,200 moved", &[6], Tense::Done).is_some());
        assert!(n.supports("340 of 1,200 moved until Finance gets the report", &[6, 7], Tense::Any).is_none());
        // Off by one line: the right one is found.
        assert!(n.supports("Tom shipped the billing cutover", &[1], Tense::Done).is_some());
        let owed = [seed("Sync", "- I owe Elena the consumer lag numbers\n- Not decided. Tom to write up both options by Wednesday\n- Offer not sent yet")];
        let o = number(&owed, 4000);
        assert!(o.supports("Consumer lag numbers from Elena", &[1], Tense::Any).is_none());
        assert!(o.supports("Waiting on Elena for consumer lag numbers", &[1], Tense::Any).is_none());
        assert!(o.supports("Give the consumer lag numbers to Elena", &[1], Tense::Any).is_some());
        assert!(o.supports("Tom to write up both options by Wednesday", &[2], Tense::Any).is_some());
        assert!(o.supports("Both options decided by Wednesday", &[2], Tense::Any).is_none());
        assert!(o.supports("Offer sent", &[3], Tense::Any).is_none());
        // A plan isn't progress.
        assert!(n.supports("Finalize the staffing plan", &[3], Tense::Done).is_none());
        assert!(n.supports("Finalize the staffing plan", &[3], Tense::Any).is_some());
        // Wrong figures, new people, or no lines at all.
        assert!(n.supports("Offer to Karen goes out at $195k", &[5], Tense::Any).is_none());
        assert!(n.supports("The offer to Karen goes out from Marcus", &[5], Tense::Any).is_none());
        assert!(n.supports("Tom shipped the billing cutover", &[], Tense::Any).is_none());
        assert!(n.supports("Tom shipped the billing cutover", &[99], Tense::Any).is_none());
    }

    #[test]
    fn puts_a_claim_beside_the_words_it_rests_on() {
        let s = Seed { id: "a".into(), title: "Cutover".into(), body: "Wednesday is bad for us.\n\nI owe Elena the consumer lag numbers.".into(), ..Default::default() };
        let e = evidence(&cited_claims("You owe Elena the lag numbers [1].\n- Waiting on Elena for the lag numbers [1]", &[Some(&s)]));
        assert_eq!(e[0].quote, "I owe Elena the consumer lag numbers.");
        assert!(e[0].sure && !e[1].sure, "{e:?}");
        let n = Seed { id: "b".into(), title: "Standup Dec 8".into(), body: "Nothing blocked.".into(), ..Default::default() };
        let e = evidence(&cited_claims("Standup Dec 8: nothing blocked [1]. You owe Elena the lag numbers [2].", &[Some(&n), Some(&s)]));
        assert!(e.len() == 2 && e.iter().all(|x| x.sure), "{e:?}");
        assert_eq!(report_claims("- I owe Elena numbers · [[cutover]]\n- x", &[s]).len(), 1);
    }
}
