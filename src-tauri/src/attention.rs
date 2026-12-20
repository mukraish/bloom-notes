//! What matters now, what you've set aside, and what went quiet.
//!
//! Attention is measured: opening a note, time spent in it, and the same for
//! notes linked to it, fading by half each week. It decides the order things
//! are shown in. Where something *stands* is different: only you put a topic
//! or note in focus, or set it aside because there's no time for it. Anything
//! you've done neither with, and haven't touched in three weeks, went quiet.

use crate::app::{is_draft, summarize, App};
use crate::error::{Error, Result};
use crate::garden::{HARVEST_PLOT, ONE_ON_ONE_PLOT};
use crate::model::{BedKind, BedMeta, Seed, SeedSummary, Sprout};
use crate::text;
use chrono::{DateTime, NaiveDate, Utc};
use serde::Serialize;
use std::collections::HashMap;

pub const NOW: &str = "now";
pub const LATER: &str = "later";
/// Untouched this long, with nobody having decided anything: it went quiet.
const QUIET_DAYS: i64 = 21;
/// In focus this long without being touched: worth asking about.
const STALLED_DAYS: i64 = 14;
/// Attention worth showing first without being asked.
const WARM: f32 = 3.0;
/// How much of a linked note's attention counts for this one.
const SHARED: f32 = 0.25;

#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Standing {
    /// You put it in focus.
    Focus,
    Open,
    /// You want to, but not now.
    Later,
    /// Nobody decided; it just stopped.
    Quiet,
}

#[derive(Debug, Clone, Serialize)]
pub struct NoteLook {
    pub standing: Standing,
    pub heat: f32,
    pub days_quiet: i64,
    /// Set on the note itself, rather than coming from its topic.
    pub own: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct TopicLook {
    /// "plot/bed"
    pub key: String,
    pub title: String,
    pub standing: Standing,
    pub heat: f32,
    /// Not in focus, but you keep coming back to it.
    pub drawn: bool,
    pub days_quiet: i64,
    pub notes: usize,
    pub open: usize,
    pub until: Option<String>,
    pub why: Option<String>,
    /// The notes you use most in it.
    pub top: Vec<SeedSummary>,
}

#[derive(Debug, Clone, Serialize)]
pub struct RankedTodo {
    #[serde(flatten)]
    pub todo: Sprout,
    pub topic: Option<String>,
    /// "due", "focus", "open", "quiet" or "later".
    pub group: &'static str,
    /// Someone else said they'd do it.
    pub theirs: bool,
    /// Who it's owed to, or who owes it.
    pub people: Vec<String>,
    /// You said whose it is; otherwise it's Bloom's reading of the words.
    pub settled: bool,
    #[serde(skip)]
    score: f32,
}

#[derive(Debug, Clone, Serialize)]
pub struct Attention {
    pub topics: Vec<TopicLook>,
    pub notes: HashMap<String, NoteLook>,
    pub todos: Vec<RankedTodo>,
    /// Notes outside any topic, or worth showing on their own, warmest first.
    pub warm: Vec<SeedSummary>,
    /// Notes changed on two Macs at once, with both versions kept.
    pub versions: Vec<Versions>,
}

#[derive(Debug, Clone, Serialize)]
pub struct Versions {
    pub id: String,
    pub title: String,
    /// What's in the note now (from the backup).
    pub theirs: String,
    /// The copy with what this Mac had.
    pub copy: String,
    pub yours: String,
}

/// Something to take up when you have room for it.
#[derive(Debug, Clone, Serialize)]
pub struct Candidate {
    /// A note's id, or a topic's "plot/bed".
    pub target: String,
    pub title: String,
    pub topic: bool,
    /// Why it's offered, in plain words.
    pub because: String,
    /// The next thing to do in it, if it has one.
    pub step: Option<String>,
    pub snippet: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct NextUp {
    pub finish: Vec<Candidate>,
    pub pick_up: Vec<Candidate>,
    pub start: Vec<Candidate>,
    /// Set aside until a day that has come.
    pub back: Vec<Candidate>,
    pub in_focus: usize,
}

/// Where you were with something, for coming back to it.
#[derive(Debug, Clone, Serialize)]
pub struct WhereLeft {
    pub title: String,
    pub days_quiet: i64,
    pub last: Option<SeedSummary>,
    pub todos: Vec<Sprout>,
    pub most_used: Vec<SeedSummary>,
    /// Related notes from elsewhere, written since.
    pub since: Vec<SeedSummary>,
}

fn lock<T>(m: &std::sync::Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|p| p.into_inner())
}

fn days_since(iso: &str, now: DateTime<Utc>) -> i64 {
    DateTime::parse_from_rfc3339(iso).map_or(0, |t| (now - t.with_timezone(&Utc)).num_days().max(0))
}

/// A stance that still holds: "set aside until March" ends in March.
fn holds<'a>(focus: &'a Option<String>, until: &Option<String>, today: &str) -> Option<&'a str> {
    match focus.as_deref() {
        Some(LATER) if until.as_deref().is_some_and(|u| u <= today) => None,
        f => f,
    }
}

/// Put in focus in the last two weeks: give it a chance.
fn recently(since: &Option<String>) -> bool {
    since.as_deref().and_then(|d| NaiveDate::parse_from_str(d, "%Y-%m-%d").ok()).is_some_and(|d| (chrono::Local::now().date_naive() - d).num_days() < STALLED_DAYS)
}

fn plural(n: usize, one: &str) -> String {
    format!("{n} {one}{}", if n == 1 { "" } else { "s" })
}

fn quiet_for(days: i64) -> String {
    match days {
        0 => "today".into(),
        1 => "yesterday".into(),
        d if d < 60 => format!("{d} days ago"),
        d => format!("{} months ago", (d as f32 / 30.4).round() as i64),
    }
}

/// Who a to-do is between. "@Sam to send the quote" and "Sam will send the
/// quote" are Sam's; "Send Sam the quote" is yours, owed to Sam.
pub fn between(todo: &str, names: &[String]) -> (bool, Vec<String>) {
    let plain = text::plain_text(todo);
    let line = plain.trim().trim_start_matches('@');
    let lower = line.to_lowercase();
    let word = |hay: &str, name: &str| {
        hay.match_indices(name).any(|(i, m)| {
            let edge = |c: Option<char>| c.is_none_or(|c| !c.is_alphanumeric());
            edge(hay[..i].chars().next_back()) && edge(hay[i + m.len()..].chars().next())
        })
    };
    let mut people: Vec<String> = vec![];
    let mut theirs = plain.trim_start().starts_with('@') || todo.trim_start().starts_with("[@");
    for n in names {
        let full = n.to_lowercase();
        let first = full.split(' ').next().unwrap_or(&full).to_string();
        let called = if word(&lower, &full) { full } else if first.len() > 2 && word(&lower, &first) { first } else { continue };
        if let Some(rest) = lower.strip_prefix(&called) {
            let rest = rest.trim_start();
            if [" to ", " will ", "'ll ", "’ll ", " owes ", " is going to ", ": "].iter().any(|w| format!(" {rest}").starts_with(w) || rest.starts_with(w.trim_start())) {
                theirs = true;
            }
        }
        if !people.contains(n) {
            people.push(n.clone());
        }
    }
    if theirs && people.is_empty() {
        people.extend(line.split_whitespace().next().map(|w| w.trim_end_matches([',', ':']).to_string()));
    }
    (theirs, people)
}

/// A to-do in a few words, without the "due" its date leaves behind.
fn said(todo: &str) -> String {
    let t = text::plain_text(todo);
    let t = t.trim();
    let cut = [" due", " by", " on", " before"].iter().find_map(|w| t.strip_suffix(w)).unwrap_or(t);
    cut.trim_end().to_string()
}

/// Where the answer to "whose is this?" is kept.
fn whose(seed: &str, todo: &str, theirs: bool) -> String {
    format!("whose:{}:{seed}:{}", if theirs { "them" } else { "me" }, text::plain_inline(todo).to_lowercase())
}

struct Looked {
    seeds: Vec<Seed>,
    metas: HashMap<String, BedMeta>,
    notes: HashMap<String, NoteLook>,
    today: String,
}

fn key_of(s: &Seed) -> Option<String> {
    Some(format!("{}/{}", s.plot.as_deref()?, s.bed.as_deref()?))
}

impl App {
    /// Recent attention on each note, with a share of its linked notes'.
    pub fn heat(&self, seeds: &[Seed]) -> Result<HashMap<String, f32>> {
        let own = lock(&self.index).heat()?;
        let mut heat = own.clone();
        let mut pairs: Vec<(String, String)> = vec![];
        let by_title: HashMap<String, &str> = seeds.iter().map(|s| (s.title.trim().to_lowercase(), s.id.as_str())).collect();
        for s in seeds {
            pairs.extend(crate::links::wikilinks(&s.body).iter().filter_map(|t| by_title.get(&t.trim().to_lowercase())).map(|o| (s.id.clone(), o.to_string())));
        }
        pairs.extend(crate::connections::Connections::load(&lock(&self.garden).root).connection.into_iter().filter(|c| c.real()).map(|c| (c.a, c.b)));
        for p in &mut pairs {
            if p.0 > p.1 {
                std::mem::swap(&mut p.0, &mut p.1);
            }
        }
        pairs.sort();
        pairs.dedup();
        for (a, b) in pairs.iter().filter(|(a, b)| a != b) {
            for (to, from) in [(a, b), (b, a)] {
                if let Some(h) = own.get(from) {
                    *heat.entry(to.clone()).or_default() += h * SHARED;
                }
            }
        }
        Ok(heat)
    }

    /// Topics set aside, as "plot/bed", and whether a note is.
    pub fn set_aside(&self, garden: &crate::garden::Garden, s: &Seed, seen: &mut HashMap<String, bool>) -> bool {
        let today = chrono::Local::now().format("%Y-%m-%d").to_string();
        match holds(&s.focus, &s.focus_until, &today) {
            Some(LATER) => return true,
            Some(_) => return false,
            None => {}
        }
        let (Some(p), Some(b), Some(k)) = (&s.plot, &s.bed, key_of(s)) else { return false };
        *seen.entry(k).or_insert_with(|| garden.bed_meta(p, b).is_some_and(|m| holds(&m.focus, &m.focus_until, &today) == Some(LATER)))
    }

    fn look(&self) -> Result<Looked> {
        let now = Utc::now();
        let today = chrono::Local::now().format("%Y-%m-%d").to_string();
        let seeds: Vec<Seed> = self.live_seeds().into_iter().filter(|s| !is_draft(s) && !s.body.trim().is_empty()).collect();
        let heat = self.heat(&seeds)?;
        let visits = lock(&self.index).visits()?;
        let mut metas: HashMap<String, BedMeta> = HashMap::new();
        {
            let garden = lock(&self.garden);
            for s in &seeds {
                if let (Some(p), Some(b), Some(k)) = (&s.plot, &s.bed, key_of(s)) {
                    if !metas.contains_key(&k) {
                        let m = garden.bed_meta(p, b).unwrap_or_else(|| BedMeta { title: text::titleize(b), ..Default::default() });
                        metas.insert(k, m);
                    }
                }
            }
        }
        let notes = seeds
            .iter()
            .map(|s| {
                let days_quiet = days_since(&s.updated, now).min(visits.get(&s.id).map_or(i64::MAX, |v| days_since(v, now)));
                let heat = heat.get(&s.id).copied().unwrap_or(0.0);
                let own = holds(&s.focus, &s.focus_until, &today).or(s.mulched.then_some(LATER));
                let topic = key_of(s).and_then(|k| metas.get(&k)).and_then(|m| holds(&m.focus, &m.focus_until, &today));
                let standing = match own.or(topic) {
                    Some(NOW) => Standing::Focus,
                    Some(LATER) => Standing::Later,
                    // Kept and practice notes are meant to sit still.
                    _ if days_quiet >= QUIET_DAYS && heat < 0.5 && !s.kept && !s.practice => Standing::Quiet,
                    _ => Standing::Open,
                };
                (s.id.clone(), NoteLook { standing, heat, days_quiet, own: own.is_some() })
            })
            .collect();
        Ok(Looked { seeds, metas, notes, today })
    }

    fn topics_of(&self, l: &Looked) -> Result<Vec<TopicLook>> {
        let opened = lock(&self.index).topic_heat()?;
        let mut by: HashMap<String, Vec<&Seed>> = HashMap::new();
        for s in l.seeds.iter().filter(|s| s.plot.as_deref() != Some(ONE_ON_ONE_PLOT)) {
            if let Some(k) = key_of(s) {
                by.entry(k).or_default().push(s);
            }
        }
        let mut out: Vec<TopicLook> = by
            .into_iter()
            .map(|(key, mut seeds)| {
                let m = &l.metas[&key];
                let look = |s: &Seed| &l.notes[&s.id];
                let heat = seeds.iter().map(|s| look(s).heat).sum::<f32>() + opened.get(&key).copied().unwrap_or(0.0);
                let days_quiet = seeds.iter().map(|s| look(s).days_quiet).min().unwrap_or(0);
                let standing = match holds(&m.focus, &m.focus_until, &l.today) {
                    Some(NOW) => Standing::Focus,
                    Some(LATER) => Standing::Later,
                    _ if days_quiet >= QUIET_DAYS && heat < 0.5 => Standing::Quiet,
                    _ => Standing::Open,
                };
                seeds.sort_by(|a, b| look(b).heat.total_cmp(&look(a).heat).then_with(|| b.updated.cmp(&a.updated)));
                TopicLook {
                    title: m.title.clone(),
                    standing,
                    heat,
                    drawn: standing == Standing::Open && heat >= WARM,
                    days_quiet,
                    notes: seeds.len(),
                    open: seeds.iter().map(|s| text::sprouts(&s.id, "", None, &s.body).iter().filter(|p| !p.done).count()).sum(),
                    until: m.focus_until.clone().filter(|_| standing == Standing::Later),
                    why: m.focus_why.clone().filter(|_| standing == Standing::Later),
                    top: seeds.iter().filter(|s| look(s).heat >= 1.0).take(3).map(|s| summarize(s)).collect(),
                    key,
                }
            })
            .collect();
        let rank = |s: Standing| match s {
            Standing::Focus => 0,
            Standing::Open => 1,
            Standing::Later => 2,
            Standing::Quiet => 3,
        };
        out.sort_by(|a, b| rank(a.standing).cmp(&rank(b.standing)).then(b.heat.total_cmp(&a.heat)).then(a.days_quiet.cmp(&b.days_quiet)).then_with(|| a.title.cmp(&b.title)));
        Ok(out)
    }

    fn todos_of(&self, l: &Looked, topics: &[TopicLook]) -> Vec<RankedTodo> {
        let names: Vec<String> = self.roster().farmers.iter().map(|f| f.name.clone()).collect();
        let said = self.index.lock().unwrap_or_else(|p| p.into_inner()).dismissed().unwrap_or_default();
        let today = NaiveDate::parse_from_str(&l.today, "%Y-%m-%d").unwrap_or_default();
        let soon = (today + chrono::Duration::days(3)).to_string();
        let mut out = vec![];
        for s in &l.seeds {
            let look = &l.notes[&s.id];
            let topic = key_of(s).and_then(|k| topics.iter().find(|t| t.key == k));
            let warm = look.heat >= WARM || topic.is_some_and(|t| t.drawn);
            for p in text::sprouts(&s.id, &s.title, s.bed.as_deref(), &s.body).into_iter().filter(|p| !p.done && !p.text.trim().is_empty()) {
                let due = p.due.as_deref().is_some_and(|d| d <= soon.as_str());
                let group = if due {
                    "due"
                } else if look.standing == Standing::Later {
                    "later"
                } else if look.standing == Standing::Focus || warm {
                    "focus"
                } else if look.standing == Standing::Quiet {
                    "quiet"
                } else {
                    "open"
                };
                let late = p.due.as_deref().and_then(|d| NaiveDate::parse_from_str(d.get(..10)?, "%Y-%m-%d").ok()).map_or(0.0, |d| 60.0 - (d - today).num_days().clamp(-30, 60) as f32);
                let score = late
                    + (look.heat * 3.0).min(30.0)
                    + topic.map_or(0.0, |t| t.heat.min(15.0))
                    + if look.standing == Standing::Focus { 20.0 } else { 0.0 }
                    + match s.priority.as_deref() { Some("high") => 25.0, Some("low") => -25.0, _ => 0.0 }
                    - look.days_quiet.min(60) as f32 * 0.5;
                let (mut theirs, people) = between(&p.text, &names);
                let (me, them) = (said.contains(&whose(&s.id, &p.text, false)), said.contains(&whose(&s.id, &p.text, true)));
                if me || them {
                    theirs = them;
                }
                out.push(RankedTodo { topic: topic.map(|t| t.title.clone()), group, theirs, people, settled: me || them, score, todo: p });
            }
        }
        let rank = |g: &str| ["due", "focus", "open", "quiet", "later"].iter().position(|x| *x == g);
        out.sort_by(|a, b| rank(a.group).cmp(&rank(b.group)).then_with(|| if a.group == "due" { a.todo.due.cmp(&b.todo.due) } else { std::cmp::Ordering::Equal }).then(b.score.total_cmp(&a.score)).then_with(|| a.todo.line.cmp(&b.todo.line)));
        out
    }

    /// You said whose to-do it is. Remembered; the note's words stay as they are.
    pub fn set_whose(&self, seed: &str, todo: &str, theirs: bool) -> Result<()> {
        let i = self.index.lock().unwrap_or_else(|p| p.into_inner());
        i.forget(&whose(seed, todo, !theirs))?;
        i.dismiss(&whose(seed, todo, theirs))
    }

    pub fn attention(&self) -> Result<Attention> {
        let l = self.look()?;
        let topics = self.topics_of(&l)?;
        let todos = self.todos_of(&l, &topics);
        let mut warm: Vec<&Seed> = l.seeds.iter().filter(|s| l.notes[&s.id].standing != Standing::Later && (l.notes[&s.id].heat >= WARM || (l.notes[&s.id].standing == Standing::Focus && l.notes[&s.id].own))).collect();
        warm.sort_by(|a, b| {
            let pin = |s: &Seed| l.notes[&s.id].own && l.notes[&s.id].standing == Standing::Focus;
            pin(b).cmp(&pin(a)).then(l.notes[&b.id].heat.total_cmp(&l.notes[&a.id].heat))
        });
        let warm = warm.into_iter().take(6).map(summarize).collect();
        let versions = l
            .seeds
            .iter()
            .filter(|s| s.markers.iter().any(|m| m == crate::sync::TWO_VERSIONS))
            .filter_map(|c| {
                let o = l.seeds.iter().find(|o| c.vines.contains(&o.id))?;
                Some(Versions { id: o.id.clone(), title: o.title.clone(), theirs: o.body.clone(), copy: c.id.clone(), yours: c.body.clone() })
            })
            .collect();
        Ok(Attention { topics, todos, warm, versions, notes: l.notes })
    }

    /// Puts a topic ("plot/bed") or a note in focus, sets it aside, or neither.
    pub fn set_focus(&self, target: &str, focus: Option<&str>, until: Option<String>, why: Option<String>) -> Result<()> {
        if focus.is_some_and(|f| f != NOW && f != LATER) {
            crate::bail!("Unknown focus.");
        }
        let later = focus == Some(LATER);
        let until = until.filter(|u| later && NaiveDate::parse_from_str(u, "%Y-%m-%d").is_ok());
        let why = why.map(|w| w.trim().to_string()).filter(|w| later && !w.is_empty());
        let since = focus.map(|_| chrono::Local::now().format("%Y-%m-%d").to_string());
        if let Some((plot, bed)) = target.split_once('/') {
            let garden = lock(&self.garden);
            let mut m = garden.bed_meta(plot, bed).unwrap_or_else(|| BedMeta { title: text::titleize(bed), kind: BedKind::Topic, ..Default::default() });
            (m.focus, m.focus_until, m.focus_why, m.focus_since) = (focus.map(str::to_string), until, why, since);
            return garden.write_bed_meta(plot, bed, &m);
        }
        self.update(target, |s| {
            (s.focus, s.focus_until, s.focus_why, s.focus_since) = (focus.map(str::to_string), until, why, since);
            s.mulched = false;
            Ok(())
        })?;
        Ok(())
    }

    /// Brings something idle or set aside back into focus, and says where you were.
    pub fn revive(&self, target: &str) -> Result<WhereLeft> {
        let left = self.where_left(target)?;
        if !target.contains('/') && self.load(target)?.composted {
            self.set_composted(target, false)?;
        }
        self.set_focus(target, Some(NOW), None, None)?;
        // Notes in a topic that were set aside one by one stay that way.
        Ok(left)
    }

    pub fn where_left(&self, target: &str) -> Result<WhereLeft> {
        let l = self.look()?;
        let mut inside: Vec<&Seed> = l.seeds.iter().filter(|s| s.id == target || key_of(s).as_deref() == Some(target)).collect();
        if inside.is_empty() {
            let s = self.load(target).map_err(|_| Error::msg("That isn't here any more."))?;
            return Ok(WhereLeft { title: s.title.clone(), days_quiet: days_since(&s.updated, Utc::now()), last: Some(summarize(&s)), todos: vec![], most_used: vec![], since: vec![] });
        }
        inside.sort_by(|a, b| b.updated.cmp(&a.updated));
        let last = inside[0];
        let used = lock(&self.index).usage()?;
        let mut most: Vec<&&Seed> = inside.iter().filter(|s| s.id != last.id && used.get(&s.id).is_some_and(|u| u.visits_all >= 2.0)).collect();
        most.sort_by(|a, b| used[&b.id].visits_all.total_cmp(&used[&a.id].visits_all));
        let mut since: Vec<&Seed> = vec![];
        for s in inside.iter().take(4) {
            for v in lock(&self.index).similar(&s.id, 8, 0.6)? {
                if let Some(o) = l.seeds.iter().find(|o| o.id == v.id && o.updated > last.updated && !inside.iter().any(|i| i.id == o.id)) {
                    if !since.iter().any(|x| x.id == o.id) {
                        since.push(o);
                    }
                }
            }
        }
        Ok(WhereLeft {
            title: if target.contains('/') { l.metas.get(target).map(|m| m.title.clone()).unwrap_or_default() } else { last.title.clone() },
            days_quiet: inside.iter().map(|s| l.notes[&s.id].days_quiet).min().unwrap_or(0),
            last: Some(summarize(last)),
            todos: inside.iter().flat_map(|s| text::sprouts(&s.id, &s.title, s.bed.as_deref(), &s.body)).filter(|p| !p.done).take(6).collect(),
            most_used: most.into_iter().take(3).map(|s| summarize(s)).collect(),
            since: since.into_iter().take(3).map(summarize).collect(),
        })
    }

    /// Settles a note changed on two Macs: "yours", "theirs" or "both". The
    /// version you don't keep goes to the archive.
    pub fn settle_versions(&self, copy: &str, keep: &str) -> Result<()> {
        let c = self.load(copy)?;
        let unmark = |s: &mut Seed| s.markers.retain(|m| m != crate::sync::TWO_VERSIONS);
        if keep == "yours" {
            let Some(o) = c.vines.iter().find_map(|v| self.load(v).ok()) else { crate::bail!("The other version isn't here any more.") };
            let (mine, theirs) = (c.body.clone(), o.body.clone());
            self.update(&o.id, |s| {
                s.body = mine;
                s.updated = chrono::Local::now().to_rfc3339();
                Ok(())
            })?;
            self.update(copy, |s| {
                s.body = theirs;
                Ok(())
            })?;
        }
        self.update(copy, |s| {
            unmark(s);
            Ok(())
        })?;
        if keep != "both" {
            self.set_composted(copy, true)?;
        }
        Ok(())
    }

    /// For when you have room: what to finish, pick up again, or start.
    pub fn whats_next(&self) -> Result<NextUp> {
        let l = self.look()?;
        let topics = self.topics_of(&l)?;
        let todos = self.todos_of(&l, &topics);
        let used = lock(&self.index).usage()?;
        let mut seen = std::collections::HashSet::new();
        let finish = todos
            .iter()
            .filter(|t| !t.theirs && matches!(t.group, "due" | "focus" | "open") && seen.insert(t.todo.seed_id.clone()))
            .take(9)
            .map(|t| Candidate {
                target: t.todo.seed_id.clone(),
                title: t.todo.seed_title.clone(),
                topic: false,
                because: match (t.group, &t.topic) {
                    ("due", _) if t.todo.due.as_deref().is_some_and(|d| d < l.today.as_str()) => "Overdue".into(),
                    ("due", _) => "Due soon".into(),
                    ("focus", Some(n)) => format!("{n}: you’re on this now"),
                    ("focus", None) => "You keep coming back to it".into(),
                    (_, Some(n)) => n.clone(),
                    _ => "Open".into(),
                },
                step: Some(said(&t.todo.text)),
                snippet: String::new(),
            })
            .collect();

        let topic_card = |t: &TopicLook, because: String| {
            let mut inside: Vec<&Seed> = l.seeds.iter().filter(|s| key_of(s).as_deref() == Some(&t.key)).collect();
            inside.sort_by(|a, b| b.updated.cmp(&a.updated));
            let last = summarize(inside[0]);
            Candidate {
                target: t.key.clone(),
                title: t.title.clone(),
                topic: true,
                because,
                step: todos.iter().find(|p| !p.theirs && inside.iter().any(|s| s.id == p.todo.seed_id)).map(|p| said(&p.todo.text)),
                snippet: format!("Last note: {}", last.title),
            }
        };
        let note_card = |s: &Seed, because: String| Candidate {
            target: s.id.clone(),
            title: s.title.clone(),
            topic: false,
            because,
            step: text::sprouts(&s.id, "", None, &s.body).into_iter().find(|p| !p.done).map(|p| said(&p.text)),
            snippet: summarize(s).snippet,
        };
        let set_for = |since: &Option<String>, why: &Option<String>| {
            let ago = since.as_deref().and_then(|d| NaiveDate::parse_from_str(d, "%Y-%m-%d").ok()).map(|d| quiet_for((chrono::Local::now().date_naive() - d).num_days()));
            let base = ago.map_or("Set aside".to_string(), |a| format!("Set aside {a}"));
            why.as_ref().map_or(base.clone(), |w| format!("{base}: {w}"))
        };

        // Went quiet with something left in it. Past use and loose ends first.
        let past = |id: &str| used.get(id).map_or(0.0, |u| u.visits_all.min(20.0));
        let mut quiet: Vec<(f32, Candidate)> = topics
            .iter()
            .filter(|t| t.standing == Standing::Quiet && t.open > 0)
            .map(|t| {
                let worth = t.open as f32 * 2.0 + t.notes as f32 * 0.5 + l.seeds.iter().filter(|s| key_of(s).as_deref() == Some(&t.key)).map(|s| past(&s.id)).sum::<f32>() - t.days_quiet as f32 / 30.0;
                (worth, topic_card(t, format!("Last touched {}, {} still open", quiet_for(t.days_quiet), plural(t.open, "to-do"))))
            })
            .collect();
        quiet.extend(l.seeds.iter().filter(|s| l.notes[&s.id].standing == Standing::Quiet && s.plot.as_deref() != Some(ONE_ON_ONE_PLOT) && s.plot.as_deref() != Some(HARVEST_PLOT)).filter_map(|s| {
            // Its topic speaks for it when that went quiet too.
            if key_of(s).is_some_and(|k| topics.iter().any(|t| t.key == k && t.standing != Standing::Open)) {
                return None;
            }
            let open = text::sprouts(&s.id, "", None, &s.body).iter().filter(|p| !p.done).count();
            (open > 0 || past(&s.id) >= 3.0).then(|| (open as f32 * 2.0 + past(&s.id) - l.notes[&s.id].days_quiet as f32 / 30.0, note_card(s, format!("Last touched {}", quiet_for(l.notes[&s.id].days_quiet)))))
        }));
        quiet.sort_by(|a, b| b.0.total_cmp(&a.0));
        // You said you were on it, and you haven't been.
        let mut quiet: Vec<Candidate> = quiet.into_iter().map(|x| x.1).collect();
        for t in topics.iter().filter(|t| t.standing == Standing::Focus && t.days_quiet >= STALLED_DAYS && !recently(&l.metas[&t.key].focus_since)) {
            quiet.insert(0, topic_card(t, format!("In focus, but last touched {}. Still on it?", quiet_for(t.days_quiet))));
        }

        // What you said you'd want to do, longest waiting first.
        let mut start: Vec<(String, Candidate)> = vec![];
        let mut back = vec![];
        for (k, m) in l.metas.iter().filter(|(_, m)| m.focus.as_deref() == Some(LATER)) {
            let Some(t) = topics.iter().find(|t| &t.key == k) else { continue };
            if t.standing == Standing::Later {
                start.push((m.focus_since.clone().unwrap_or_default(), topic_card(t, set_for(&m.focus_since, &m.focus_why))));
            } else {
                back.push(topic_card(t, "You set it aside until now".into()));
            }
        }
        for s in &l.seeds {
            if s.focus.as_deref() == Some(LATER) && l.notes[&s.id].standing != Standing::Later {
                back.push(note_card(s, "You set it aside until now".into()));
            } else if (s.focus.as_deref() == Some(LATER) || s.mulched) && l.notes[&s.id].own {
                start.push((s.focus_since.clone().unwrap_or_else(|| s.updated.clone()), note_card(s, set_for(&s.focus_since, &s.focus_why))));
            }
        }
        start.sort_by(|a, b| a.0.cmp(&b.0).then_with(|| a.1.title.cmp(&b.1.title)));
        Ok(NextUp {
            finish,
            pick_up: quiet.into_iter().take(12).collect(),
            start: start.into_iter().take(12).map(|x| x.1).collect(),
            back,
            in_focus: topics.iter().filter(|t| t.standing == Standing::Focus).count(),
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::almanac::Almanac;
    use crate::index::{Index, ACTIVE_SECS, VISIT};

    fn garden(notes: &[(&str, Option<&str>, i64, &str)]) -> (tempfile::TempDir, App) {
        let tmp = tempfile::tempdir().unwrap();
        let g = crate::garden::Garden::open(tmp.path().to_path_buf()).unwrap();
        for (title, bed, age, body) in notes {
            let at = (Utc::now() - chrono::Duration::days(*age)).to_rfc3339();
            let mut s = Seed { id: title.to_lowercase().replace(' ', "-"), title: title.to_string(), created: at.clone(), updated: at, plot: bed.map(|_| "topics".into()), bed: bed.map(str::to_string), body: body.to_string(), ..Default::default() };
            g.write(&mut s).unwrap();
        }
        let app = App::new(Almanac { garden_path: tmp.path().to_string_lossy().into(), ..Default::default() }, Index::in_memory().unwrap()).unwrap();
        app.reindex().unwrap();
        (tmp, app)
    }

    #[test]
    fn attention_leads_and_a_note_shares_its_links_attention() {
        let (_t, app) = garden(&[("Plan", Some("launch"), 30, "- [ ] Write the rollback\n\n[[Contract]]"), ("Contract", Some("launch"), 30, "terms"), ("Memo", Some("misc"), 1, "- [ ] File it"), ("Old", Some("wifi"), 80, "- [ ] Chase the quote")]);
        for _ in 0..3 {
            lock(&app.index).record_activity("plan", VISIT, 1.0).unwrap();
        }
        lock(&app.index).record_activity("plan", ACTIVE_SECS, 900.0).unwrap();
        let a = app.attention().unwrap();
        assert_eq!(a.topics[0].key, "topics/launch");
        assert!(a.topics[0].drawn && a.notes["contract"].heat > 0.5 && a.notes["contract"].standing == Standing::Open);
        let groups: Vec<_> = a.todos.iter().map(|t| (t.todo.seed_id.as_str(), t.group)).collect();
        assert_eq!(groups, [("plan", "focus"), ("memo", "open"), ("old", "quiet")]);
        assert_eq!(a.warm[0].id, "plan");
    }

    #[test]
    fn set_aside_is_not_the_same_as_quiet_and_both_can_be_revived() {
        let (_t, app) = garden(&[("Api", Some("partner"), 2, "- [ ] Sketch it"), ("Wifi", Some("office"), 80, "- [ ] Chase the quote")]);
        app.set_focus("topics/partner", Some(LATER), None, Some("no one free".into())).unwrap();
        let a = app.attention().unwrap();
        assert_eq!(a.notes["api"].standing, Standing::Later);
        assert_eq!(a.notes["wifi"].standing, Standing::Quiet);
        assert!(app.plants().unwrap().0.iter().all(|p| p.id != "api"), "off the farm");
        let n = app.whats_next().unwrap();
        assert!(n.finish.is_empty() && n.pick_up[0].target == "topics/office" && n.start[0].because.ends_with("no one free"));
        let left = app.revive("topics/office").unwrap();
        assert!(left.days_quiet >= 79 && left.todos.len() == 1);
        app.revive("topics/partner").unwrap();
        let a = app.attention().unwrap();
        assert!(a.notes.values().all(|n| n.standing == Standing::Focus), "{:?}", a.notes);
        // Until a day that has come: it's offered again, not hidden.
        app.set_focus("wifi", Some(LATER), Some("2020-01-01".into()), None).unwrap();
        assert_eq!(app.whats_next().unwrap().back[0].target, "wifi");
    }

    #[test]
    fn knows_who_owes_whom() {
        let names = vec!["Sam Ortiz".to_string(), "Ana".to_string()];
        assert_eq!(between("Send Sam the quote", &names), (false, vec!["Sam Ortiz".into()]));
        assert_eq!(between("Sam to send the quote", &names), (true, vec!["Sam Ortiz".into()]));
        assert_eq!(between("Ana will tell Sam", &names).0, true);
        assert_eq!(between("Fix the banana page", &names), (false, vec![]));
        assert_eq!(between("@Lee send the file", &names), (true, vec!["Lee".into()]));
    }

    #[test]
    fn remembers_whose_a_todo_is_once_you_say() {
        let (_t, app) = garden(&[("Sync", Some("launch"), 1, "- [ ] [@Sam](person:sam) and the quote")]);
        let todo = |app: &App| app.attention().unwrap().todos[0].clone();
        let before = todo(&app);
        assert!(!before.settled);
        app.set_whose("sync", &before.todo.text, !before.theirs).unwrap();
        assert!(todo(&app).settled && todo(&app).theirs != before.theirs);
        assert_eq!(said("Renew passport due"), "Renew passport");
        app.set_whose("sync", &before.todo.text, before.theirs).unwrap();
        assert_eq!(todo(&app).theirs, before.theirs);
        assert!(app.load("sync").unwrap().body.contains("and the quote"), "the note is as you wrote it");
    }
}
