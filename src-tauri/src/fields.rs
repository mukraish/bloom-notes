//! A field (plot) at a glance: what it's for, what's in it, who's involved,
//! what's due, how it's doing, and how it ties to the rest of the garden.

use crate::app::App;
use crate::error::Result;
use crate::health::{Condition, Plant};
use crate::model::{BedSummary, Seed};
use crate::text;
use serde::Serialize;
use std::collections::HashMap;

#[derive(Debug, Clone, Serialize)]
pub struct FieldBed {
    pub key: String,
    pub title: String,
    pub notes: usize,
    pub open_sprouts: usize,
    pub needs_you: usize,
}

#[derive(Debug, Clone, Serialize)]
pub struct FieldNote {
    pub id: String,
    pub title: String,
    pub bed: String,
    pub updated: String,
    pub condition: Condition,
}

#[derive(Debug, Clone, Serialize)]
pub struct FieldTodo {
    pub seed_id: String,
    pub seed_title: String,
    pub text: String,
    pub due: Option<String>,
    pub overdue: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct FieldMeeting {
    pub seed_id: String,
    pub title: String,
    pub when: String,
    pub people: usize,
}

#[derive(Debug, Clone, Serialize)]
pub struct Tie {
    /// The other field's slug and title.
    pub key: String,
    pub title: String,
    /// How many roots run between them.
    pub roots: usize,
}

#[derive(Debug, Clone, Serialize)]
pub struct FieldInfo {
    pub key: String,
    pub title: String,
    /// What the strategy says this field is for, if it's one of its buckets.
    pub purpose: Option<String>,
    pub beds: Vec<FieldBed>,
    pub notes: usize,
    pub open_sprouts: usize,
    pub overdue_sprouts: usize,
    pub high_priority: usize,
    /// condition -> how many plants.
    pub health: Vec<(Condition, usize)>,
    pub needs_you: Vec<FieldNote>,
    pub recent: Vec<FieldNote>,
    pub todos: Vec<FieldTodo>,
    /// Most-mentioned people: (name, notes).
    pub people: Vec<(String, usize)>,
    pub themes: Vec<(String, usize)>,
    pub tickets: Vec<String>,
    pub meetings: Vec<FieldMeeting>,
    pub ties: Vec<Tie>,
    /// Notes written or edited per week, oldest first, for the last 8 weeks.
    pub weekly: Vec<usize>,
    /// The Gardener's summary (may be stale: see `summary.stale`).
    pub summary: BedSummary,
}

fn bump(map: &mut HashMap<String, usize>, k: String) {
    *map.entry(k).or_default() += 1;
}

fn top(map: HashMap<String, usize>, n: usize) -> Vec<(String, usize)> {
    let mut v: Vec<_> = map.into_iter().collect();
    v.sort_by(|a, b| b.1.cmp(&a.1).then(a.0.cmp(&b.0)));
    v.truncate(n);
    v
}

pub fn field_info(app: &App, plot: &str) -> Result<FieldInfo> {
    // The nursery is the seedbed: notes not in a bed yet.
    let nursery = plot == "nursery" || plot == "seedbed";
    let inside = |p: Option<&str>, bed: Option<&str>| if nursery { bed.is_none() } else { p == Some(plot) && bed.is_some() };
    let (plants, nudges, _) = app.plants()?;
    let seeds: Vec<Seed> = app.live_seeds().into_iter().filter(|s| inside(s.plot.as_deref(), s.bed.as_deref())).collect();
    let mine: Vec<&Plant> = plants.iter().filter(|p| inside(p.plot.as_deref(), p.bed.as_deref())).collect();
    let needy: std::collections::HashSet<&str> = nudges.iter().map(|n| n.seed_id.as_str()).collect();
    let bed_of = |p: &Plant| p.bed.clone().unwrap_or_default();

    let guide = app.almanac().strategy.guide();
    let bucket = guide.buckets.iter().find(|b| b.slug == plot);
    let title = if nursery { "Nursery".to_string() } else { bucket.map(|b| b.title.to_string()).unwrap_or_else(|| if plot == "one-on-ones" { "1:1s".into() } else { text::titleize(plot) }) };

    let mut beds: Vec<FieldBed> = vec![];
    for p in &mine {
        let key = if nursery { "seedbed".to_string() } else { format!("{plot}/{}", bed_of(p)) };
        let i = match beds.iter().position(|b| b.key == key) {
            Some(i) => i,
            None => {
                beds.push(FieldBed { title: app.bed_title(&key), key, notes: 0, open_sprouts: 0, needs_you: 0 });
                beds.len() - 1
            }
        };
        beds[i].notes += 1;
        beds[i].open_sprouts += p.open_sprouts;
        beds[i].needs_you += usize::from(needy.contains(p.id.as_str()));
    }
    beds.sort_by(|a, b| b.notes.cmp(&a.notes));
    let bed_titles: HashMap<String, String> = beds.iter().map(|b| (b.key.clone(), b.title.clone())).collect();
    let note = |p: &Plant| FieldNote {
        id: p.id.clone(),
        title: p.title.clone(),
        bed: bed_titles.get(&if nursery { "seedbed".to_string() } else { format!("{plot}/{}", bed_of(p)) }).cloned().unwrap_or_default(),
        updated: seeds.iter().find(|s| s.id == p.id).map(|s| s.updated.clone()).unwrap_or_default(),
        condition: p.condition,
    };

    let mut health: HashMap<Condition, usize> = HashMap::new();
    for p in &mine {
        *health.entry(p.condition).or_default() += 1;
    }
    let mut health: Vec<_> = health.into_iter().collect();
    health.sort_by(|a, b| b.1.cmp(&a.1));

    let mut recent: Vec<FieldNote> = mine.iter().map(|p| note(p)).collect();
    recent.sort_by(|a, b| b.updated.cmp(&a.updated));
    recent.truncate(6);
    let needs_you: Vec<FieldNote> = mine.iter().filter(|p| needy.contains(p.id.as_str())).map(|p| note(p)).take(6).collect();

    let mut todos: Vec<FieldTodo> = mine
        .iter()
        .flat_map(|p| p.open_items.iter().map(|o| FieldTodo { seed_id: p.id.clone(), seed_title: p.title.clone(), text: o.text.clone(), due: o.due.clone(), overdue: o.overdue }))
        .collect();
    todos.sort_by(|a, b| b.overdue.cmp(&a.overdue).then(a.due.is_none().cmp(&b.due.is_none())).then(a.due.cmp(&b.due)));
    todos.truncate(10);

    let (mut people, mut themes) = (HashMap::new(), HashMap::new());
    let mut tickets: Vec<String> = vec![];
    let mut meetings = vec![];
    for s in &seeds {
        let mut seen: Vec<String> = vec![];
        for n in s.soil.people.iter().map(|p| p.name.clone()).chain(s.soil.event.iter().flat_map(|e| e.attendees.iter().map(|a| a.name.clone()))) {
            if !n.trim().is_empty() && !seen.contains(&n) {
                seen.push(n.clone());
                bump(&mut people, n);
            }
        }
        for t in text::themes(&s.body) {
            bump(&mut themes, t);
        }
        for j in &s.soil.jira {
            let k = j.clone();
            if !tickets.contains(&k) {
                tickets.push(k);
            }
        }
        if let Some(e) = &s.soil.event {
            meetings.push(FieldMeeting { seed_id: s.id.clone(), title: e.title.clone(), when: e.start.clone(), people: e.attendees.len() });
        }
    }
    meetings.sort_by(|a, b| b.when.cmp(&a.when));
    meetings.truncate(6);

    // Roots that run out of this field, by where they go.
    let mut ties: HashMap<String, usize> = HashMap::new();
    for p in &mine {
        for l in &p.links {
            if let Some(other) = plants.iter().find(|o| o.id == l.id) {
                let op = if other.bed.is_none() { Some("nursery") } else { other.plot.as_deref() };
                if let Some(op) = op.filter(|op| *op != plot && !(nursery && *op == "nursery")) {
                    bump(&mut ties, op.to_string());
                }
            }
        }
    }
    let ties = top(ties, 6)
        .into_iter()
        .map(|(key, roots)| Tie { title: if key == "nursery" { "Nursery".into() } else { guide.buckets.iter().find(|b| b.slug == key).map(|b| b.title.to_string()).unwrap_or_else(|| text::titleize(&key)) }, key, roots })
        .collect();

    let now = chrono::Utc::now();
    let mut weekly = vec![0usize; 8];
    for s in &seeds {
        if let Ok(t) = chrono::DateTime::parse_from_rfc3339(&s.updated) {
            let weeks = (now - t.with_timezone(&chrono::Utc)).num_days() / 7;
            if (0..8).contains(&weeks) {
                weekly[7 - weeks as usize] += 1;
            }
        }
    }

    Ok(FieldInfo {
        key: plot.to_string(),
        purpose: if nursery { Some("New notes the Gardener hasn't placed in a bed yet.".into()) } else { bucket.map(|b| b.description.to_string()) },
        title,
        notes: mine.len(),
        open_sprouts: mine.iter().map(|p| p.open_sprouts).sum(),
        overdue_sprouts: mine.iter().map(|p| p.overdue_sprouts).sum(),
        high_priority: seeds.iter().filter(|s| s.priority.as_deref() == Some("high")).count(),
        beds,
        health,
        needs_you,
        recent,
        todos,
        people: top(people, 8),
        themes: top(themes, 8),
        tickets: tickets.into_iter().take(10).collect(),
        meetings,
        ties,
        weekly,
        summary: app.bed_summary(if nursery { "seedbed" } else { plot }, &plants)?,
    })
}

#[cfg(test)]
mod tests {
    use crate::app::App;

    #[tokio::test]
    async fn a_field_tells_its_story() {
        let dir = tempfile::tempdir().unwrap();
        let almanac = crate::almanac::Almanac { garden_path: dir.path().join("garden").to_string_lossy().into(), ..Default::default() };
        let app = App::new(almanac, crate::index::Index::in_memory().unwrap()).unwrap();
        let s = app.create(false, None, Some(crate::model::BedRef { plot: "shipping".into(), slug: "migration".into(), title: "Migration".into() })).await.unwrap();
        app.update(&s.id, |x| {
            x.body = "Cutover with @Sam Lee for PLAT-12 #cost-savings\n- [ ] Book the window".into();
            x.title = "Cutover plan".into();
            Ok(())
        })
        .unwrap();
        let f = super::field_info(&app, "shipping").unwrap();
        assert_eq!(f.notes, 1);
        assert_eq!(f.beds.len(), 1);
        assert_eq!(f.todos.len(), 1);
        assert!(f.themes.iter().any(|(t, _)| t == "cost-savings"), "{:?}", f.themes);
    }
}
