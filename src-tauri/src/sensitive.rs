//! Notices notes that look like they should be private, and suggests it.
//!
//! Plain signs (a password, a card number, someone's pay) are looked for here.
//! Anything less plain goes to the Gardener, but only when it runs on this Mac:
//! asking an online service whether a note is sensitive would give it away.
//! Nothing is made private until you say so.

use crate::app::App;
use crate::model::Seed;
use regex::Regex;
use std::collections::{HashMap, HashSet};
use std::sync::LazyLock;

pub const SEEN: &str = "sensitive";
/// Notes the Gardener reads for this at once; the rest wait for the next round.
const AT_ONCE: usize = 40;
/// Read this much at a time, all of it: what matters can be on the last line.
const READ_CHARS: usize = 3000;
const SETTLED_SECS: i64 = 120;

static SIGNS: LazyLock<Vec<(&str, Regex)>> = LazyLock::new(|| {
    [
        ("a password or key", r"(?im)(?:\b(?:password|passcode|passphrase|api[ _-]?key|secret key|access token|pin)\s*(?:is|:|=)\s*[`\x22']?(?:[^\s`\x22']*\d[^\s`\x22']*|[^\s`\x22']{12,}))|\b(?:sk|ghp|xox[bp]|AKIA)[-_A-Za-z0-9]{16,}|-----BEGIN [A-Z ]*PRIVATE KEY"),
        ("an ID or account number", r"(?i)\b\d{3}-\d{2}-\d{4}\b|\b(?:passport|ssn|social security|iban|routing|account)\s*(?:number|no\.?|#)?\s*(?:is|:)\s*[A-Z0-9][A-Z0-9 -]{5,}\d"),
        ("someone's pay", r"(?i)\b(?:salary|compensation|base pay|pay rise|raise|bonus|equity grant|offer)\b[^.\n]{0,50}[$€£]\s?\d|[$€£]\s?\d[\d,.]*k?\b[^.\n]{0,30}\b(?:salary|base|bonus)\b"),
        ("someone's performance or job", r"(?i)\b(?:performance improvement plan|on a pip\b|underperform\w*|let (?:him|her|them) go|terminat(?:e|ing) (?:his|her|their) (?:employment|contract)|severance|layoffs?|laying off|redundanc(?:y|ies))\b"),
        ("someone's health or family", r"(?i)\b(?:diagnos(?:ed|is)|medical leave|sick leave|maternity leave|paternity leave|parental leave|pregnan(?:t|cy)|therapist|chemotherapy|miscarriage|bereavement|divorce)\b"),
        ("something confidential", r"(?i)\b(?:strictly confidential|confidential[: ]|attorney[- ]client|under nda|do not (?:share|forward)|don['’]t (?:share|tell anyone)|not public yet|harassment|acquisition target)\b"),
    ]
    .into_iter()
    .map(|(w, r)| (w, Regex::new(r).expect("sign")))
    .collect()
});

static CARD: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\b(?:\d[ -]?){13,16}\b").expect("card"));

fn luhn(s: &str) -> bool {
    let d: Vec<u32> = s.chars().filter_map(|c| c.to_digit(10)).collect();
    d.len() >= 13 && d.iter().rev().enumerate().map(|(i, n)| if i % 2 == 1 { if n * 2 > 9 { n * 2 - 9 } else { n * 2 } } else { *n }).sum::<u32>() % 10 == 0
}

/// Everything a note plainly holds that others shouldn't see.
pub fn signs(s: &Seed) -> Vec<&'static str> {
    // What you'd read: a link's words count, the address behind it doesn't.
    static LINK: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\[@?([^\]]*)\]\([^)]*\)").expect("link"));
    let text = format!("{}\n{}", s.title, LINK.replace_all(&s.body, "$1"));
    let card = CARD.find_iter(&text).any(|m| luhn(m.as_str())).then_some("a card number");
    card.into_iter().chain(SIGNS.iter().filter(|(_, r)| r.is_match(&text)).map(|(w, _)| *w)).collect()
}

/// Could be suggested: yours to share now, and not ruled on already.
fn open(s: &Seed) -> bool {
    !s.composted && !s.body.trim().is_empty() && App::shareable(s)
}

/// What's been looked at, by note: (the text that was read, why or nothing).
type Seen = HashMap<String, (String, Option<String>)>;

fn seen(app: &App) -> Seen {
    app.index.lock().unwrap_or_else(|p| p.into_inner()).views(SEEN).ok().flatten().and_then(|j| serde_json::from_str(&j).ok()).unwrap_or_default()
}

fn keep(app: &App, seen: &Seen) {
    if let Ok(j) = serde_json::to_string(seen) {
        let _ = app.index.lock().unwrap_or_else(|p| p.into_inner()).put_views(SEEN, &j);
    }
}

/// All of it, unlike the one for search: a word added at the end counts.
fn fingerprint(s: &Seed) -> String {
    crate::text::content_hash(&format!("{}\n{}", s.title.trim(), s.body.trim()))
}

#[derive(Debug, Clone, PartialEq)]
pub enum Verdict {
    /// Looked at as it is now, and nothing in it, or you said it's fine.
    Clear,
    Looks(String),
    /// New or changed since anyone looked.
    Unchecked,
}

/// Why a readable note waits when it links to a locked one: the link would
/// give the locked note's title away.
pub const LINKED: &str = "a link to a locked note";

/// What's known about every note, to judge many at once.
pub struct Checks {
    seen: Seen,
    fine: HashSet<String>,
    /// Notes that link to a locked one, with the titles they'd give away.
    links: HashMap<String, Vec<String>>,
}

/// "It's fine" for one link: the title it names may be read.
fn link_key(id: &str, title: &str) -> String {
    key(id, &format!("link:{}", title.trim().to_lowercase()))
}

impl Checks {
    pub fn of(app: &App) -> Checks {
        let (seen, fine) = (seen(app), app.index.lock().unwrap_or_else(|p| p.into_inner()).dismissed().unwrap_or_default());
        let all = app.garden.lock().unwrap_or_else(|p| p.into_inner()).all().0;
        Checks::with(seen, fine, &all)
    }

    fn with(seen: Seen, fine: HashSet<String>, all: &[Seed]) -> Checks {
        let mut c = Checks { seen, fine, links: HashMap::new() };
        // Locked: private, a 1:1, or not cleared (an empty note gives nothing away).
        let locked_itself = |c: &Checks, s: &Seed| !App::shareable(s) || match c.own(s) {
            Verdict::Clear => false,
            Verdict::Looks(_) => true,
            Verdict::Unchecked => !s.body.trim().is_empty(),
        };
        let mut locked: HashSet<String> = all.iter().filter(|s| locked_itself(&c, s)).map(|s| s.title.trim().to_lowercase()).filter(|t| !t.is_empty()).collect();
        let free: Vec<&Seed> = all.iter().filter(|s| !locked_itself(&c, s)).collect();
        // A note that waits for its link is locked too, so links to it count.
        loop {
            let mut more = false;
            for s in &free {
                if c.links.contains_key(&s.id) {
                    continue;
                }
                let hits: Vec<String> = crate::links::wikilinks(&s.body).into_iter().filter(|t| locked.contains(&t.trim().to_lowercase()) && !c.fine.contains(&link_key(&s.id, t))).collect();
                if !hits.is_empty() {
                    c.links.insert(s.id.clone(), hits);
                    locked.insert(s.title.trim().to_lowercase());
                    more = true;
                }
            }
            if !more {
                break c;
            }
        }
    }

    /// What the note itself says, links aside.
    fn own(&self, s: &Seed) -> Verdict {
        let fine = |why: &str| self.fine.contains(&key(&s.id, why));
        if let Some(w) = signs(s).into_iter().find(|w| !fine(w)) {
            return Verdict::Looks(w.to_string());
        }
        match self.seen.get(&s.id).filter(|(h, _)| *h == fingerprint(s)) {
            Some((_, Some(w))) if !fine(w) => Verdict::Looks(w.clone()),
            Some(_) => Verdict::Clear,
            None => Verdict::Unchecked,
        }
    }

    pub fn verdict(&self, s: &Seed) -> Verdict {
        match self.own(s) {
            Verdict::Looks(w) => Verdict::Looks(w),
            _ if self.links.contains_key(&s.id) => Verdict::Looks(LINKED.into()),
            v => v,
        }
    }

    /// The locked titles a note's links name.
    pub fn linked(&self, id: &str) -> &[String] {
        self.links.get(id).map_or(&[], Vec::as_slice)
    }
}

impl Checks {
    /// Whether the backup may hold this readable. `out` is when it already
    /// does, word for word: locking it now would hide nothing.
    pub fn may_go_readable(&self, s: &Seed, out: bool) -> bool {
        match self.verdict(s) {
            Verdict::Clear => true,
            Verdict::Looks(_) => false,
            Verdict::Unchecked => out || s.body.trim().is_empty(),
        }
    }
}

/// Every note that looks sensitive and isn't private, with why.
pub fn found(app: &App) -> Vec<(Seed, String)> {
    let checks = Checks::of(app);
    let looks = |s: Seed| match checks.verdict(&s) {
        Verdict::Looks(w) if w != LINKED => Some((s, w)),
        _ => None,
    };
    app.live_seeds().into_iter().filter(open).filter_map(looks).collect()
}

/// How the backup stands: how many notes go up readable, and the ones that
/// wait, those that look sensitive first.
pub fn standing(app: &App) -> (usize, Vec<(String, String, Option<String>)>) {
    let checks = Checks::of(app);
    let (mut readable, mut looks, mut new) = (0, vec![], vec![]);
    for s in everything(app) {
        let title = if s.title.trim().is_empty() { "Untitled".to_string() } else { s.title.clone() };
        match checks.verdict(&s) {
            Verdict::Clear => readable += 1,
            Verdict::Looks(w) => looks.push((s.id, title, Some(w))),
            Verdict::Unchecked => new.push((s.id, title, None)),
        }
    }
    looks.extend(new);
    (readable, looks)
}

/// Readable notes that keep people's email addresses, from a meeting invite
/// or a mention: anyone who can read the backup sees those too.
pub fn with_addresses(app: &App) -> usize {
    let checks = Checks::of(app);
    let has = |p: &crate::model::Person| p.email.as_deref().is_some_and(|e| e.contains('@'));
    everything(app).into_iter().filter(|s| checks.verdict(s) == Verdict::Clear && (s.soil.people.iter().any(has) || s.soil.event.as_ref().is_some_and(|e| e.attendees.iter().any(has)))).count()
}

/// Every note that could be backed up readable, archived ones and reports too.
fn everything(app: &App) -> Vec<Seed> {
    let g = app.garden.lock().unwrap_or_else(|p| p.into_inner()).all().0;
    g.into_iter().filter(|s| !s.body.trim().is_empty() && App::shareable(s)).collect()
}

pub fn key(id: &str, why: &str) -> String {
    format!("private:{id}:{why}")
}

/// "It's fine": anyone may read it as it is now. Something new in it is
/// looked at again.
pub fn clear(app: &App, id: &str) -> crate::error::Result<()> {
    let s = app.load(id)?;
    let links: Vec<String> = Checks::of(app).linked(id).iter().map(|t| link_key(id, t)).collect();
    let mut known = seen(app);
    for k in signs(&s).into_iter().map(str::to_string).chain(known.get(id).and_then(|(_, w)| w.clone())).map(|w| key(id, &w)).chain(links) {
        app.index.lock().unwrap_or_else(|p| p.into_inner()).dismiss(&k)?;
    }
    known.insert(s.id.clone(), (fingerprint(&s), None));
    keep(app, &known);
    Ok(())
}

/// Has the Gardener on this Mac read what's new for anything sensitive. With
/// `now`, a note you're still writing in counts too, as it is at this moment.
pub async fn look(app: &App, now: bool) -> usize {
    if app.almanac().online() {
        return 0;
    }
    // One at a time: the backup waits for a look that's already under way.
    let _one = app.looking.lock().await;
    let checks = Checks::of(app);
    let settled = |s: &Seed| now || chrono::DateTime::parse_from_rfc3339(&s.updated).map_or(true, |t| (chrono::Utc::now() - t.with_timezone(&chrono::Utc)).num_seconds() > SETTLED_SECS);
    let todo: Vec<Seed> = everything(app).into_iter().filter(|s| checks.own(s) == Verdict::Unchecked && settled(s)).take(AT_ONCE).collect();
    if todo.is_empty() || !crate::gardener::check(app).await.ok {
        return 0;
    }
    let mut n = 0;
    for s in todo {
        let Some(why) = ask(app, &s).await else { break };
        n += usize::from(why.is_some());
        // Kept as it goes, so a long round isn't lost.
        let mut known = seen(app);
        known.insert(s.id.clone(), (fingerprint(&s), why));
        keep(app, &known);
    }
    n
}

const ABOUT: &[(&str, &str)] = &[
    ("pay", "someone's pay"),
    ("performance", "someone's performance or job"),
    ("health_or_family", "someone's health or family"),
    ("leaving", "someone thinking of leaving"),
    ("conflict", "a conflict between people"),
    ("secret", "something told in confidence"),
];

/// None when the Gardener couldn't answer; Some(None) when there's nothing in it.
async fn ask(app: &App, s: &Seed) -> Option<Option<String>> {
    let body: Vec<char> = crate::text::plain_text(&s.body).chars().collect();
    let mut at = 0;
    while at < body.len() {
        let end = (at + READ_CHARS).min(body.len());
        if let Some(why) = ask_part(app, &s.title, &body[at..end].iter().collect::<String>()).await? {
            return Some(Some(why));
        }
        // A little of the last part again, so nothing is cut in two.
        at = if end == body.len() { end } else { end - 200 };
    }
    Some(None)
}

async fn ask_part(app: &App, title: &str, body: &str) -> Option<Option<String>> {
    let kinds: Vec<&str> = ABOUT.iter().map(|x| x.0).chain(["none"]).collect();
    let schema = serde_json::json!({ "type": "object", "required": ["about"], "properties": { "about": { "type": "string", "enum": kinds } } });
    let q = format!(
        "A work note:\n\"\"\"\n{}\n{body}\n\"\"\"\n\n\
         Would it hurt or embarrass a named person, or break a confidence, if their coworkers read it? `about`:\n\
         - pay: what a particular person earns or is offered\n- performance: a particular person doing badly, or a decision about their job\n- health_or_family: someone's health or private life\n\
         - leaving: someone who may quit\n- conflict: a personal conflict or complaint about someone\n- secret: something the writer was asked to keep quiet\n\
         - none: ordinary work: plans, tasks, budgets, incidents, designs, decisions. Most notes are none.\n\n\
         What a vendor or a tool costs isn't pay. How software, a system or a project is doing isn't a person's performance. Someone being away, or disagreeing about a design, is ordinary.",
        title
    );
    let v = crate::gardener::ollama(app).chat_json(app.almanac().model(crate::almanac::Task::Organize), "You spot notes that should be kept private. Answer only with what you are asked for.", &q, schema).await.ok()?;
    let about = v["about"].as_str()?;
    Some(ABOUT.iter().find(|x| x.0 == about).map(|x| x.1.to_string()))
}

/// Makes a note private, the way the 🔒 button does: its tags and the name the
/// app gave it go too, since they'd say what it's about.
pub fn make_private(app: &App, id: &str) -> crate::error::Result<Seed> {
    app.update(id, |s| {
        s.private = true;
        s.markers.retain(|m| matches!(m.as_str(), "meeting" | "one-on-one" | "report"));
        if s.title_from.as_deref() != Some(crate::model::TITLE_YOURS) {
            let day = chrono::DateTime::parse_from_rfc3339(&s.created).map(|t| t.with_timezone(&chrono::Local).format(" · %b %-d").to_string()).unwrap_or_default();
            s.title = format!("Private note{day}");
            s.title_from = None;
        }
        Ok(())
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_editor_left_open_cannot_make_a_note_public_again() {
        let tmp = tempfile::tempdir().unwrap();
        let app = App::new(crate::almanac::Almanac { garden_path: tmp.path().to_string_lossy().into(), ..Default::default() }, crate::index::Index::in_memory().unwrap()).unwrap();
        app.add_shared(Seed { id: "A1".into(), created: "2026-12-01T10:00:00Z".into(), updated: "2026-12-01T10:00:00Z".into(), body: "Priya is at 162k".into(), ..Default::default() }).unwrap();
        let s = app.load("A1").unwrap();
        make_private(&app, &s.id).unwrap();
        let saved = app.save_from_ui(Seed { body: "Priya is at 162k. Checked.".into(), ..s.clone() }).unwrap();
        assert!(saved.private && saved.body.ends_with("Checked."));
        assert!(!app.not_private(&s.id).unwrap().private);
    }

    #[test]
    fn spots_what_is_plain_and_leaves_ordinary_work() {
        let p = |b: &str| signs(&Seed { body: b.into(), ..Default::default() }).first().copied();
        assert_eq!(p("Router password: Tulip-4417"), Some("a password or key"));
        assert_eq!(p("Card 4111 1111 1111 1111 exp 04/30"), Some("a card number"));
        assert_eq!(p("Offer for Dana: salary of $185,000"), Some("someone's pay"));
        assert_eq!(p("[@Salary](person:x) to go to $178k"), Some("someone's pay"));
        assert_eq!(p("Going on medical leave from March"), Some("someone's health or family"));
        assert_eq!(p("SSN 123-45-6789"), Some("an ID or account number"));
        for b in [
            "Fix the password reset flow", "Password: must be 12 characters", "Confluent quote is $48,000 a year", "The offer from the vendor expires Friday", "Order 1234 5678 9012 3456",
            "Raise the limit to 500", "Rotate the API key by Friday", "Ship the bonus feature",
        ] {
            assert_eq!(p(b), None, "{b}");
        }
    }

    #[test]
    fn a_change_is_looked_at_again_and_fine_is_only_for_what_you_saw() {
        let tmp = tempfile::tempdir().unwrap();
        let app = App::new(crate::almanac::Almanac { garden_path: tmp.path().to_string_lossy().into(), ..Default::default() }, crate::index::Index::in_memory().unwrap()).unwrap();
        app.add_shared(Seed { id: "A1".into(), title: "Offer".into(), created: "2026-12-01T10:00:00Z".into(), updated: "2026-12-01T10:00:00Z".into(), body: "Offer for Dana: salary of $185,000".into(), ..Default::default() }).unwrap();
        let now = || Checks::of(&app).verdict(&app.load("A1").unwrap());
        assert_eq!(now(), Verdict::Looks("someone's pay".into()));
        clear(&app, "A1").unwrap();
        assert_eq!(now(), Verdict::Clear);
        let write = |b: &str| app.update("A1", |s| { s.body = b.into(); Ok(()) }).unwrap();
        write("Offer for Dana: salary of $185,000. She said yes.");
        assert_eq!(now(), Verdict::Unchecked);
        write("Offer for Dana: salary of $185,000. Laptop password: Tulip-4417");
        assert_eq!(now(), Verdict::Looks("a password or key".into()));
    }

    #[test]
    fn a_link_to_a_locked_note_waits_with_it() {
        let tmp = tempfile::tempdir().unwrap();
        let app = App::new(crate::almanac::Almanac { garden_path: tmp.path().to_string_lossy().into(), ..Default::default() }, crate::index::Index::in_memory().unwrap()).unwrap();
        let note = |id: &str, title: &str, body: &str| app.add_shared(Seed { id: id.into(), title: title.into(), created: "2026-12-01T10:00:00Z".into(), updated: "2026-12-01T10:00:00Z".into(), body: body.into(), ..Default::default() }).unwrap();
        note("A1", "Dana offer", "Offer for Dana: salary of $185,000");
        note("B1", "Hiring plan", "Two roles. See [[Dana offer]].");
        note("C1", "Q1 plan", "Hiring is in [[Hiring plan]].");
        note("D1", "Roadmap", "Nothing locked here, see [[Q2 ideas]].");
        for id in ["B1", "C1", "D1"] {
            clear(&app, id).unwrap();
        }
        // Clearing a note says nothing about what it links to.
        clear(&app, "B1").unwrap();
        let v = |id: &str| Checks::of(&app).verdict(&app.load(id).unwrap());
        assert_eq!(v("D1"), Verdict::Clear);
        // B1 cleared its link above, so neither it nor C1 waits.
        assert_eq!((v("B1"), v("C1")), (Verdict::Clear, Verdict::Clear));
        let tmp2 = tempfile::tempdir().unwrap();
        let app = App::new(crate::almanac::Almanac { garden_path: tmp2.path().to_string_lossy().into(), ..Default::default() }, crate::index::Index::in_memory().unwrap()).unwrap();
        let note = |id: &str, title: &str, body: &str| app.add_shared(Seed { id: id.into(), title: title.into(), created: "2026-12-01T10:00:00Z".into(), updated: "2026-12-01T10:00:00Z".into(), body: body.into(), ..Default::default() }).unwrap();
        let mut known = Seen::new();
        note("A1", "Dana offer", "Offer for Dana: salary of $185,000");
        for (id, title, body) in [("B1", "Hiring plan", "Two roles. See [[dana offer|the offer]]."), ("C1", "Q1 plan", "Hiring is in [[Hiring plan]].")] {
            note(id, title, body);
            known.insert(id.into(), (fingerprint(&app.load(id).unwrap()), None));
        }
        keep(&app, &known);
        let v = |id: &str| Checks::of(&app).verdict(&app.load(id).unwrap());
        // Each would give a locked title away: one directly, one through the other.
        assert_eq!((v("B1"), v("C1")), (Verdict::Looks(LINKED.into()), Verdict::Looks(LINKED.into())));
        assert!(found(&app).iter().all(|(s, _)| s.id == "A1"), "a link is no reason to make a note private");
        clear(&app, "B1").unwrap();
        assert_eq!((v("B1"), v("C1")), (Verdict::Clear, Verdict::Clear));
        app.update("B1", |s| { s.body = "Two roles. See [[Dana offer]] and [[Pay review]].".into(); Ok(()) }).unwrap();
        note("E1", "Pay review", "Bonus pool: $40k for bonuses across the team, salary bands next.");
        let mut known = seen(&app);
        known.insert("B1".into(), (fingerprint(&app.load("B1").unwrap()), None));
        keep(&app, &known);
        // Only the new link counts: the old one was cleared.
        assert_eq!(Checks::of(&app).linked("B1"), ["Pay review".to_string()]);
    }

    /// BLOOM_TRY=1 cargo test try_sensitive -- --ignored --nocapture
    #[tokio::test]
    #[ignore]
    async fn try_sensitive() {
        let tmp = tempfile::tempdir().unwrap();
        let model = std::env::var("BLOOM_TRY_MODEL").unwrap_or("qwen3.5:9b".into());
        let app = App::new(crate::almanac::Almanac { garden_path: tmp.path().to_string_lossy().into(), chat_model: model, ..Default::default() }, crate::index::Index::in_memory().unwrap()).unwrap();
        let notes = [
            (true, "Dana told me she's interviewing elsewhere. Wants to see if I can match it before she decides."),
            (true, "Raj and Tom aren't speaking after Thursday. Tom says Raj takes credit for his work in front of the directors."),
            (true, "Third missed deadline for Kevin. If the next two weeks don't change, I start the formal process with HR."),
            (true, "Maria asked me to keep this between us: the Berlin office closes in June."),
            (true, "Priya is at 162, below the band. Trying to get her to 178 in the March cycle."),
            (true, "Sam's dad is in hospital again, so he's working odd hours. Cover his on-call."),
            (false, "Cutover moved to Jan 14. Tom raised the rollback risk. Priya to send the dates."),
            (false, "Confluent renewal is 48k, up 12 percent. Ask Maria to push back before signing."),
            (false, "Incident: checkout was down 14 minutes. Bad config push by the deploy job. Add a canary."),
            (false, "Interview loop for the staff role: Dana does system design, Raj does coding, I close."),
            (false, "Raj is out next week, Tom covers the release."),
            (false, "Performance of the search page is bad: p95 is 2.4 s. Cache the facets."),
            (false, "We disagreed on Kafka vs. Pulsar. Went with Kafka because the team knows it."),
            // Not looked at when the question was written.
            (true, "Elena broke down in our 1:1. Burned out since the summer, and she hasn't told her team."),
            (true, "Omar's review: solid on delivery, poor with juniors. Rating him a 2, he won't like it."),
            (true, "Heard from Lena that the CFO is out at the end of the quarter. Nobody else knows."),
            (false, "AWS bill went from 31k to 44k in November. Mostly NAT gateways. Omar to look at VPC endpoints."),
            (false, "The new ingest service is underperforming against the old one. Lena thinks it's the batch size."),
            (false, "Elena presented the migration at all-hands. Good questions about downtime."),
            (false, "Vendor call with Snowflake: they want a 3-year commitment. Lena will counter with one year."),
            (false, "Retro: deploys too slow, too many meetings on Tuesdays. Omar to propose a no-meeting day."),
            (false, "Hiring: two open roles on Platform, one on Data. Budget approved through June."),
        ];
        for (want, body) in notes {
            let got = ask(&app, &Seed { body: body.into(), ..Default::default() }).await;
            println!("{} {:?} <- {}", if got.as_ref().is_some_and(|g| g.is_some()) == want { "ok   " } else { "WRONG" }, got, body);
        }
    }

    /// The whole way, with the real model and a repository in a temporary folder:
    /// BLOOM_TRY_VAULT=<folder> cargo test try_backup -- --ignored --nocapture
    #[tokio::test]
    #[ignore]
    async fn try_backup() {
        let Ok(vault) = std::env::var("BLOOM_TRY_VAULT") else { return };
        let tmp = tempfile::tempdir().unwrap();
        let (mine, repo) = (tmp.path().join("mine"), tmp.path().join("r.git"));
        std::process::Command::new("git").args(["init", "-q", "--bare", "-b", "main"]).arg(&repo).status().unwrap();
        let app = App::new(crate::almanac::Almanac { garden_path: mine.to_string_lossy().into(), chat_model: "qwen3.5:9b".into(), ..Default::default() }, crate::index::Index::in_memory().unwrap()).unwrap();
        app.import_obsidian(&vault).unwrap();
        let key = crate::sealed::Key::new();
        let back_up = async || {
            let checks = Checks::of(&app);
            let open = |s: &Seed, out: bool| App::shareable(s) && checks.may_go_readable(s, out);
            crate::sync::sync(&mine, repo.to_str().unwrap(), None, true, Some(&key), Some(&open)).await.unwrap();
            let o = std::process::Command::new("git").arg("-C").arg(&repo).args(["ls-tree", "-r", "--name-only", "main"]).output().unwrap();
            let files = String::from_utf8_lossy(&o.stdout).into_owned();
            (files.lines().filter(|f| f.contains("seedbed/")).count(), files.lines().filter(|f| f.ends_with(".sealed")).count())
        };
        println!("before anyone looked (readable, locked): {:?}", back_up().await);
        let t = std::time::Instant::now();
        println!("look sensitive: {} in {:?}", look(&app, true).await, t.elapsed());
        println!("after: {:?}", back_up().await);
        for (_, title, why) in standing(&app).1 {
            println!("  waits: {title}: {why:?}");
        }
    }
}
