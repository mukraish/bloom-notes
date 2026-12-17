//! How each seed looks in the Garden view.
//!
//! * Stage: seed → seedling → sprouting → growing → budding → bloomed, from
//!   how much is written and how many of its sprouts are done.
//! * Sunlight: how recently you opened it. Water: how recently you edited it.
//! * Condition: thriving, or a sign it needs you: thirsty, wilting, rotting,
//!   overgrown (needs pruning), gone to seed (done; ready to compost) or dormant.

use crate::model::Seed;
use crate::text;
use chrono::{DateTime, Utc};
use serde::Serialize;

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

#[derive(Debug, Clone, Copy, Serialize, PartialEq, Eq)]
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
            vec![Open, Snooze],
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
            vec![Open, Compost, Snooze],
            None,
        ),
        Condition::Rotting => (
            format!(
                "{name} is starting to rot: {} untended for {}. Revive it, or pull it from the garden?",
                plural(p.open_sprouts, "sprout"),
                ago(p.days_since_edit)
            ),
            vec![Open, Compost, Snooze],
            None,
        ),
        Condition::Overgrown if seed.markers.iter().any(|m| m == DUPLICATE_MARKER) => {
            let (oid, otitle) = other.unwrap_or(("", "another seed"));
            (
                format!("{name} looks a lot like “{otitle}”. Merge them, or compost one?"),
                vec![Open, Compost, Snooze],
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

#[cfg(test)]
mod nudge_tests {
    use super::*;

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
        assert_eq!(n.actions, vec![NudgeAction::Open, NudgeAction::Compost, NudgeAction::Snooze]);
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
