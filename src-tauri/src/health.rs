//! How each seed looks in the Garden view.
//!
//! * Stage: seed → seedling → sprouting → growing → budding → bloomed, from
//!   how much is written and how many of its sprouts are done.
//! * Sunlight: how recently you opened it. Water: how recently you edited it.
//! * Condition: thriving, or a sign it needs you: thirsty, wilting, rotting,
//!   overgrown (needs pruning), gone to seed (done; ready to compost) or dormant.
//! * Form: what kind of plant, from how connected the seed is. A seed many
//!   others relate to (notes, Jira tickets, meetings, pages) is a tree; a few
//!   connections make a flower; one or none, a single fruit on the vine.

use crate::model::Seed;
use crate::text;
use chrono::{DateTime, Utc};
use serde::Serialize;
use std::collections::HashMap;

#[derive(Debug, Clone, Copy, Serialize, PartialEq, Eq)]
#[serde(rename_all = "kebab-case")]
pub enum Stage {
    Seed,
    Seedling,
    Sprouting,
    Growing,
    Budding,
    Bloomed,
}

#[derive(Debug, Clone, Copy, Serialize, PartialEq, Eq, Hash)]
#[serde(rename_all = "kebab-case")]
pub enum Condition {
    Thriving,
    Thirsty,
    Wilting,
    Rotting,
    Overgrown,
    GoneToSeed,
    Dormant,
}

#[derive(Debug, Clone, Copy, Serialize, PartialEq, Eq)]
#[serde(rename_all = "kebab-case")]
pub enum Form {
    Fruit,
    Flower,
    Tree,
}

/// How alike two seeds' embeddings must be to count as connected. Lower than
/// this, nearly everything in a garden looks related.
pub const RELATED_SCORE: f32 = 0.65;
const FLOWER_AT: usize = 2;
const TREE_AT: usize = 5;

impl Form {
    pub fn from_connections(n: usize) -> Form {
        if n >= TREE_AT {
            Form::Tree
        } else if n >= FLOWER_AT {
            Form::Flower
        } else {
            Form::Fruit
        }
    }
}

/// What a seed points at on its own: Jira tickets, Confluence pages, its
/// meeting, and beds it links to. Related seeds are counted separately.
pub fn references(seed: &Seed) -> usize {
    let mut jira: std::collections::HashSet<String> = seed.soil.jira.iter().cloned().collect();
    jira.extend(text::jira_keys(&seed.body));
    jira.len() + seed.soil.confluence.len() + usize::from(seed.soil.event.is_some()) + text::bed_refs(&seed.body).len()
}

/// Another seed this one is closely related to (a root between them).
#[derive(Debug, Clone, Serialize)]
pub struct Link {
    pub id: String,
    pub title: String,
    pub score: f32,
    /// What you said about it ("depends on"), and why.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub kind: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub why: Option<String>,
    /// You made this connection yourself.
    pub manual: bool,
    /// For one the Gardener found: what the two notes have in common.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub because: Option<String>,
}

/// An open sprout, as the plant card lists it.
#[derive(Debug, Clone, Serialize)]
pub struct OpenSprout {
    pub text: String,
    pub due: Option<String>,
    pub overdue: bool,
}

/// How many active seeds a garden can hold before it's too much to tend.
pub const CAPACITY: usize = 12;
/// Automatic ("reads alike") roots per plant; ones you make always show.
pub const AUTO_LINKS: usize = 3;

/// Notes that read alike, kept only when each is among the other's few
/// closest. In a garden about one subject most notes score high against
/// each other; this keeps the ties that stand out, and no note is a hub
/// just for being about the main subject.
pub fn mutual(related: HashMap<String, Vec<(String, f32)>>, alive: impl Fn(&str) -> bool) -> HashMap<String, Vec<(String, f32)>> {
    let top: HashMap<&String, Vec<&String>> = related
        .iter()
        .map(|(id, v)| (id, v.iter().filter(|(o, _)| alive(o)).take(AUTO_LINKS).map(|(o, _)| o).collect()))
        .collect();
    related
        .iter()
        .map(|(id, v)| {
            let keep = v
                .iter()
                .filter(|(o, _)| top.get(id).is_some_and(|t| t.contains(&o)) && top.get(o).is_some_and(|t| t.contains(&id)))
                .cloned()
                .collect();
            (id.clone(), keep)
        })
        .collect()
}

/// How many active seeds a garden holds comfortably: a dozen, or about six
/// a bed when there are more beds.
pub fn capacity(plants: &[Plant]) -> usize {
    let beds: std::collections::HashSet<(Option<&str>, Option<&str>)> = plants.iter().map(|p| (p.plot.as_deref(), p.bed.as_deref())).collect();
    CAPACITY.max(beds.len() * 6)
}

#[derive(Debug, Clone, Serialize)]
pub struct Plant {
    pub id: String,
    pub title: String,
    pub plot: Option<String>,
    pub bed: Option<String>,
    pub stage: Stage,
    pub condition: Condition,
    /// 0..1: 1 = opened today, 0 = not opened in two weeks.
    pub sunlight: f32,
    /// 0..1: 1 = edited today, 0 = not edited in three weeks.
    pub water: f32,
    pub open_sprouts: usize,
    pub done_sprouts: usize,
    pub overdue_sprouts: usize,
    pub days_since_edit: f32,
    pub days_since_visit: f32,
    /// Plain-language reasons for the condition, shown on hover.
    pub reasons: Vec<String>,
    /// Related seeds plus references (tickets, pages, meeting, beds).
    pub connections: usize,
    pub form: Form,
    /// Closely related seeds, strongest first: drawn as roots between plants.
    pub links: Vec<Link>,
    pub tickets: Vec<String>,
    pub meeting: Option<String>,
    /// Open sprouts, overdue first.
    pub open_items: Vec<OpenSprout>,
    /// What's going on with it, in a sentence or two.
    pub summary: String,
    /// What it is, in a word or two, for its sign in the garden.
    pub label: String,
    /// What to do about it.
    pub next_step: String,
    /// How much it deserves a place in the active garden; the least important
    /// are the first offered for mulching.
    pub importance: f32,
    /// Visits, search appearances and active time.
    pub usage: crate::model::Usage,
}

impl Plant {
    pub fn with_connections(mut self, n: usize) -> Plant {
        self.connections = n;
        self.form = Form::from_connections(n);
        self
    }

    /// Adds how much attention it's had; attention counts toward importance.
    pub fn with_usage(mut self, usage: crate::model::Usage) -> Plant {
        self.importance += usage.attention().min(10.0);
        self.usage = usage;
        self
    }

    /// Adds what the seed is connected to, then explains the plant.
    pub fn connect(mut self, links: Vec<Link>, seed: &Seed) -> Plant {
        let mut tickets: Vec<String> = seed.soil.jira.clone();
        for k in text::jira_keys(&seed.body) {
            if !tickets.contains(&k) {
                tickets.push(k);
            }
        }
        self.meeting = seed.soil.event.as_ref().map(|e| e.title.clone());
        self = self.with_connections(links.len() + references(seed));
        self.links = links;
        self.tickets = tickets;
        let (summary, next_step) = explain(&self, seed);
        self.summary = summary;
        self.next_step = next_step;
        self.importance = self.connections as f32
            + self.open_sprouts as f32 * 0.5
            + self.overdue_sprouts as f32 * 3.0
            + self.water * 4.0
            + self.sunlight * 2.0;
        self
    }
}

fn quote(t: &str) -> String {
    let t: String = t.chars().take(60).collect();
    format!("“{t}”")
}

/// A plain account of the plant: what's going on, and what to do.
fn explain(p: &Plant, seed: &Seed) -> (String, String) {
    let mut what = Vec::new();
    let mut ties = Vec::new();
    if !p.links.is_empty() {
        ties.push(plural(p.links.len(), "related seed"));
    }
    if !p.tickets.is_empty() {
        ties.push(plural(p.tickets.len(), "ticket"));
    }
    if p.meeting.is_some() {
        ties.push("a meeting".into());
    }
    let ties = match ties.len() {
        0 => String::new(),
        1 => ties[0].clone(),
        _ => format!("{} and {}", ties[..ties.len() - 1].join(", "), ties[ties.len() - 1]),
    };
    what.push(match p.form {
        Form::Tree => format!("A hub: {ties} grow from it."),
        Form::Flower if !ties.is_empty() => format!("Connected to {ties}."),
        _ if !ties.is_empty() => format!("A loose end: only {ties}."),
        _ => "A loose end: nothing else connects to it yet.".into(),
    });
    let total = p.open_sprouts + p.done_sprouts;
    if total > 0 {
        what.push(format!("{} of {} done.", p.done_sprouts, plural(total, "sprout")));
    }
    let edited = if p.days_since_edit < 1.0 { "Edited today.".to_string() } else { format!("Last edited {} ago.", ago(p.days_since_edit)) };
    what.push(edited);

    let first_open = p.open_items.first().map(|s| quote(&s.text));
    let overdue = p.open_items.iter().find(|s| s.overdue).map(|s| quote(&s.text));
    let next = match p.condition {
        Condition::Rotting => format!(
            "It's rotting: {}. Decide now: revive it, mulch it until it matters, or pull it.",
            if let Some(o) = &overdue { format!("{o} is long overdue") } else { format!("untouched for {}", ago(p.days_since_edit)) }
        ),
        Condition::Wilting => match &overdue {
            Some(o) => format!("{o} is past its date. Finish it, give it a new date, or drop it."),
            None => format!("It's drying out after {} without an edit. Move one sprout forward, or mulch it if it can wait.", ago(p.days_since_edit)),
        },
        Condition::Thirsty => format!(
            "It needs water: {}. Open it and take one step, or mulch it to rest.",
            first_open.as_deref().map(|f| format!("next up is {f}")).unwrap_or_else(|| "it has open sprouts".into())
        ),
        Condition::Overgrown if seed.markers.iter().any(|m| m == DUPLICATE_MARKER) => {
            "It looks almost the same as another seed. Graft them together so there's one place for this work.".into()
        }
        Condition::Overgrown if seed.body.len() > OVERGROWN_CHARS => {
            let words = text::plain_text(&seed.body).split_whitespace().count();
            format!("At about {words} words it's too much to take in. Prune it into one seed per section.")
        }
        Condition::Overgrown => format!("{} are crowding it. Pick the fruit to clear them.", plural(p.done_sprouts, "finished sprout")),
        Condition::GoneToSeed => "Everything in it is done. Compost it to clear the view.".into(),
        Condition::Dormant => "Nothing's happening here and nothing's left to do. Mulch it to clear the view.".into(),
        Condition::Thriving => match (&first_open, p.form) {
            (Some(f), _) => format!("Growing well. Next up: {f}."),
            (None, Form::Fruit) if p.links.is_empty() => "Healthy, but on its own. If it belongs with other work, graft it in.".into(),
            _ => "Growing well. Nothing needs you here.".into(),
        },
    };
    (what.join(" "), next)
}

pub const SUN_DAYS: f32 = 14.0;
pub const WATER_DAYS: f32 = 21.0;
const THIRSTY_DAYS: f32 = 7.0;
const WILT_DAYS: f32 = 21.0;
const ROT_DAYS: f32 = 60.0;
const DORMANT_DAYS: f32 = 45.0;
const SEEDED_DAYS: f32 = 30.0;
const OVERGROWN_CHARS: usize = 6000;
const OVERGROWN_DONE: usize = 12;
pub const DUPLICATE_MARKER: &str = "possible-duplicate";

fn days_between(earlier: &str, now: DateTime<Utc>) -> Option<f32> {
    let t = DateTime::parse_from_rfc3339(earlier).ok()?.with_timezone(&Utc);
    Some(((now - t).num_minutes() as f32 / 1440.0).max(0.0))
}

pub fn assess(seed: &Seed, last_visit: Option<&str>, now: DateTime<Utc>) -> Plant {
    let sprouts = text::sprouts(&seed.id, &seed.title, seed.bed.as_deref(), &seed.body);
    let open = sprouts.iter().filter(|s| !s.done).count();
    let done = sprouts.len() - open;
    let today = now.format("%Y-%m-%d").to_string();
    let overdue_by: Vec<f32> = sprouts
        .iter()
        .filter(|s| !s.done)
        .filter_map(|s| s.due.as_deref())
        .filter(|d| *d < today.as_str())
        .filter_map(|d| days_between(&format!("{d}T23:59:59Z"), now))
        .collect();

    let since_edit = days_between(&seed.updated, now).unwrap_or(0.0);
    // Editing a seed means you looked at it, so a visit is at least as recent.
    let since_visit = last_visit.and_then(|v| days_between(v, now)).map_or(since_edit, |v| v.min(since_edit));

    let words = text::plain_text(&seed.body).split_whitespace().count();
    let stage = if !sprouts.is_empty() {
        let ratio = done as f32 / sprouts.len() as f32;
        if open == 0 {
            Stage::Bloomed
        } else if ratio >= 0.5 {
            Stage::Budding
        } else {
            Stage::Sprouting
        }
    } else if words < 15 {
        Stage::Seed
    } else if words < 80 {
        Stage::Seedling
    } else {
        Stage::Growing
    };

    let mut reasons = Vec::new();
    let worst_overdue = overdue_by.iter().cloned().fold(0.0f32, f32::max);
    let condition = if open > 0 && (since_edit > ROT_DAYS || worst_overdue > 14.0) {
        reasons.push(if worst_overdue > 14.0 {
            format!("a sprout is {} days overdue", worst_overdue.round())
        } else {
            format!("{open} open sprouts, untouched for {} days", since_edit.round())
        });
        Condition::Rotting
    } else if open > 0 && (since_edit > WILT_DAYS || !overdue_by.is_empty()) {
        reasons.push(if !overdue_by.is_empty() {
            format!("{} overdue sprouts", overdue_by.len())
        } else {
            format!("{open} open sprouts, untouched for {} days", since_edit.round())
        });
        Condition::Wilting
    } else if seed.body.len() > OVERGROWN_CHARS || done >= OVERGROWN_DONE || seed.markers.iter().any(|m| m == DUPLICATE_MARKER) {
        if seed.body.len() > OVERGROWN_CHARS {
            reasons.push("long enough to split or trim".into());
        }
        if done >= OVERGROWN_DONE {
            reasons.push(format!("{done} finished sprouts to clear out"));
        }
        if seed.markers.iter().any(|m| m == DUPLICATE_MARKER) {
            reasons.push("looks like a duplicate of another seed".into());
        }
        Condition::Overgrown
    } else if stage == Stage::Bloomed && since_edit > SEEDED_DAYS {
        reasons.push("all done; ready to compost".into());
        Condition::GoneToSeed
    } else if open > 0 && since_edit > THIRSTY_DAYS {
        reasons.push(format!("open sprouts, not edited in {} days", since_edit.round()));
        Condition::Thirsty
    } else if open == 0 && stage != Stage::Bloomed && since_edit > DORMANT_DAYS {
        reasons.push("resting: nothing to do here".into());
        Condition::Dormant
    } else {
        Condition::Thriving
    };

    Plant {
        id: seed.id.clone(),
        title: seed.title.clone(),
        plot: seed.plot.clone(),
        bed: seed.bed.clone(),
        stage,
        condition,
        sunlight: (1.0 - since_visit / SUN_DAYS).clamp(0.0, 1.0),
        water: (1.0 - since_edit / WATER_DAYS).clamp(0.0, 1.0),
        open_sprouts: open,
        done_sprouts: done,
        overdue_sprouts: overdue_by.len(),
        days_since_edit: since_edit,
        days_since_visit: since_visit,
        reasons,
        connections: 0,
        form: Form::Fruit,
        links: vec![],
        tickets: vec![],
        meeting: None,
        open_items: {
            let mut items: Vec<OpenSprout> = sprouts
                .iter()
                .filter(|s| !s.done)
                .map(|s| OpenSprout { text: s.text.clone(), due: s.due.clone(), overdue: s.due.as_deref().is_some_and(|d| d < today.as_str()) })
                .collect();
            items.sort_by_key(|s| (!s.overdue, s.due.clone().unwrap_or_else(|| "9999".into())));
            items
        },
        summary: String::new(),
        label: String::new(),
        next_step: String::new(),
        importance: 0.0,
        usage: Default::default(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn now() -> DateTime<Utc> {
        DateTime::parse_from_rfc3339("2026-12-17T12:00:00Z").unwrap().with_timezone(&Utc)
    }

    fn seed(body: &str, days_ago: i64) -> Seed {
        let updated = (now() - chrono::Duration::days(days_ago)).to_rfc3339();
        Seed { id: "s".into(), created: updated.clone(), updated, body: body.into(), ..Default::default() }
    }

    #[test]
    fn connections_choose_the_plant() {
        assert_eq!(Form::from_connections(0), Form::Fruit);
        assert_eq!(Form::from_connections(1), Form::Fruit);
        assert_eq!(Form::from_connections(2), Form::Flower);
        assert_eq!(Form::from_connections(4), Form::Flower);
        assert_eq!(Form::from_connections(5), Form::Tree);
        assert_eq!(assess(&seed("x", 0), None, now()).with_connections(7).form, Form::Tree);

        let mut s = seed("[PLAT-1](jira:PLAT-1) and [PLAT-2](jira:PLAT-2), see [#q1](bed:q1)", 0);
        s.soil.jira = vec!["PLAT-1".into()];
        s.soil.event = Some(Default::default());
        assert_eq!(references(&s), 4, "2 tickets (one in both places), a bed and a meeting");
    }

    #[test]
    fn stages_follow_progress() {
        assert_eq!(assess(&seed("an idea", 0), None, now()).stage, Stage::Seed);
        assert_eq!(assess(&seed(&"word ".repeat(40), 0), None, now()).stage, Stage::Seedling);
        assert_eq!(assess(&seed(&"word ".repeat(120), 0), None, now()).stage, Stage::Growing);
        assert_eq!(assess(&seed("- [ ] a\n- [ ] b\n- [x] c", 0), None, now()).stage, Stage::Sprouting);
        assert_eq!(assess(&seed("- [ ] a\n- [x] b", 0), None, now()).stage, Stage::Budding);
        assert_eq!(assess(&seed("- [x] a\n- [x] b", 0), None, now()).stage, Stage::Bloomed);
    }

    #[test]
    fn neglect_shows() {
        assert_eq!(assess(&seed("- [ ] a", 1), None, now()).condition, Condition::Thriving);
        assert_eq!(assess(&seed("- [ ] a", 10), None, now()).condition, Condition::Thirsty);
        assert_eq!(assess(&seed("- [ ] a", 30), None, now()).condition, Condition::Wilting);
        assert_eq!(assess(&seed("- [ ] a", 90), None, now()).condition, Condition::Rotting);
        assert_eq!(assess(&seed("- [x] a", 40), None, now()).condition, Condition::GoneToSeed);
        assert_eq!(assess(&seed(&"word ".repeat(30), 50), None, now()).condition, Condition::Dormant);
        assert_eq!(assess(&seed(&"x".repeat(7000), 0), None, now()).condition, Condition::Overgrown);
    }

    #[test]
    fn overdue_sprouts_wilt_then_rot() {
        let p = assess(&seed("- [ ] ship it [Dec 15, 2026](date:2026-12-15)", 0), None, now());
        assert_eq!(p.condition, Condition::Wilting);
        assert_eq!(p.overdue_sprouts, 1);
        let p = assess(&seed("- [ ] ship it [Nov 1, 2026](date:2026-11-01)", 0), None, now());
        assert_eq!(p.condition, Condition::Rotting);
    }

    #[test]
    fn sun_and_water_fade() {
        let s = seed("hello", 7);
        let fresh = assess(&s, Some(&now().to_rfc3339()), now());
        assert_eq!(fresh.sunlight, 1.0);
        assert!((fresh.water - (1.0 - 7.0 / 21.0)).abs() < 0.01);
        let unvisited = assess(&s, None, now());
        assert!((unvisited.sunlight - 0.5).abs() < 0.01);
    }
}

// ------------------------------------------------------------------ nudges

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "kebab-case")]
pub enum NudgeAction {
    /// Open the seed (gives it sunlight; editing waters it).
    Open,
    /// Archive it: "pull it from the garden".
    Compost,
    /// Split a long seed into one seed per `##` section.
    PruneSplit,
    /// Remove finished sprouts (git history keeps them).
    PruneBloomed,
    /// Hide this nudge for a while.
    Snooze,
    /// Rest it: off the farm and out of the way until you edit it again.
    Mulch,
    /// Merge it into the seed it resembles (`other_id`).
    Graft,
}

#[derive(Debug, Clone, Serialize)]
pub struct Nudge {
    pub seed_id: String,
    pub condition: Condition,
    pub message: String,
    pub actions: Vec<NudgeAction>,
    /// For duplicates: the seed it resembles.
    pub other_id: Option<String>,
}

fn ago(days: f32) -> String {
    let d = days.round() as i64;
    match d {
        0 => "today".into(),
        1 => "a day".into(),
        2..=10 => format!("{d} days"),
        11..=24 => format!("{} weeks", (d as f32 / 7.0).round() as i64),
        25..=45 => "a month".into(),
        _ => format!("{} months", (d as f32 / 30.0).round() as i64),
    }
}

fn plural(n: usize, one: &str) -> String {
    if n == 1 {
        format!("1 {one}")
    } else {
        format!("{n} {one}s")
    }
}

/// A reminder in the Gardener's voice, or None if the plant is fine.
/// `other_title` names the seed a possible duplicate resembles.
pub fn nudge(p: &Plant, seed: &Seed, other: Option<(&str, &str)>) -> Option<Nudge> {
    use NudgeAction::*;
    let name = if p.title.trim().is_empty() { "An untitled seed".to_string() } else { format!("“{}”", p.title.trim()) };
    let (message, actions, other_id) = match p.condition {
        Condition::Thirsty => (
            format!(
                "You haven't watered {name} in {}. It still has {}. Give it some attention, or let it rest?",
                ago(p.days_since_edit),
                plural(p.open_sprouts, "open sprout")
            ),
            vec![Open, Mulch, Snooze],
            None,
        ),
        Condition::Wilting if p.overdue_sprouts > 0 => (
            format!("{name} is wilting: {} past {}. Reschedule, finish, or let go?", plural(p.overdue_sprouts, "sprout is"), if p.overdue_sprouts == 1 { "its date" } else { "their dates" })
                .replace("sprouts is", "sprouts are"),
            vec![Open, Compost, Snooze],
            None,
        ),
        Condition::Wilting => (
            format!(
                "You haven't watered {name} in {}. It's wilting with {}. Should it get some sunlight, or be pulled from the garden?",
                ago(p.days_since_edit),
                plural(p.open_sprouts, "open sprout")
            ),
            vec![Open, Mulch, Compost, Snooze],
            None,
        ),
        Condition::Rotting => (
            format!(
                "{name} is starting to rot: {} untended for {}. Revive it, or pull it from the garden?",
                plural(p.open_sprouts, "sprout"),
                ago(p.days_since_edit)
            ),
            vec![Open, Mulch, Compost],
            None,
        ),
        Condition::Overgrown if seed.markers.iter().any(|m| m == DUPLICATE_MARKER) => {
            let (oid, otitle) = other.unwrap_or(("", "another seed"));
            (
                format!("{name} looks a lot like “{otitle}”. Graft them into one, or compost one?"),
                if oid.is_empty() { vec![Open, Compost, Snooze] } else { vec![Graft, Open, Compost, Snooze] },
                (!oid.is_empty()).then(|| oid.to_string()),
            )
        }
        Condition::Overgrown if seed.body.len() > OVERGROWN_CHARS => {
            let words = text::plain_text(&seed.body).split_whitespace().count();
            let sections = seed.body.lines().filter(|l| l.starts_with("## ")).count();
            let mut actions = vec![Open];
            let offer = if sections >= 2 {
                actions.push(PruneSplit);
                format!(" I can split it into {sections} seeds, one per section.")
            } else {
                String::new()
            };
            actions.push(Snooze);
            (format!("{name} is overgrown (about {words} words). Should it be pruned?{offer}"), actions, None)
        }
        Condition::Overgrown => (
            format!("{name} has {} crowding it. Clear them out?", plural(p.done_sprouts, "finished sprout")),
            vec![PruneBloomed, Open, Snooze],
            None,
        ),
        Condition::GoneToSeed => (
            format!("Everything in {name} has bloomed. Compost it to keep the garden tidy?"),
            vec![Compost, Snooze],
            None,
        ),
        Condition::Thriving | Condition::Dormant => return None,
    };
    Some(Nudge { seed_id: p.id.clone(), condition: p.condition, message, actions, other_id })
}

/// When more seeds are active than a garden can hold, the quietest ones to
/// mulch first: least important, and never one with an overdue sprout.
pub fn mulch_suggestions(plants: &[Plant]) -> Vec<String> {
    let extra = plants.len().saturating_sub(capacity(plants));
    let mut quiet: Vec<&Plant> = plants.iter().filter(|p| p.overdue_sprouts == 0).collect();
    quiet.sort_by(|a, b| a.importance.total_cmp(&b.importance));
    quiet.into_iter().take(extra).map(|p| p.id.clone()).collect()
}

#[cfg(test)]
mod nudge_tests {
    use super::*;

    #[test]
    fn only_mutual_neighbours_tie() {
        // "hub" reads like everything; a, b and c each read most like hub,
        // but hub's closest are only a, b, c: so d (4th) loses its tie.
        let mut r: HashMap<String, Vec<(String, f32)>> = HashMap::new();
        r.insert("hub".into(), vec![("a".into(), 0.9), ("b".into(), 0.89), ("c".into(), 0.88), ("d".into(), 0.87)]);
        for x in ["a", "b", "c", "d"] {
            r.insert(x.into(), vec![("hub".into(), 0.9)]);
        }
        let m = mutual(r, |_| true);
        assert_eq!(m["hub"].len(), 3);
        assert!(m["d"].is_empty());
        assert_eq!(m["a"], vec![("hub".to_string(), 0.9)]);
    }

    #[test]
    fn speaks_plainly() {
        let now = DateTime::parse_from_rfc3339("2026-12-17T12:00:00Z").unwrap().with_timezone(&Utc);
        let updated = (now - chrono::Duration::days(30)).to_rfc3339();
        let s = Seed { id: "s".into(), title: "1:1 with Sarah".into(), created: updated.clone(), updated, body: "- [ ] a\n- [ ] b\n- [ ] c".into(), ..Default::default() };
        let p = assess(&s, None, now);
        let n = nudge(&p, &s, None).unwrap();
        assert_eq!(
            n.message,
            "You haven't watered “1:1 with Sarah” in a month. It's wilting with 3 open sprouts. Should it get some sunlight, or be pulled from the garden?"
        );
        assert_eq!(n.actions, vec![NudgeAction::Open, NudgeAction::Mulch, NudgeAction::Compost, NudgeAction::Snooze]);
    }

    #[test]
    fn explains_itself_and_suggests_what_to_rest() {
        let now = DateTime::parse_from_rfc3339("2026-12-17T12:00:00Z").unwrap().with_timezone(&Utc);
        let at = |days: i64| (now - chrono::Duration::days(days)).to_rfc3339();
        let s = Seed { id: "hub".into(), title: "Migration".into(), created: at(2), updated: at(2), body: "- [ ] Get sign-off [Dec 10, 2026](date:2026-12-10)\n- [x] Runbook\n[PLAT-1](jira:PLAT-1)".into(), ..Default::default() };
        let links: Vec<Link> = (0..5).map(|i| Link { id: format!("l{i}"), title: format!("L{i}"), score: 0.7, kind: None, why: None, manual: false, because: None }).collect();
        let p = assess(&s, None, now).connect(links, &s);
        assert_eq!(p.form, Form::Tree);
        assert_eq!(p.tickets, vec!["PLAT-1"]);
        assert!(p.summary.starts_with("A hub: 5 related seeds and 1 ticket grow from it."), "{}", p.summary);
        assert!(p.open_items[0].overdue);
        assert!(p.next_step.contains("“Get sign-off"), "{}", p.next_step);

        let quiet = Seed { id: "quiet".into(), title: "Old idea".into(), created: at(50), updated: at(50), body: "an idea".repeat(20), ..Default::default() };
        let mut plants = vec![p];
        plants.extend((0..CAPACITY).map(|i| assess(&Seed { id: format!("q{i}"), ..quiet.clone() }, None, now).connect(vec![], &quiet)));
        let suggested = mulch_suggestions(&plants);
        assert_eq!(suggested.len(), 1);
        assert_ne!(suggested[0], "hub", "the overdue hub is never offered for mulching");
    }

    #[test]
    fn offers_to_split_long_seeds() {
        let now = Utc::now();
        let body = format!("## One\n\n{}\n\n## Two\n\n{}", "word ".repeat(700), "word ".repeat(700));
        let s = Seed { id: "s".into(), title: "Big".into(), created: now.to_rfc3339(), updated: now.to_rfc3339(), body, ..Default::default() };
        let n = nudge(&assess(&s, None, now), &s, None).unwrap();
        assert!(n.message.contains("overgrown"), "{}", n.message);
        assert!(n.actions.contains(&NudgeAction::PruneSplit));
    }
}
