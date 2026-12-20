//! Finds the people in your notes, adds the ones you don't have in People yet,
//! and turns the plain names in your notes into references to them.
//!
//! It runs when you import, and whenever you ask. A name has to earn its place:
//! an address beside it, a list of who was there, a 1:1 named after them. A
//! name that only looks like one ("Priya will send it") goes to the Gardener,
//! who can say yes or no to names from your notes but can't add its own.
//! Every scan can be undone.

use crate::app::App;
use crate::error::Result;
use crate::farmers::{norm, Farmer, Roster};
use crate::model::Seed;
use crate::text;
use regex::Regex;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap, HashSet};
use std::sync::LazyLock;

const UNDO: &str = "people-scan";
/// Names handed to the Gardener at once, and in all.
const AT_ONCE: usize = 30;
const MOST: usize = 150;
/// A note you're writing in right now is left alone.
const SETTLED_SECS: i64 = 120;

/// Someone an import describes: a note about them, or a list of who was there.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Found {
    pub name: String,
    pub email: Option<String>,
    pub role: Option<String>,
    pub company: Option<String>,
    pub department: Option<String>,
    pub aliases: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Default)]
pub struct Added {
    pub id: String,
    pub name: String,
    /// Notes that now refer to them.
    pub notes: usize,
}

#[derive(Debug, Clone, Serialize, Default)]
pub struct Unsure {
    pub name: String,
    /// Where it was seen, in your words.
    pub line: String,
    /// More than one person has this first name.
    pub shared: bool,
}

#[derive(Debug, Clone, Serialize, Default)]
pub struct Scan {
    pub added: Vec<Added>,
    /// People you already had who gained references.
    pub known: usize,
    pub notes: usize,
    pub references: usize,
    pub unsure: Vec<Unsure>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
struct Undo {
    added: Vec<String>,
    aliases: Vec<(String, String)>,
    /// Note, the line as it was, the line as it is.
    lines: Vec<(String, String, String)>,
}

/// Words that start with a capital and aren't anyone.
const NOT_NAMES: &[&str] = &[
    "monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday", "mon", "tue", "tues", "wed", "thu", "thurs", "fri", "sat", "sun", "january", "february", "march", "april", "may", "june", "july", "august", "september",
    "october", "november", "december", "jan", "feb", "mar", "apr", "jun", "jul", "aug", "sep", "sept", "oct", "nov", "dec", "today", "tomorrow", "yesterday", "weekly", "daily", "monthly", "quarterly", "team", "teams", "everyone", "everybody",
    "all", "me", "i", "we", "us", "you", "they", "he", "she", "it", "the", "a", "an", "this", "that", "these", "those", "my", "our", "your", "their", "who", "what", "when", "where", "why", "how", "if", "and", "or", "but", "so", "no", "yes",
    "not", "nobody", "someone", "somebody", "anyone", "none", "ask", "tell", "ping", "call", "email", "meet", "met", "meeting", "talk", "with", "thanks", "thank", "send", "give", "review", "book", "check", "fix", "write", "waiting", "then",
    "also", "still", "maybe", "next", "last", "new", "notes", "note", "agenda", "action", "actions", "decision", "decisions", "update", "updates", "status", "summary", "sync", "standup", "retro", "planning", "interview", "project", "finance",
    "legal", "marketing", "sales", "engineering", "product", "design", "support", "security", "ops", "hr", "it's", "management", "leadership", "platform", "data", "manager", "director", "boss", "customer", "customers", "vendor", "client",
    "google", "slack", "jira", "github", "confluence", "zoom", "microsoft", "apple", "amazon", "aws", "azure", "kafka", "postgres", "kubernetes", "docker", "from", "for", "to", "in", "on", "at", "by", "after", "before", "until", "since", "let", "chat",
    "follow", "discuss", "discussed", "asked", "told", "remind", "todo", "to-do", "follow-up", "q1", "q2", "q3", "q4", "ceo", "cto", "cfo", "coo", "vp", "pm", "em", "tbd", "n/a", "na", "fyi", "eod", "eow", "asap", "re", "fwd", "cc",
    "interviewed", "reviewed", "emailed", "called", "pinged", "messaged", "introduced", "onboarded", "hired", "promoted", "thanked", "reminded", "invited", "spoke", "saw", "visited", "welcome", "congrats", "dear", "hi", "hello", "hey", "contact", "owner",
];
/// An everyday word that isn't also a first name, going by the lists macOS
/// comes with. Elsewhere nothing is, and the Gardener's word stands.
fn everyday(w: &str) -> bool {
    static LISTS: LazyLock<(HashSet<String>, HashSet<String>)> = LazyLock::new(|| {
        let read = |f: &str| std::fs::read_to_string(format!("/usr/share/dict/{f}")).unwrap_or_default();
        (read("words").lines().filter(|l| !capital(l)).map(str::to_string).collect(), read("propernames").lines().map(str::to_lowercase).collect())
    });
    let w = w.to_lowercase();
    !w.contains(' ') && LISTS.0.contains(&w) && !LISTS.1.contains(&w) && !ALSO_WORDS.contains(&w.as_str())
}
/// How places start. "San Francisco" reads like a name, even to the Gardener.
const PLACES: &[&str] = &["san", "santa", "new", "north", "south", "east", "west", "los", "las", "lake", "mount", "fort", "port", "saint", "st", "st.", "great", "upper", "lower", "costa", "el", "hong", "tel", "rio", "buenos", "puerto"];
/// First names that are also everyday words: only where someone is plainly meant.
const ALSO_WORDS: &[&str] = &[
    "will", "mark", "may", "grace", "hope", "art", "bill", "rob", "frank", "drew", "chase", "pat", "sue", "jack", "dean", "miles", "max", "faith", "joy", "summer", "april", "june", "august", "guy", "page", "rich", "gene", "ray", "rose",
    "lane", "grant", "chance", "christian", "nick", "dawn", "eve", "ivy", "lily", "olive", "penny", "robin", "ruby", "sky", "stone", "wade", "hunter", "mason", "carter", "parker", "cooper", "taylor", "victor", "sandy", "dusty", "buddy", "bob", "don", "gay",
    "harmony", "iris", "jade", "jasmine", "jewel", "josh", "major", "melody", "norm", "pearl", "peg", "reed", "rusty", "skip", "trip", "van", "ward", "brook", "crystal", "amber", "autumn", "basil", "cliff", "colt", "dale", "earl", "ford", "forest", "glen", "heath", "holly", "jay", "lance", "angel", "ace", "case", "sterling", "sage", "reef",
];

const NAME: &str = r"\p{Lu}[\p{L}’'\-]*\p{L}";

static RUN: LazyLock<Regex> = LazyLock::new(|| Regex::new(&format!(r"{NAME}(?: (?:{NAME}|\p{{Lu}}\.?(?:\s|$)))*")).expect("run"));
static ADDRESS: LazyLock<Regex> = LazyLock::new(|| Regex::new(&format!(r#"({NAME}(?: {NAME}){{1,2}})"?\s*[<(]([\w.+\-]+@[\w\-]+\.[\w.\-]+)[>)]"#)).expect("address"));
static PRESENT: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)^[\s>*_\-+#]*(attendees|participants|present|people|who was there|with|invited|attending)\s*[*_]*\s*:\s*[*_]*\s*(.+)$").expect("present"));
static ONE_ON_ONE: LazyLock<Regex> = LazyLock::new(|| {
    let n = format!(r"({NAME}(?: {NAME})?)");
    Regex::new(&format!(r"(?:(?:1:1|1-1|1on1|one[ -]on[ -]one)s?(?: with| w/|:| -| –| ·| /)? {n})|(?:{n}(?:[’']s)?(?: / [Mm]e)? (?:1:1|1-1|1on1|one[ -]on[ -]one))|(?:{n} / [Mm]e\b)|(?:\b[Mm]e / {n})")).expect("one on one")
});
/// "…with Priya", "Priya will…": somebody is meant.
static BEFORE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)(?:^|[^\p{L}])(with|w/|ask|asked|asking|tell|told|ping|pinged|met|meet|cc|owe|owes|thank|thanks|remind|call|called|email|emailed|per|between|meeting)\s+$").expect("before"));
static AFTER: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"^(?:[’']ll |[’']s (?:team|out|on|back|going|asking|worried|idea|1:1)|\s+(?:to \p{Ll}|will|won[’']t|would|said|says|thinks|thought|wants|wanted|needs|is (?:going|out|on|back|worried|leading|owning|joining|leaving|taking)|was|asked|agreed|disagreed|suggested|mentioned|offered|promised|owes|owns|leads|joined|left|sent|reviewed|raised|prefers|likes|knows|took|can|has|had|and I\b))")
        .expect("after")
});
static SKIP: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"`[^`]*`|!?\[\[[^\]]*\]\]|!?\[[^\]]*\]\([^)]*\)|https?://\S+|\S+@\S+|@[\w.\-]+|#[\w\-/]+").expect("skip"));

fn capital(s: &str) -> bool {
    s.chars().next().is_some_and(char::is_uppercase)
}

fn not_name(w: &str) -> bool {
    NOT_NAMES.contains(&w.to_lowercase().trim_end_matches('.'))
}

/// "Sam Lee", "Mary-Ann O'Neil"; not "Platform team", "SSO" or "Q1 Plan".
fn looks_like_a_name(s: &str) -> bool {
    let w: Vec<&str> = s.split_whitespace().collect();
    (1..=3).contains(&w.len())
        && s.chars().count() >= 2
        && w.iter().all(|x| capital(x) && !not_name(x) && x.chars().all(|c| c.is_alphabetic() || matches!(c, '-' | '\'' | '’' | '.')))
        && !(w[0].chars().count() > 1 && w[0].chars().all(char::is_uppercase))
}

/// A name out of a list: "[[Sam Lee]] (PM)" → "Sam Lee".
pub fn tidy(s: &str) -> Option<String> {
    static EXTRA: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\([^)]*\)|<[^>]*>").expect("extra"));
    let s = text::plain_inline(s).replace("[[", "").replace("]]", "");
    let s = EXTRA.replace_all(&s, "");
    let s = s.rsplit('|').next()?.rsplit('/').next()?;
    let s = s.trim().trim_matches(['"', '\'', '_', '.', ':', '-']).trim_start_matches('@').trim().to_string();
    looks_like_a_name(&s).then_some(s)
}

/// The line with everything that isn't prose blanked out, byte for byte.
fn prose(line: &str) -> String {
    SKIP.replace_all(line, |c: &regex::Captures| "\u{1}".repeat(c[0].len())).into_owned()
}

/// Lines a name could be in: not code, not a heading, not a table.
fn lines(body: &str) -> impl Iterator<Item = (usize, &str)> {
    let mut code = false;
    body.lines().enumerate().filter(move |(_, l)| {
        let t = l.trim_start();
        if t.starts_with("```") {
            code = !code;
            return false;
        }
        !code && !t.starts_with('#') && !t.starts_with('|')
    })
}

/// People the notes name outright.
fn plain_to_see(s: &Seed) -> Vec<Found> {
    let mut out = vec![];
    if let Some(c) = ONE_ON_ONE.captures(&s.title) {
        out.extend(c.iter().skip(1).flatten().filter_map(|m| tidy(m.as_str())).map(|name| Found { name, ..Default::default() }));
    }
    for (_, l) in lines(&s.body) {
        for c in ADDRESS.captures_iter(l) {
            if looks_like_a_name(&c[1]) {
                out.push(Found { name: c[1].to_string(), email: Some(c[2].trim_end_matches('.').to_string()), ..Default::default() });
            }
        }
        if let Some(c) = PRESENT.captures(l) {
            let parts: Vec<&str> = c[2].split([',', ';', '&', '+']).flat_map(|p| p.split(" and ")).map(str::trim).filter(|p| !p.is_empty()).collect();
            let names: Vec<String> = parts.iter().filter_map(|p| tidy(p)).collect();
            // Mostly names, or it's a sentence that happens to start "With:".
            if names.len() * 2 >= parts.len() {
                out.extend(names.into_iter().map(|name| Found { name, ..Default::default() }));
            }
        }
    }
    out
}

/// Names that might be someone: two capitalized words, or one where a person
/// would be. With the line, for whoever has to judge.
fn maybe(s: &Seed) -> Vec<(String, String)> {
    let mut out = vec![];
    for (_, l) in lines(&s.body) {
        let p = prose(l);
        for m in RUN.find_iter(&p) {
            let mut start = m.start();
            let mut words: Vec<&str> = m.as_str().split_whitespace().collect();
            while words.first().is_some_and(|w| not_name(w)) {
                let w = words.remove(0);
                start += p[start..].find(w).unwrap_or(0) + w.len();
            }
            while words.last().is_some_and(|w| not_name(w)) {
                words.pop();
            }
            let name = words.iter().map(|w| w.strip_suffix("'s").or_else(|| w.strip_suffix("’s")).unwrap_or(w)).collect::<Vec<_>>().join(" ");
            if !looks_like_a_name(&name) {
                continue;
            }
            let from = start + p[start..].find(words[0]).unwrap_or(0);
            let rest = &p[from + name.len().min(p.len() - from)..];
            // "Maya's pull request" too: whether Maya is a person is the Gardener's call.
            let cued = BEFORE.is_match(&p[..from]) || AFTER.is_match(rest) || rest.starts_with("'s ") || rest.starts_with("’s ");
            if words.len() >= 2 || cued {
                out.push((name, text::plain_inline(l.trim_start_matches(['-', '*', ' ', '>'])).chars().take(160).collect()));
            }
        }
    }
    out
}

/// Asks the Gardener which of these are people. It answers with numbers, so it
/// can only choose from what your notes say.
async fn judge(app: &App, names: &[(String, String)]) -> Option<HashSet<usize>> {
    if names.is_empty() || !crate::gardener::check(app).await.ok {
        return None;
    }
    let a = app.almanac();
    let mut yes = HashSet::new();
    for (n, part) in names.chunks(AT_ONCE).enumerate() {
        let list = part.iter().enumerate().map(|(i, (name, line))| format!("{}. {name} — in: \"{line}\"", i + 1)).collect::<Vec<_>>().join("\n");
        let schema = serde_json::json!({ "type": "object", "required": ["people"], "properties": { "people": { "type": "array", "items": { "type": "integer" } } } });
        let ask = format!(
            "Each line has a capitalized name from my notes and the sentence it was in:\n{list}\n\n\
             Which are the names of individual people? `people`: their numbers. \
             Leave out companies, customers, products, projects, teams, cities and other places, job titles, tools, and ordinary words that only have a capital because they start a sentence. Leave out any you aren't sure of."
        );
        let v = crate::gardener::ollama(app).chat_json(a.model(crate::almanac::Task::Organize), "You pick out people's names. Answer only with what you are asked for.", &ask, schema).await.ok()?;
        yes.extend(v["people"].as_array().into_iter().flatten().filter_map(|x| x.as_u64()).map(|x| x as usize).filter(|x| (1..=part.len()).contains(x)).map(|x| n * AT_ONCE + x - 1));
    }
    Some(yes)
}

fn first(name: &str) -> &str {
    name.split_whitespace().next().unwrap_or(name)
}

/// Adds someone, or fills in what was blank about them. The id of anyone new.
fn add(r: &mut Roster, f: &Found) -> Option<String> {
    let set = |to: &mut Option<String>, v: &Option<String>| {
        if to.is_none() {
            *to = v.clone();
        }
    };
    let at = r.resolve(&f.name, f.email.as_deref());
    let new = at.is_none();
    let i = match at {
        Some(i) => i,
        None => {
            if r.ignored.contains(&norm(&f.name)) {
                return None;
            }
            let base = text::slugify(&f.name);
            let base = if base.is_empty() { "person".to_string() } else { base };
            let id = std::iter::once(base.clone()).chain((2..).map(|n| format!("{base}-{n}"))).find(|id| !r.farmers.iter().any(|x| x.id == *id))?;
            r.farmers.push(Farmer { id, name: f.name.clone(), ..Default::default() });
            r.farmers.len() - 1
        }
    };
    let p = &mut r.farmers[i];
    set(&mut p.role, &f.role);
    set(&mut p.company, &f.company);
    set(&mut p.department, &f.department);
    if let Some(e) = &f.email {
        p.handles.entry("email".into()).or_insert_with(|| e.clone());
    }
    if new {
        p.aliases.extend(f.aliases.iter().filter(|a| norm(a) != norm(&f.name)).cloned());
    }
    new.then(|| r.farmers[i].id.clone())
}

/// A way someone is written, and who it is.
struct Called {
    words: String,
    who: usize,
    find: Regex,
    /// Just a first name: it has to stand alone.
    short: bool,
}

/// Every way to write each person that can't be anyone else.
fn called(r: &Roster) -> Vec<Called> {
    let mut firsts: HashMap<String, HashSet<usize>> = HashMap::new();
    for (i, f) in r.farmers.iter().enumerate() {
        for n in std::iter::once(&f.name).chain(&f.aliases) {
            firsts.entry(norm(first(n))).or_default().insert(i);
        }
    }
    let mut out = vec![];
    let mut seen = HashSet::new();
    for (i, f) in r.farmers.iter().enumerate() {
        let alone = firsts.get(&norm(first(&f.name))).is_some_and(|w| w.len() == 1);
        let own = std::iter::once(f.name.as_str()).chain(f.aliases.iter().map(String::as_str));
        for w in own.chain(alone.then(|| first(&f.name))) {
            let short = !w.contains(' ');
            // A lone "Sam" that two people answer to is nobody's.
            if w.chars().count() < 2 || (short && (!capital(w) || firsts.get(&norm(w)).is_some_and(|x| x.len() > 1) || not_name(w))) || !seen.insert(norm(w)) {
                continue;
            }
            if let Ok(find) = Regex::new(&format!("{}{}", if short { "" } else { "(?i)" }, regex::escape(w))) {
                out.push(Called { words: w.to_string(), who: i, find, short });
            }
        }
    }
    // "Sam Lee" before "Sam".
    out.sort_by_key(|c| std::cmp::Reverse(c.words.len()));
    out
}

static THEIRS: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^(?:\s+(?:to|will|owes)\b|[’']ll\b|\s*:)").expect("theirs"));
static TODO: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^\s*[-*+] \[( |x|X)\] ").expect("todo"));

/// Where `c` is named in a line, if it plainly is.
fn named_at(line: &str, c: &Called) -> Option<(usize, usize)> {
    let p = prose(line);
    let todo = TODO.find(line).map(|m| m.end());
    c.find.find_iter(&p).map(|m| (m.start(), m.end())).find(|&(a, b)| {
        let (before, after) = (&p[..a], &p[b..]);
        let joined = |c: Option<char>| c.is_some_and(|c| c.is_alphanumeric() || matches!(c, '-' | '_' | '\u{1}'));
        if joined(before.chars().next_back()) || joined(after.chars().next()) || before.ends_with('.') && !before.ends_with(". ") {
            return false;
        }
        if after.starts_with('.') && after[1..].chars().next().is_some_and(char::is_alphanumeric) {
            return false;
        }
        // At the start of a to-do a person means it's theirs to do: "Sam to
        // send it", but not "Sam's laptop" or "Sam and I".
        if todo == Some(a) && !THEIRS.is_match(after) {
            return false;
        }
        if c.short {
            // "Sam Rivera" isn't Sam Lee, and neither is "Uncle Sam".
            let next = after.strip_prefix(' ').and_then(|t| t.split(|c: char| !c.is_alphanumeric()).next()).unwrap_or("");
            if capital(next) && !not_name(next) && next != "I" {
                return false;
            }
            let prev = before.strip_suffix(' ').and_then(|t| t.rsplit(|c: char| !c.is_alphanumeric()).next()).unwrap_or("");
            let opens = before.trim_start_matches(|c: char| !c.is_alphanumeric()).split_whitespace().count() <= 1;
            if capital(prev) && !not_name(prev) && !opens {
                return false;
            }
            let cued = BEFORE.is_match(before) || AFTER.is_match(after);
            let word = c.words.to_lowercase();
            // "Will will send it" is Will; "Will send it" isn't.
            if (ALSO_WORDS.contains(&word.as_str()) || c.words.chars().count() < 3) && !cued {
                return false;
            }
        }
        true
    })
}

/// Turns the plain names in a note into references: each person once, and in
/// every to-do that names them. The words you wrote stay as they are.
fn refer(body: &str, names: &[Called], r: &Roster) -> (String, Vec<(String, String)>, Vec<(usize, String)>) {
    let low = body.to_lowercase();
    let names: Vec<&Called> = names.iter().filter(|c| low.contains(&c.words.to_lowercase())).collect();
    if names.is_empty() {
        return (body.to_string(), vec![], vec![]);
    }
    let there = Seed { body: body.to_string(), ..Default::default() };
    let mut have: HashSet<usize> = crate::farmers::mentions(&there).iter().filter_map(|m| r.resolve(&m.name, m.email.as_deref())).collect();
    let mut out: Vec<String> = body.split('\n').map(str::to_string).collect();
    let (mut changed, mut linked) = (vec![], vec![]);
    let at: Vec<usize> = lines(body).map(|(i, _)| i).collect();
    for i in at {
        let was = out[i].clone();
        let todo = TODO.is_match(&was);
        let here = Seed { body: was.clone(), ..Default::default() };
        let mut on_line: HashSet<usize> = crate::farmers::mentions(&here).iter().filter_map(|m| r.resolve(&m.name, m.email.as_deref())).collect();
        for c in &names {
            if on_line.contains(&c.who) || (have.contains(&c.who) && !todo) {
                continue;
            }
            let Some((a, b)) = named_at(&out[i], c) else { continue };
            let f = &r.farmers[c.who];
            let id = f.handles.get("email").cloned().unwrap_or_else(|| f.id.clone());
            let said = out[i][a..b].to_string();
            out[i].replace_range(a..b, &format!("[@{said}](person:{id})"));
            on_line.insert(c.who);
            have.insert(c.who);
            linked.push((c.who, said));
        }
        if out[i] != was {
            changed.push((was, out[i].clone()));
        }
    }
    (out.join("\n"), changed, linked)
}

/// Finds people, adds them, and refers to them in your notes. `brought` is who
/// an import already describes; `fresh` are its notes.
pub async fn scan(app: &App, brought: Vec<Found>, fresh: &HashSet<String>) -> Result<Scan> {
    let seeds = app.live_seeds();
    app.learn_people(&seeds)?;
    let mut r = app.roster();
    let mut undo = Undo::default();

    let mut sure: Vec<Found> = brought;
    sure.extend(seeds.iter().flat_map(plain_to_see));
    // Full names first, so "Sam" can be Sam Lee.
    sure.sort_by_key(|f| std::cmp::Reverse((f.email.is_some(), f.name.split_whitespace().count())));

    // Names that need a second look, most mentioned first.
    let mut seen: BTreeMap<String, (String, String, usize, bool)> = BTreeMap::new();
    for s in &seeds {
        let may = app.may_read(s);
        let mut here = HashSet::new();
        for (name, line) in maybe(s) {
            if here.insert(norm(&name)) {
                let e = seen.entry(norm(&name)).or_insert_with(|| (name, line, 0, may));
                e.2 += 1;
                e.3 |= may;
            }
        }
    }

    let mut unsure: Vec<Unsure> = vec![];
    let mut take = |r: &mut Roster, f: &Found, line: &str, unsure: &mut Vec<Unsure>| {
        if !f.name.contains(' ') && r.resolve(&f.name, f.email.as_deref()).is_none() {
            let n = norm(&f.name);
            let same = r.farmers.iter().filter(|x| norm(first(&x.name)) == n).count();
            if same > 1 && !unsure.iter().any(|u| norm(&u.name) == n) {
                unsure.push(Unsure { name: f.name.clone(), line: line.to_string(), shared: true });
            }
            // One Sam: it's them. No Sam: someone new.
            if same > 0 {
                return;
            }
        }
        if let Some(id) = add(r, f) {
            undo.added.push(id);
        }
    };
    for f in &sure {
        take(&mut r, f, "", &mut unsure);
    }
    // "Sam", with two of them about: yours to settle.
    for (name, line, ..) in seen.values().filter(|(n, ..)| !n.contains(' ')) {
        if r.farmers.iter().filter(|f| norm(first(&f.name)) == norm(name)).count() > 1 && r.resolve(name, None).is_none() && !unsure.iter().any(|u| norm(&u.name) == norm(name)) {
            unsure.push(Unsure { name: name.clone(), line: line.clone(), shared: true });
        }
    }
    let known = |r: &Roster, n: &str| r.resolve(n, None).is_some() || r.ignored.contains(&norm(n)) || (!n.contains(' ') && r.farmers.iter().any(|f| f.name.split_whitespace().any(|w| norm(w) == norm(n))));
    let mut open: Vec<(String, String, usize, bool)> = seen.into_values().filter(|(n, ..)| !known(&r, n)).collect();
    open.sort_by(|a, b| b.2.cmp(&a.2).then(b.0.split(' ').count().cmp(&a.0.split(' ').count())).then(a.0.cmp(&b.0)));
    open.truncate(MOST);
    let (ask, rest): (Vec<_>, Vec<_>) = open.into_iter().partition(|x| x.3);
    let ask: Vec<(String, String)> = ask.into_iter().map(|x| (x.0, x.1)).collect();
    let verdict = judge(app, &ask).await;
    let mut people: Vec<&(String, String)> = vec![];
    for (i, x) in ask.iter().enumerate() {
        match &verdict {
            Some(yes) if yes.contains(&i) && (everyday(&x.0) || PLACES.contains(&first(&x.0).to_lowercase().as_str())) => unsure.push(Unsure { name: x.0.clone(), line: x.1.clone(), shared: false }),
            Some(yes) if yes.contains(&i) => people.push(x),
            Some(_) => {}
            // Nobody to ask: yours to say.
            None => unsure.push(Unsure { name: x.0.clone(), line: x.1.clone(), shared: false }),
        }
    }
    unsure.extend(rest.into_iter().map(|x| Unsure { name: x.0, line: x.1, shared: false }));
    people.sort_by_key(|x| std::cmp::Reverse(x.0.split(' ').count()));
    for (name, line) in people {
        take(&mut r, &Found { name: name.clone(), ..Default::default() }, line, &mut unsure);
    }

    // The judging took a while: someone may have been added or removed since.
    let mut now = app.roster();
    for id in &undo.added {
        if let Some(f) = r.farmers.iter().find(|f| f.id == *id) {
            if now.resolve(&f.name, None).is_none() && !now.farmers.iter().any(|x| x.id == *id) {
                now.farmers.push(f.clone());
            }
        }
    }
    for f in &sure {
        if now.resolve(&f.name, f.email.as_deref()).is_some() {
            add(&mut now, f);
        }
    }
    undo.added.retain(|id| now.farmers.iter().any(|f| f.id == *id));
    let scan = refer_everywhere(app, &mut now, &mut undo, fresh)?;
    Ok(Scan { unsure: unsure.into_iter().take(40).collect(), ..scan })
}

/// Adds references to everyone already in People, without looking for anyone new.
pub fn refer_to_known(app: &App) -> Result<Scan> {
    let mut r = app.roster();
    refer_everywhere(app, &mut r, &mut Undo::default(), &HashSet::new())
}

fn refer_everywhere(app: &App, r: &mut Roster, undo: &mut Undo, fresh: &HashSet<String>) -> Result<Scan> {
    let names = called(r);
    let settled = |s: &Seed| fresh.contains(&s.id) || chrono::DateTime::parse_from_rfc3339(&s.updated).map_or(true, |t| (chrono::Utc::now() - t.with_timezone(&chrono::Utc)).num_seconds() > SETTLED_SECS);
    let mut per: HashMap<usize, HashSet<String>> = HashMap::new();
    let (mut notes, mut references) = (0, 0);
    let mut short: HashSet<(usize, String)> = HashSet::new();
    for s in app.live_seeds().iter().filter(|s| settled(s)) {
        if refer(&s.body, &names, r).1.is_empty() {
            continue;
        }
        let mut done = (vec![], vec![]);
        // Worked out again on the note as it is now. Its date stays: nobody wrote in it.
        app.update(&s.id, |n| {
            let (body, lines, linked) = refer(&n.body, &names, r);
            n.body = body;
            n.soil.people = text::people(&n.body);
            done = (lines, linked);
            Ok(())
        })?;
        notes += usize::from(!done.0.is_empty());
        references += done.1.len();
        undo.lines.extend(done.0.into_iter().map(|(a, b)| (s.id.clone(), a, b)));
        for (who, said) in done.1 {
            per.entry(who).or_default().insert(s.id.clone());
            short.insert((who, said));
        }
    }
    // "@Sam" in a note has to find Sam Lee from now on.
    for (who, said) in short {
        if r.resolve(&said, None).is_none() {
            r.farmers[who].aliases.push(said.clone());
            undo.aliases.push((r.farmers[who].id.clone(), said));
        }
    }
    app.save_roster(r)?;
    if !undo.added.is_empty() || !undo.lines.is_empty() {
        let i = app.index.lock().unwrap_or_else(|p| p.into_inner());
        i.put_views(UNDO, &serde_json::to_string(undo)?)?;
    }
    let mut added: Vec<Added> = undo
        .added
        .iter()
        .filter_map(|id| r.farmers.iter().position(|f| f.id == *id))
        .map(|i| Added { id: r.farmers[i].id.clone(), name: r.farmers[i].name.clone(), notes: per.get(&i).map_or(0, HashSet::len) })
        .collect();
    added.sort_by(|a, b| b.notes.cmp(&a.notes).then(a.name.cmp(&b.name)));
    let known = per.keys().filter(|i| !undo.added.contains(&r.farmers[**i].id)).count();
    app.emit("garden-changed");
    Ok(Scan { added, known, notes, references, unsure: vec![] })
}

/// Takes back the last scan: the people it added, and its references. Lines
/// you've changed since keep theirs. Returns how many lines went back.
pub fn undo(app: &App) -> Result<usize> {
    let json = app.index.lock().unwrap_or_else(|p| p.into_inner()).views(UNDO)?;
    let Some(u) = json.and_then(|j| serde_json::from_str::<Undo>(&j).ok()) else { crate::bail!("There's no scan to undo.") };
    let mut by: BTreeMap<&str, Vec<(&str, &str)>> = BTreeMap::new();
    for (id, was, is) in &u.lines {
        by.entry(id).or_default().push((was, is));
    }
    let mut back = 0;
    for (id, pairs) in by {
        // A note that's gone has nothing to put back.
        let _ = app.update(id, |s| {
            let mut lines: Vec<String> = s.body.split('\n').map(str::to_string).collect();
            for (was, is) in pairs {
                if let Some(l) = lines.iter_mut().find(|l| l.as_str() == is) {
                    *l = was.to_string();
                    back += 1;
                }
            }
            s.body = lines.join("\n");
            s.soil.people = text::people(&s.body);
            Ok(())
        });
    }
    let mut r = app.roster();
    let seeds = app.live_seeds();
    let still: HashSet<usize> = seeds.iter().flat_map(crate::farmers::mentions).filter_map(|m| r.resolve(&m.name, m.email.as_deref())).collect();
    let still: HashSet<String> = still.into_iter().map(|i| r.farmers[i].id.clone()).collect();
    // Someone you've since filled in, or mentioned yourself, stays.
    r.farmers.retain(|f| !u.added.contains(&f.id) || f.pinned || f.notes.is_some() || f.manager.is_some() || still.contains(&f.id));
    for (id, alias) in &u.aliases {
        if let Some(f) = r.farmers.iter_mut().find(|f| f.id == *id) {
            f.aliases.retain(|a| a != alias);
        }
    }
    app.save_roster(&r)?;
    app.index.lock().unwrap_or_else(|p| p.into_inner()).put_views(UNDO, "null")?;
    app.emit("garden-changed");
    Ok(back)
}

/// "That's not a person": the name goes back to plain words everywhere, and
/// isn't added again.
pub fn not_a_person(app: &App, id: &str) -> Result<()> {
    let r = app.roster();
    let Some(f) = r.farmers.iter().find(|f| f.id == id) else { return Ok(()) };
    let mut ids = vec![regex::escape(&f.id)];
    ids.extend(f.handles.get("email").map(|e| regex::escape(e)));
    let chip = Regex::new(&format!(r"\[@([^\]]+)\]\(person:(?:{})\)", ids.join("|"))).map_err(|e| crate::error::Error::msg(e.to_string()))?;
    for s in app.live_seeds().iter().filter(|s| chip.is_match(&s.body)) {
        app.update(&s.id, |n| {
            n.body = chip.replace_all(&n.body, "$1").into_owned();
            n.soil.people = text::people(&n.body);
            Ok(())
        })?;
    }
    app.remove_farmer(id)?;
    app.emit("garden-changed");
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::almanac::Almanac;
    use crate::index::Index;

    fn garden(notes: &[(&str, &str)]) -> (tempfile::TempDir, App) {
        let tmp = tempfile::tempdir().unwrap();
        let g = crate::garden::Garden::open(tmp.path().to_path_buf()).unwrap();
        for (title, body) in notes {
            let at = (chrono::Utc::now() - chrono::Duration::days(3)).to_rfc3339();
            g.write(&mut Seed { id: text::slugify(title), title: title.to_string(), created: at.clone(), updated: at, body: body.to_string(), ..Default::default() }).unwrap();
        }
        // No model to ask: only what's plain is added.
        let app = App::new(Almanac { garden_path: tmp.path().to_string_lossy().into(), ollama_url: "http://127.0.0.1:9".into(), ..Default::default() }, Index::in_memory().unwrap()).unwrap();
        app.reindex().unwrap();
        (tmp, app)
    }

    #[test]
    fn knows_a_name_from_other_words() {
        for n in ["Sam Lee", "Mary-Ann O'Neil", "Zoë", "J. Doe", "Sarah"] {
            assert!(looks_like_a_name(n), "{n}");
        }
        for n in ["Platform team", "SSO", "Q1 Plan", "Weekly", "Finance", "sam", "The Big Long Thing", "Team"] {
            assert!(!looks_like_a_name(n), "{n}");
        }
        assert_eq!(tidy("[[People/Sam Lee|Sam Lee]] (PM)").as_deref(), Some("Sam Lee"));
        assert_eq!(tidy("the whole platform team"), None);
        let m = |b: &str| maybe(&Seed { body: b.into(), ..Default::default() }).into_iter().map(|x| x.0).collect::<Vec<_>>();
        assert_eq!(m("- Ask Priya Shah about it, then tell Tom. Dana will send it"), ["Priya Shah", "Tom", "Dana"]);
        if std::path::Path::new("/usr/share/dict/propernames").exists() {
            assert!(everyday("Salary") && everyday("Budget") && !everyday("Grace") && !everyday("Tom") && !everyday("Priya"));
        }
        assert_eq!(m("- [ ] Review Maya's pull request"), ["Maya"]);
        assert!(m("Nothing here. Cutover moved\n# Priya Shah\n```\nTom Lee\n```").is_empty());
    }

    #[tokio::test]
    async fn adds_people_and_refers_to_them() {
        let (_t, app) = garden(&[
            ("1:1 with Priya Shah", "She wants more time on the cutover."),
            ("Cutover sync", "**Attendees:** Tom Becker, [[Dana Whitfield]], the platform team\n\nTom raised the risk. Tom will check.\n- [ ] Priya to send the dates\n- [ ] Priya's laptop order\n- [ ] Send Tom the numbers"),
            ("Vendor", "Maria Chen <maria@x.com> is our contact.\nWill send the contract. Kafka will follow."),
            ("Wifi", "Nobody here. See https://x.com/Tom and `Tom`"),
        ]);
        let s = scan(&app, vec![], &HashSet::new()).await.unwrap();
        let mut names: Vec<_> = s.added.iter().map(|a| a.name.as_str()).collect();
        names.sort();
        assert_eq!(names, ["Dana Whitfield", "Maria Chen", "Priya Shah", "Tom Becker"]);
        let body = |id: &str| app.load(id).unwrap().body;
        let sync = body("cutover-sync");
        assert!(sync.contains("[@Tom Becker](person:tom-becker)"), "{sync}");
        assert!(sync.contains("- [ ] [@Priya](person:priya-shah) to send the dates\n- [ ] Priya's laptop order\n- [ ] Send [@Tom](person:tom-becker) the numbers"), "{sync}");
        assert!(sync.contains("Tom raised the risk. Tom will check.") && sync.contains("[[Dana Whitfield]]"), "once a note, and links stay: {sync}");
        assert!(body("vendor").contains("[@Maria Chen](person:maria@x.com)") && body("vendor").contains("\nWill send the contract."), "{}", body("vendor"));
        assert!(!body("wifi").contains("[@"));
        // Everyone can be found from People, by whatever they're called.
        let r = app.roster();
        assert_eq!(r.resolve("Tom", None), r.resolve("Tom Becker", None));
        assert!(app.farmer("dana-whitfield").unwrap().summary.notes == 1, "a [[link]] to someone counts");
        assert_eq!(app.farmer("priya-shah").unwrap().todos.len(), 1);
        assert_eq!(app.farmers().unwrap().people.len(), 4, "no second Tom");
        // Again: nothing more to do.
        let again = scan(&app, vec![], &HashSet::new()).await.unwrap();
        assert_eq!((again.added.len(), again.references), (0, 0));
    }

    #[tokio::test]
    async fn two_people_with_one_first_name_are_left_for_you() {
        let (_t, app) = garden(&[("A", "Attendees: Sam Lee, Sam Ortiz"), ("B", "Sam will send it. Sam Rivera came too.")]);
        let s = scan(&app, vec![], &HashSet::new()).await.unwrap();
        assert_eq!(s.added.len(), 2);
        assert!(!app.load("b").unwrap().body.contains("[@"));
        // With nobody to ask, a likely name is offered, not added.
        assert!(s.unsure.iter().any(|u| u.name == "Sam Rivera"), "{:?}", s.unsure);
    }

    #[tokio::test]
    async fn a_scan_can_be_undone_and_a_mistake_taken_out() {
        let notes = [("Sync", "Attendees: Tom Becker, Holland Park\n- [ ] Tom to send it"), ("Visit", "We met at Holland Park.")];
        let (_t, app) = garden(&notes);
        let was: Vec<_> = ["sync", "visit"].iter().map(|i| app.load(i).unwrap()).collect();
        scan(&app, vec![], &HashSet::new()).await.unwrap();
        assert_eq!(app.load("sync").unwrap().updated, was[0].updated, "nobody wrote in it");
        not_a_person(&app, "holland-park").unwrap();
        assert_eq!(app.load("visit").unwrap().body, was[1].body);
        assert!(app.roster().ignored.contains(&"holland park".to_string()));
        assert!(scan(&app, vec![], &HashSet::new()).await.unwrap().added.is_empty(), "stays out");

        let (_t, app) = garden(&notes);
        scan(&app, vec![], &HashSet::new()).await.unwrap();
        undo(&app).unwrap();
        for s in &was {
            assert_eq!(app.load(&s.id).unwrap().body, s.body);
        }
        assert!(app.roster().farmers.is_empty());
        assert!(undo(&app).is_err());
    }

    /// BLOOM_TRY_VAULT=<folder> cargo test try_scan -- --ignored --nocapture
    #[tokio::test]
    #[ignore]
    async fn try_scan() {
        let Ok(vault) = std::env::var("BLOOM_TRY_VAULT") else { return };
        let tmp = tempfile::tempdir().unwrap();
        let app = App::new(Almanac { garden_path: tmp.path().to_string_lossy().into(), chat_model: "qwen3.5:9b".into(), ..Default::default() }, Index::in_memory().unwrap()).unwrap();
        let mut rep = app.import_obsidian(&vault).unwrap();
        let before: Vec<Seed> = app.live_seeds();
        let t = std::time::Instant::now();
        let s = scan(&app, std::mem::take(&mut rep.found), &rep.ids).await.unwrap();
        println!("{} notes, {:?}", rep.imported, t.elapsed());
        println!("added {:?}\nrefs {} in {} notes\nunsure {:?}", s.added.iter().map(|a| format!("{} ({})", a.name, a.notes)).collect::<Vec<_>>(), s.references, s.notes, s.unsure);
        for n in app.live_seeds() {
            for l in n.body.lines().filter(|l| l.contains("](person:")) {
                println!("  {l}");
            }
        }
        undo(&app).unwrap();
        assert!(before.iter().all(|b| app.load(&b.id).unwrap().body == b.body), "undo puts every note back");
        println!("undone; people left: {:?}", app.roster().farmers.iter().map(|f| &f.name).collect::<Vec<_>>());
    }
}
