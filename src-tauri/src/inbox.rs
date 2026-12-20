//! 📬 From the Gardener: everything the Gardener proposes, in one place, so
//! nothing waits in a notification you might miss. Automation results,
//! weeds to pull (empty or thin notes, duplicates, notes that could rest,
//! mentions that could be links) and to-dos Tend Now suggested. Nothing
//! changes until you accept; what you dismiss doesn't come back.

use crate::app::App;
use crate::error::Result;
use crate::model::Seed;
use serde::Serialize;
use std::collections::HashSet;

/// How alike two notes must read to be called duplicates.
const DUPLICATE_SCORE: f32 = 0.95;
/// Days without an edit before a note could rest.
const QUIET_DAYS: i64 = 60;
/// Fewer words than this, and a note is "thin".
const THIN_WORDS: usize = 6;
/// At most this many of each kind of weed at once.
const PER_KIND: usize = 25;

#[derive(Debug, Clone, Serialize)]
pub struct Result_ {
    pub id: i64,
    pub automation: String,
    pub title: String,
    pub body: String,
    pub open: Option<serde_json::Value>,
    pub at: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct Weed {
    /// Stable, for dismissing: "dup:a:b", "empty:a"…
    pub key: String,
    /// "empty", "thin", "duplicate", "quiet", "unlinked" or "sensitive".
    pub kind: String,
    pub seed_id: String,
    pub title: String,
    pub other_id: Option<String>,
    pub other_title: Option<String>,
    pub why: String,
    pub updated: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct SuggestedTodo {
    pub seed_id: String,
    pub title: String,
    pub index: usize,
    pub text: String,
    pub due: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct Inbox {
    pub results: Vec<Result_>,
    pub weeds: Vec<Weed>,
    pub todos: Vec<SuggestedTodo>,
    /// Everything waiting, for the sidebar.
    pub count: usize,
}

fn days_since(ts: &str) -> i64 {
    chrono::DateTime::parse_from_rfc3339(ts).map(|t| (chrono::Utc::now() - t.with_timezone(&chrono::Utc)).num_days()).unwrap_or(0)
}

fn name(s: &Seed) -> String {
    if s.title.trim().is_empty() { "An untitled note".into() } else { s.title.clone() }
}

/// Notes kept on purpose (cuttings, practice, pins), drafts and 1:1s are never weeds.
fn protected(s: &Seed) -> bool {
    s.kept || s.pinned || s.practice || crate::app::is_draft(s) || s.plot.as_deref() == Some(crate::garden::ONE_ON_ONE_PLOT)
}

pub fn weeds(app: &App) -> Result<Vec<Weed>> {
    let live = app.live_seeds();
    let no = app.index.lock().unwrap_or_else(|p| p.into_inner()).dismissed()?;
    let open: HashSet<String> = app.sprouts(false, None)?.into_iter().map(|p| p.seed_id).collect();
    let mut out: Vec<Weed> = vec![];
    let private = crate::sensitive::found(app);
    let push = |out: &mut Vec<Weed>, w: Weed| {
        if !no.contains(&w.key) && out.iter().filter(|x| x.kind == w.kind).count() < PER_KIND {
            out.push(w);
        }
    };

    // Looks like something to keep to yourself.
    for (s, why) in &private {
        push(&mut out, Weed { key: crate::sensitive::key(&s.id, why), kind: "sensitive".into(), seed_id: s.id.clone(), title: name(s), other_id: None, other_title: None, why: format!("Looks like it has {why} in it."), updated: s.updated.clone() });
    }

    // Empty or nearly: nothing worth keeping yet (a day old, so not one you're writing).
    for s in live.iter().filter(|s| !protected(s) && days_since(&s.created) >= 1 && s.plot.as_deref() != Some(crate::garden::HARVEST_PLOT)) {
        let words = crate::text::plain_text(&s.body).split_whitespace().count();
        if words == 0 {
            push(&mut out, Weed { key: format!("empty:{}", s.id), kind: "empty".into(), seed_id: s.id.clone(), title: name(s), other_id: None, other_title: None, why: "Nothing written in it.".into(), updated: s.updated.clone() });
        } else if words < THIN_WORDS && !open.contains(&s.id) {
            push(&mut out, Weed { key: format!("thin:{}", s.id), kind: "thin".into(), seed_id: s.id.clone(), title: name(s), other_id: None, other_title: None, why: format!("Only {words} {}: is it worth keeping, or part of another note?", if words == 1 { "word" } else { "words" }), updated: s.updated.clone() });
        }
    }

    // Duplicates: notes that say the same thing, not just the same kind of note.
    let mut seen: HashSet<(String, String)> = HashSet::new();
    for s in live.iter().filter(|s| !protected(s) && !s.body.trim().is_empty()) {
        let near = app.index.lock().unwrap_or_else(|p| p.into_inner()).similar(&s.id, 5, DUPLICATE_SCORE)?;
        for v in near {
            let Some(o) = live.iter().find(|o| o.id == v.id) else { continue };
            if protected(o) || !crate::quality::is_duplicate(s, o) {
                continue;
            }
            // The older one merges into the newer one.
            let (from, into) = if s.updated <= o.updated { (s, o) } else { (o, s) };
            if !seen.insert((from.id.clone(), into.id.clone())) {
                continue;
            }
            push(
                &mut out,
                Weed {
                    key: format!("dup:{}:{}", from.id, into.id),
                    kind: "duplicate".into(),
                    seed_id: from.id.clone(),
                    title: name(from),
                    other_id: Some(into.id.clone()),
                    other_title: Some(name(into)),
                    why: format!("Reads {:.0}% like “{}”. Merging keeps everything from both, in the newer one.", v.score * 100.0, name(into)),
                    updated: from.updated.clone(),
                },
            );
        }
    }

    // Quiet: untouched for two months and nothing left to do.
    for s in live.iter().filter(|s| !protected(s) && !s.mulched && !open.contains(&s.id) && days_since(&s.updated) >= QUIET_DAYS && s.plot.as_deref() != Some(crate::garden::HARVEST_PLOT)) {
        push(&mut out, Weed { key: format!("quiet:{}:{}", s.id, &s.updated[..10.min(s.updated.len())]), kind: "quiet".into(), seed_id: s.id.clone(), title: name(s), other_id: None, other_title: None, why: format!("Untouched for {} days, with no open to-dos. Resting takes it off the farm; writing in it wakes it.", days_since(&s.updated)), updated: s.updated.clone() });
    }

    // Unlinked mentions: a note names another without linking it.
    for target in live.iter().filter(|s| !s.title.trim().is_empty()) {
        for m in crate::links::backlinks(target, &live).unlinked {
            push(
                &mut out,
                Weed {
                    key: format!("link:{}:{}", m.id, target.id),
                    kind: "unlinked".into(),
                    seed_id: m.id.clone(),
                    title: if m.title.trim().is_empty() { "An untitled note".into() } else { m.title.clone() },
                    other_id: Some(target.id.clone()),
                    other_title: Some(name(target)),
                    why: m.snippet.clone(),
                    updated: target.updated.clone(),
                },
            );
        }
    }
    Ok(out)
}

pub fn inbox(app: &App) -> Result<Inbox> {
    let rows = app.index.lock().unwrap_or_else(|p| p.into_inner()).outcomes(40)?;
    let results: Vec<Result_> = rows
        .into_iter()
        .filter(|r| !r.6)
        .map(|(id, automation, title, body, open, at, _)| Result_ { id, automation, title, body, open: open.and_then(|o| serde_json::from_str(&o).ok()), at })
        .collect();
    let weeds = weeds(app)?;
    let todos: Vec<SuggestedTodo> = app
        .live_seeds()
        .into_iter()
        .flat_map(|s| {
            let title = name(&s);
            let good = app.good_todos(&s, &s.suggested_sprouts).unwrap_or_default();
            s.suggested_sprouts.iter().enumerate().filter(|(_, sp)| good.contains(sp)).map(|(i, sp)| SuggestedTodo { seed_id: s.id.clone(), title: title.clone(), index: i, text: sp.text.clone(), due: sp.due.clone() }).collect::<Vec<_>>()
        })
        .collect();
    let count = results.len() + weeds.len() + todos.len();
    Ok(Inbox { results, weeds, todos, count })
}

#[cfg(test)]
mod tests {
    use super::*;

    /// What the page would show for a real garden, on copies of it and its index:
    /// `BLOOM_TRY_GARDEN=<copy> BLOOM_TRY_INDEX=<copy.sqlite3> cargo test try_inbox -- --ignored --nocapture`
    #[test]
    #[ignore]
    fn try_inbox() {
        let (Ok(garden), Ok(index)) = (std::env::var("BLOOM_TRY_GARDEN"), std::env::var("BLOOM_TRY_INDEX")) else { return };
        let almanac = crate::almanac::Almanac { garden_path: garden, ..Default::default() };
        let app = App::new(almanac, crate::index::Index::open(std::path::Path::new(&index)).unwrap()).unwrap();
        let before: usize = app.live_seeds().iter().map(|s| s.suggested_sprouts.len()).sum();
        let i = inbox(&app).unwrap();
        println!("to-dos: {before} stored, {} shown", i.todos.len());
        for t in &i.todos {
            println!("  todo [{}] {}", t.title, t.text);
        }
        for w in &i.weeds {
            println!("  {} [{}] -> {:?} | {}", w.kind, w.title, w.other_title, w.why);
        }
    }
}
