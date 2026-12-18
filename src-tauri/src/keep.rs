//! Cuttings: a board (like Google Keep) of things to hold on to rather than finish (sayings,
//! products the company has, links, personal items), like sticky cards.
//! Cards can be coloured and pinned, carry #labels, reminders and to-dos,
//! and any card can be practiced (its points come back, spaced out). What
//! needs a look today rises to a "To review" strip at the top.

use crate::app::{now, App};
use crate::error::Result;
use crate::model::*;
use crate::text;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;

pub const COLORS: [&str; 10] = ["red", "orange", "yellow", "green", "teal", "blue", "purple", "pink", "brown", "gray"];

#[derive(Debug, Clone, Serialize)]
pub struct KeepCard {
    pub id: String,
    pub title: String,
    /// Markdown, trimmed for the card.
    pub body: String,
    pub color: Option<String>,
    pub pinned: bool,
    pub kept: bool,
    pub practice: bool,
    /// Practice points due now.
    pub practice_due: usize,
    pub remind: Option<String>,
    pub todos_open: usize,
    pub todos_done: usize,
    pub labels: Vec<String>,
    /// The bed it's in, if any.
    pub place: Option<String>,
    pub updated: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct ReviewItem {
    pub id: String,
    pub title: String,
    pub why: String,
    /// "remind", "practice" or "todo".
    pub kind: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct KeepBoard {
    pub cards: Vec<KeepCard>,
    pub labels: Vec<(String, usize)>,
    pub review: Vec<ReviewItem>,
}

fn trimmed(body: &str) -> String {
    // the whole card up to ~18 lines; a long note shows its start
    let mut out: Vec<&str> = vec![];
    let mut chars = 0;
    for l in body.lines() {
        if out.len() >= 18 || chars > 900 {
            out.push("…");
            break;
        }
        chars += l.len();
        out.push(l);
    }
    // only the end is trimmed, so line numbers still match the note (for ticking to-dos)
    out.join("\n").trim_end().to_string()
}

pub fn board(app: &App) -> Result<KeepBoard> {
    let today = chrono::Local::now().format("%Y-%m-%d").to_string();
    let soon = (chrono::Local::now() + chrono::Duration::days(2)).format("%Y-%m-%d").to_string();
    let due: HashMap<String, usize> = crate::practice::practice(app, 0).map(|p| p.notes.into_iter().map(|n| (n.seed_id, n.due)).collect()).unwrap_or_default();
    let mut cards = vec![];
    let mut review = vec![];
    let mut labels: HashMap<String, usize> = HashMap::new();
    for s in app.live_seeds().into_iter().filter(|s| s.kept || s.practice) {
        let sprouts = text::sprouts(&s.id, &s.title, s.bed.as_deref(), &s.body);
        let title = if s.title.is_empty() { "Untitled".to_string() } else { s.title.clone() };
        let practice_due = due.get(&s.id).copied().unwrap_or(0);
        if let Some(r) = s.remind.as_deref().filter(|r| crate::reminders::is_due(r, &crate::reminders::now_key())) {
            review.push(ReviewItem { id: s.id.clone(), title: title.clone(), why: if r.starts_with(&today) { "Reminder for today".into() } else { format!("Reminder from {}", &r[..10.min(r.len())]) }, kind: "remind".into() });
        }
        if practice_due > 0 {
            review.push(ReviewItem { id: s.id.clone(), title: title.clone(), why: format!("{practice_due} {} to practice", if practice_due == 1 { "point" } else { "points" }), kind: "practice".into() });
        }
        for t in sprouts.iter().filter(|t| !t.done && t.due.as_deref().is_some_and(|d| d <= soon.as_str())) {
            let d = t.due.clone().unwrap_or_default();
            review.push(ReviewItem { id: s.id.clone(), title: text::plain_text(&t.text), why: format!("{} · {}", if d < today { format!("overdue since {d}") } else { format!("due {d}") }, title), kind: "todo".into() });
        }
        let themes = text::themes(&s.body);
        for t in &themes {
            *labels.entry(t.clone()).or_default() += 1;
        }
        cards.push(KeepCard {
            id: s.id.clone(),
            title: s.title.clone(),
            body: trimmed(&s.body),
            color: s.color.clone(),
            pinned: s.pinned,
            kept: s.kept,
            practice: s.practice,
            practice_due,
            remind: s.remind.clone(),
            todos_open: sprouts.iter().filter(|t| !t.done).count(),
            todos_done: sprouts.iter().filter(|t| t.done).count(),
            labels: themes,
            place: s.bed.as_ref().and(s.plot.as_ref()).map(|p| app.bed_title(&format!("{p}/{}", s.bed.as_deref().unwrap_or_default()))),
            updated: s.updated.clone(),
        });
    }
    cards.sort_by(|a, b| b.pinned.cmp(&a.pinned).then(b.updated.cmp(&a.updated)));
    let mut labels: Vec<(String, usize)> = labels.into_iter().collect();
    labels.sort_by(|a, b| b.1.cmp(&a.1).then(a.0.cmp(&b.0)));
    Ok(KeepBoard { cards, labels, review })
}

/// A new card on the board. It stays out of the beds unless you move it.
pub async fn add(app: &App, title: &str, body: &str, color: Option<String>) -> Result<Seed> {
    let seed = app.create(false, None, None).await?;
    let s = app.update(&seed.id, |s| {
        s.title = title.trim().to_string();
        s.title_from = if title.trim().is_empty() { None } else { Some(TITLE_YOURS.into()) };
        s.body = body.trim_end().to_string();
        s.kept = true;
        s.color = color.clone().filter(|c| COLORS.contains(&c.as_str()));
        s.updated = now();
        Ok(())
    })?;
    app.emit("garden-changed");
    Ok(s)
}

/// What a card's buttons change; anything left out stays as it is.
#[derive(Debug, Clone, Default, Deserialize)]
pub struct KeepPatch {
    pub kept: Option<bool>,
    pub pinned: Option<bool>,
    /// "" clears it.
    pub color: Option<String>,
    /// "" clears it.
    pub remind: Option<String>,
    pub practice: Option<bool>,
}

pub fn set(app: &App, id: &str, p: KeepPatch) -> Result<Seed> {
    let s = app.update(id, |s| {
        if let Some(k) = p.kept {
            s.kept = k;
            if !k {
                s.pinned = false;
            }
        }
        if let Some(v) = p.pinned {
            s.pinned = v;
            if v {
                s.kept = true;
            }
        }
        if let Some(c) = &p.color {
            s.color = Some(c.clone()).filter(|c| COLORS.contains(&c.as_str()));
        }
        if let Some(r) = &p.remind {
            s.remind = Some(r.clone()).filter(|r| !r.is_empty());
        }
        if let Some(v) = p.practice {
            s.practice = v;
        }
        Ok(())
    })?;
    app.emit("garden-changed");
    Ok(s)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn long_cards_show_their_start() {
        let body = (0..40).map(|i| format!("- line {i}")).collect::<Vec<_>>().join("\n");
        let t = trimmed(&body);
        assert!(t.ends_with('…'));
        assert!(t.lines().count() <= 19);
        assert_eq!(trimmed("Short"), "Short");
    }

    #[test]
    fn a_patch_only_changes_what_it_names() {
        let p: KeepPatch = serde_json::from_str(r#"{"color":"blue"}"#).unwrap();
        assert!(p.kept.is_none() && p.pinned.is_none() && p.remind.is_none());
        assert_eq!(p.color.as_deref(), Some("blue"));
    }
}
