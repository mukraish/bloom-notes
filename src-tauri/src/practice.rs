//! Practice: notes you want to keep coming back to (communication tips,
//! principles, lessons) rather than finish. Each point in a practice note is a
//! card that comes back on Today, spaced out: practiced it, and it waits
//! longer next time (1, 3, 7, 14, 30, 60, 120 days); "need more" brings it
//! back tomorrow; "retire" stops it.

use crate::app::App;
use crate::error::Result;
use crate::model::Seed;
use crate::text;
use serde::Serialize;

const INTERVALS: [i64; 7] = [1, 3, 7, 14, 30, 60, 120];

#[derive(Debug, Clone, Serialize)]
pub struct PracticeCard {
    pub key: String,
    pub seed_id: String,
    pub seed_title: String,
    /// The point to practice (Markdown).
    pub text: String,
    /// Which point of how many in the note.
    pub n: usize,
    pub of: usize,
    /// Times practiced in a row.
    pub streak: i64,
    /// When it's next due (YYYY-MM-DD); today or earlier means now.
    pub due: String,
    pub new: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct PracticeNote {
    pub seed_id: String,
    pub title: String,
    pub cards: usize,
    pub due: usize,
    pub retired: usize,
    /// How settled it is: 0 new … 1 every point practiced for months.
    pub progress: f32,
    pub next_due: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct Practice {
    pub due: Vec<PracticeCard>,
    pub notes: Vec<PracticeNote>,
}

/// The points of a note: its top-level list items (with their sub-points),
/// or the whole note when it isn't a list. To-dos aren't practice.
pub fn points(body: &str) -> Vec<String> {
    let item = regex::Regex::new(r"^(?:[-*+]|\d+[.)])\s+(.*)$").unwrap();
    let mut out: Vec<String> = vec![];
    for line in body.lines() {
        let t = line.trim_end();
        if t.trim().is_empty() {
            continue;
        }
        let indented = line.starts_with("  ") || line.starts_with('\t');
        if !indented {
            if let Some(c) = item.captures(t.trim()) {
                let text = c[1].trim().to_string();
                if text.starts_with("[ ]") || text.starts_with("[x]") {
                    continue;
                }
                out.push(text);
                continue;
            }
        } else if let Some(last) = out.last_mut() {
            last.push('\n');
            last.push_str(t);
            continue;
        }
        // Indented list items under a heading-like line ("Communication\n - 1. …").
        if indented {
            if let Some(c) = item.captures(t.trim()) {
                let text = c[1].trim().trim_start_matches(|ch: char| ch.is_ascii_digit()).trim_start_matches(['.', ')']).trim().to_string();
                if !text.is_empty() && !text.starts_with("[ ]") {
                    out.push(text);
                }
            }
        }
    }
    if out.is_empty() {
        let whole: String = body.trim().chars().take(600).collect();
        if !whole.is_empty() {
            out.push(whole);
        }
    }
    // "1. Have a strong opening" -> "Have a strong opening".
    out.into_iter()
        .map(|p| {
            let p = p.trim();
            let stripped = p.trim_start_matches(|c: char| c.is_ascii_digit());
            if stripped.len() < p.len() && (stripped.starts_with(". ") || stripped.starts_with(") ")) {
                stripped[2..].to_string()
            } else {
                p.to_string()
            }
        })
        .collect()
}

pub fn card_key(seed_id: &str, point: &str) -> String {
    let norm: String = point.to_lowercase().split_whitespace().collect::<Vec<_>>().join(" ");
    format!("{seed_id}:{}", &text::content_hash(&norm)[..12])
}

fn today() -> String {
    chrono::Local::now().format("%Y-%m-%d").to_string()
}

fn cards_of(s: &Seed, states: &std::collections::HashMap<String, (String, i64, i64, bool)>) -> Vec<(PracticeCard, i64, bool)> {
    let pts = points(&s.body);
    let of = pts.len();
    pts.into_iter()
        .enumerate()
        .map(|(i, text)| {
            let key = card_key(&s.id, &text);
            let st = states.get(&key);
            let card = PracticeCard {
                key,
                seed_id: s.id.clone(),
                seed_title: s.title.clone(),
                text,
                n: i + 1,
                of,
                streak: st.map(|x| x.2).unwrap_or(0),
                due: st.map(|x| x.0.clone()).unwrap_or_else(today),
                new: st.is_none(),
            };
            (card, st.map(|x| x.1).unwrap_or(0), st.is_some_and(|x| x.3))
        })
        .collect()
}

/// What's due today (a few at a time, so it stays light) and every practice note.
pub fn practice(app: &App, limit: usize) -> Result<Practice> {
    let states = app.index.lock().unwrap_or_else(|p| p.into_inner()).practice_states()?;
    let today = today();
    let mut due = vec![];
    let mut notes = vec![];
    let mut new_today = 0;
    for s in app.live_seeds().iter().filter(|s| s.practice) {
        let cards = cards_of(s, &states);
        let live: Vec<&(PracticeCard, i64, bool)> = cards.iter().filter(|c| !c.2).collect();
        let due_here: Vec<&PracticeCard> = live.iter().map(|c| &c.0).filter(|c| c.due <= today).collect();
        let settled: f32 = live.iter().map(|c| (c.1 as f32 / 60.0).min(1.0)).sum::<f32>() / live.len().max(1) as f32;
        notes.push(PracticeNote {
            seed_id: s.id.clone(),
            title: s.title.clone(),
            cards: cards.len(),
            due: due_here.len(),
            retired: cards.len() - live.len(),
            progress: settled,
            next_due: live.iter().map(|c| c.0.due.clone()).min(),
        });
        for c in due_here {
            // New points come in gently: two a day across all notes.
            if c.new {
                if new_today >= 2 {
                    continue;
                }
                new_today += 1;
            }
            due.push(c.clone());
        }
    }
    // Overdue first, then the ones you've practiced least.
    due.sort_by(|a, b| a.due.cmp(&b.due).then(a.streak.cmp(&b.streak)).then(a.n.cmp(&b.n)));
    due.truncate(limit);
    notes.sort_by(|a, b| b.due.cmp(&a.due).then(a.title.cmp(&b.title)));
    Ok(Practice { due, notes })
}

/// Every card of one note, for practicing it now.
pub fn cards(app: &App, seed_id: &str) -> Result<Vec<PracticeCard>> {
    let states = app.index.lock().unwrap_or_else(|p| p.into_inner()).practice_states()?;
    let s = app.load(seed_id)?;
    Ok(cards_of(&s, &states).into_iter().filter(|c| !c.2).map(|c| c.0).collect())
}

/// "good" (practiced it), "again" (need more), "retire" or "restore".
pub fn review(app: &App, key: &str, result: &str) -> Result<String> {
    let ix = app.index.lock().unwrap_or_else(|p| p.into_inner());
    let states = ix.practice_states()?;
    let (interval, streak) = states.get(key).map(|s| (s.1, s.2)).unwrap_or((0, 0));
    let (next, streak, retired) = match result {
        "good" => (INTERVALS.iter().copied().find(|d| *d > interval).unwrap_or(*INTERVALS.last().unwrap()), streak + 1, false),
        "again" => (1, 0, false),
        "retire" => (interval, streak, true),
        "restore" => (1, streak, false),
        _ => crate::bail!("Unknown answer."),
    };
    let due = (chrono::Local::now() + chrono::Duration::days(next)).format("%Y-%m-%d").to_string();
    ix.set_practice(key, &due, next, streak, retired)?;
    Ok(due)
}

#[cfg(test)]
mod tests {
    use super::*;

    const NOTE: &str = "Communication\n - 1. Have A Strong Opening. Tell the audience what they'll be able to do.\n - 2. Say it 3 times - Make your main point three times.\n   introduce, show, return\n - 3. Use Props - Give people something to watch.\n- [ ] book a practice talk";

    #[test]
    fn each_point_is_a_card() {
        let p = points(NOTE);
        assert_eq!(p.len(), 3, "{p:?}");
        assert!(p[0].starts_with("Have A Strong Opening"));
        assert!(p[1].contains("introduce, show, return"), "sub-lines stay with their point");
        assert_eq!(points("Just one thought to remember."), vec!["Just one thought to remember."]);
        // A small edit to another point doesn't reset this one's schedule.
        assert_eq!(card_key("s", "Use Props"), card_key("s", "use  props"));
    }

    #[tokio::test]
    async fn practiced_points_wait_longer() {
        let dir = tempfile::tempdir().unwrap();
        let app = App::new(crate::almanac::Almanac { garden_path: dir.path().join("g").to_string_lossy().into(), ..Default::default() }, crate::index::Index::in_memory().unwrap()).unwrap();
        let s = app.create(false, None, None).await.unwrap();
        app.save_from_ui(Seed { body: NOTE.into(), practice: true, title: "Communication".into(), ..s.clone() }).unwrap();
        let p = practice(&app, 5).unwrap();
        assert_eq!(p.due.len(), 2, "new points come in two a day");
        assert_eq!(p.notes[0].cards, 3);
        let k = p.due[0].key.clone();
        let in_a_day = review(&app, &k, "good").unwrap();
        let again = review(&app, &k, "good").unwrap();
        assert!(again > in_a_day, "{in_a_day} then {again}");
        review(&app, &p.due[1].key, "retire").unwrap();
        let p = practice(&app, 5).unwrap();
        assert!(p.due.iter().all(|c| c.key != k));
        assert_eq!(p.notes[0].retired, 1);
    }
}
