//! 💡 Ideas: forward-looking suggestions drawn from your notes. Each says why,
//! a first step, and which notes it came from. You keep, plant or dismiss
//! them; a no is remembered.

use crate::app::{now, App};
use crate::error::Result;
use crate::model::{Seed, TITLE_YOURS};
use crate::quality::{covered, same_todo, words};
use crate::workflows::{gather, Scope};
use serde::Serialize;

/// (key, name, what to ask for)
const KINDS: &[(&str, &str, &str)] = &[
    ("idea", "Idea", "something new worth trying, that connects things from different notes"),
    ("change", "Change", "something to do differently: a process, habit or tool the notes show causing friction or waste"),
    ("product", "Product", "a tool, product, service or feature worth building, buying or offering, for a need the notes show"),
    ("practice", "Best practice", "a well-established practice from the field that would help with a specific problem in the notes; name the practice"),
    ("ahead", "Looking ahead", "a risk, deadline, trend or opportunity in the coming months to get ready for now"),
];

#[derive(Debug, Clone, Serialize)]
pub struct Source {
    pub id: String,
    pub title: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct Idea {
    pub id: i64,
    pub kind: String,
    pub title: String,
    pub why: String,
    pub step: String,
    pub sources: Vec<Source>,
    pub about: String,
    pub at: String,
    /// "new", "kept" or "dismissed".
    pub state: String,
    /// The note it was planted as.
    pub seed_id: Option<String>,
}

fn all(app: &App) -> Result<Vec<Idea>> {
    let titles: std::collections::HashMap<String, String> = app.live_seeds().into_iter().map(|s| (s.id, s.title)).collect();
    let ix = app.index.lock().unwrap_or_else(|p| p.into_inner());
    let mut q = ix.db.prepare("SELECT id, kind, title, why, step, sources, about, at, state, seed_id FROM ideas ORDER BY id DESC")?;
    let rows = q.query_map([], |r| {
        let ids: Vec<String> = serde_json::from_str(&r.get::<_, String>(5)?).unwrap_or_default();
        Ok(Idea {
            id: r.get(0)?,
            kind: r.get(1)?,
            title: r.get(2)?,
            why: r.get(3)?,
            step: r.get(4)?,
            sources: ids.into_iter().filter_map(|id| titles.get(&id).map(|t| Source { title: t.clone(), id })).collect(),
            about: r.get(6)?,
            at: r.get(7)?,
            state: r.get(8)?,
            seed_id: r.get::<_, Option<String>>(9)?.filter(|id| titles.contains_key(id)),
        })
    })?;
    Ok(rows.collect::<std::result::Result<_, _>>()?)
}

/// Every idea, the ones you said no to included: the page lists those apart.
pub fn list(app: &App) -> Result<Vec<Idea>> {
    all(app)
}

/// Reads your notes for new ideas of a kind ("all" for a mix). Returns how many it found.
pub async fn think(app: &App, kind: &str, scope: Scope, about: &str, hint: &str) -> Result<usize> {
    if !crate::gardener::check(app).await.ok {
        crate::bail!("Ideas need the Gardener, and it's offline.");
    }
    let wanted: Vec<_> = KINDS.iter().filter(|k| kind == "all" || k.0 == kind).collect();
    if wanted.is_empty() {
        crate::bail!("Unknown kind of idea.");
    }
    let seeds: Vec<Seed> = gather(app, &scope, 120)?.into_iter()// 1:1s are kept apart: only asking about a person reads them.
        .filter(|s| if matches!(scope, Scope::Farmer(_)) { !crate::app::is_draft(s) } else { App::shareable(s) })
        .take(24).collect();
    if seeds.is_empty() {
        crate::bail!("There are no notes from the last four months there to think about.");
    }
    let before = all(app)?;
    let each = (15000 / seeds.len()).clamp(450, 2000);
    let notes: String = seeds.iter().enumerate().map(|(i, s)| format!("\n[{}] {}\n{}\n", i + 1, s.title, s.body.chars().take(each).collect::<String>())).collect();
    let past: String = before.iter().filter(|i| i.state != "dismissed").take(25).map(|i| format!("- {}\n", i.title)).collect();
    // What you turned down is said apart, so it doesn't come back in other words.
    let refused: String = before.iter().filter(|i| i.state == "dismissed").take(40).map(|i| format!("- {}\n", i.title)).collect();
    let schema = serde_json::json!({ "type": "object", "required": ["ideas"], "properties": { "ideas": { "type": "array", "maxItems": 7, "items": {
        "type": "object", "required": ["kind", "title", "why", "first_step", "notes"],
        "properties": { "kind": { "type": "string", "enum": wanted.iter().map(|k| k.0).collect::<Vec<_>>() }, "title": { "type": "string" }, "why": { "type": "string" }, "first_step": { "type": "string" }, "notes": { "type": "array", "items": { "type": "integer" } } }
    } } } });
    let prompt = format!(
        "Today is {}. My notes:\n{notes}\n\n{}{}Suggest {} forward-looking ideas that aren't in my notes yet. Kinds:\n{}\n\n\
         Each: `title` (under 12 words, a concrete proposal starting with a verb), `why` (one or two sentences: the specific thing in my notes that prompts it and what I'd gain), \
         `first_step` (one small thing I could do this week), `notes` (the numbers of the notes it draws on, at least one). \
         Skip anything my notes already plan or have as a to-do, and generic advice that would fit any team.",
        chrono::Local::now().format("%Y-%m-%d"),
        if hint.trim().is_empty() { String::new() } else { format!("What I want ideas about: {}\n\n", hint.trim()) },
        format!(
            "{}{}",
            if past.is_empty() { String::new() } else { format!("Already suggested, so don't repeat:\n{past}\n") },
            if refused.is_empty() { String::new() } else { format!("I said no to these. Don't suggest them again, or anything that amounts to the same thing in other words:\n{refused}\n") },
        ),
        if wanted.len() > 1 { "5 to 7" } else { "3 to 5" },
        wanted.iter().map(|k| format!("- `{}`: {}", k.0, k.2)).collect::<Vec<_>>().join("\n"),
    );
    let a = app.almanac();
    let v = crate::gardener::ollama(app).chat_json(a.model(crate::almanac::Task::Writing), "You are a sharp, practical colleague who reads someone's notes and spots what they could do next. Specific, never generic. Never invent facts about their work.", &prompt, schema).await?;
    let todos: Vec<String> = app.sprouts(false, None)?.into_iter().map(|s| s.text).collect();
    let mut seen: Vec<String> = before.into_iter().map(|i| i.title).collect();
    let mut n = 0;
    for x in v["ideas"].as_array().into_iter().flatten() {
        // "(Note 2)" is how it was asked, not something you'd recognize: the sources are listed below.
        static CITED: std::sync::LazyLock<regex::Regex> = std::sync::LazyLock::new(|| regex::Regex::new(r"(?i)\s*[(\[](?:see )?notes? \d+(?:(?:,| and|, and) (?:note )?\d+)*[)\]]|\s*\[\d+(?:, ?\d+)*\]").expect("citation"));
        let get = |k: &str| CITED.replace_all(x[k].as_str().unwrap_or(""), "").trim().to_string();
        let (kind, title, why, step) = (get("kind"), get("title"), get("why"), get("first_step"));
        let mut from: Vec<&Seed> = vec![];
        for s in x["notes"].as_array().into_iter().flatten().filter_map(|n| (n.as_u64()? as usize).checked_sub(1)).filter_map(|i| seeds.get(i)) {
            if !from.iter().any(|f| f.id == s.id) {
                from.push(s);
            }
        }
        let body: String = from.iter().map(|s| format!("{} {}\n", s.title, s.body)).collect();
        // It has to be about your notes, and not something you have already.
        let about_yours = covered(&words(&format!("{title} {why}")), &words(&body)) >= 0.3;
        let honest = crate::summary::grounded(&why, &crate::summary::figures(&body));
        if !wanted.iter().any(|k| k.0 == kind) || words(&title).len() < 3 || why.is_empty() || from.is_empty() || !about_yours || !honest || seen.iter().chain(&todos).any(|t| same_todo(t, &title)) {
            continue;
        }
        let ids = serde_json::to_string(&from.iter().take(4).map(|s| &s.id).collect::<Vec<_>>())?;
        app.index.lock().unwrap_or_else(|p| p.into_inner()).db.execute(
            "INSERT INTO ideas (kind, title, why, step, sources, about, at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
            rusqlite::params![kind, title, why, step, ids, about, now()],
        )?;
        seen.push(title);
        n += 1;
    }
    app.index.lock().unwrap_or_else(|p| p.into_inner()).log_work("tool", 1.0)?;
    Ok(n)
}

/// "kept", "dismissed", or back to "new".
pub fn decide(app: &App, id: i64, state: &str) -> Result<()> {
    if !["new", "kept", "dismissed"].contains(&state) {
        crate::bail!("Unknown choice.");
    }
    app.index.lock().unwrap_or_else(|p| p.into_inner()).db.execute("UPDATE ideas SET state = ?2 WHERE id = ?1", rusqlite::params![id, state])?;
    Ok(())
}

/// Makes an idea a note of its own, linked to the notes it came from.
pub async fn plant(app: &App, id: i64) -> Result<Seed> {
    let Some(i) = all(app)?.into_iter().find(|i| i.id == id) else { crate::bail!("That idea is gone.") };
    if let Some(have) = i.seed_id {
        return app.load(&have);
    }
    let kind = KINDS.iter().find(|k| k.0 == i.kind).map_or("Idea", |k| k.1);
    let mut body = format!("**{kind}:** {}\n", i.why);
    if !i.step.is_empty() {
        body.push_str(&format!("\n**First step**\n\n- [ ] {}\n", i.step));
    }
    if !i.sources.is_empty() {
        body.push_str(&format!("\n**Came from:** {}\n", i.sources.iter().map(|s| format!("[[{}]]", s.title)).collect::<Vec<_>>().join(", ")));
    }
    let seed = app.create(false, None, None).await?;
    let seed = app.update(&seed.id, |s| {
        s.title = i.title.clone();
        s.title_from = Some(TITLE_YOURS.into());
        s.body = body;
        s.markers = vec!["idea".into()];
        s.updated = now();
        Ok(())
    })?;
    app.index.lock().unwrap_or_else(|p| p.into_inner()).db.execute("UPDATE ideas SET state = 'kept', seed_id = ?2 WHERE id = ?1", rusqlite::params![id, seed.id])?;
    app.emit("garden-changed");
    Ok(seed)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Vines, talking points, ideas and who to ask, on copies of a real garden and its index:
    /// `BLOOM_TRY_GARDEN=<copy> BLOOM_TRY_INDEX=<copy.sqlite3> BLOOM_TRY=vines|points|ideas cargo test try_forward -- --ignored --nocapture`
    #[tokio::test]
    #[ignore]
    async fn try_forward() {
        let (Ok(garden), Ok(index)) = (std::env::var("BLOOM_TRY_GARDEN"), std::env::var("BLOOM_TRY_INDEX")) else { return };
        let what = std::env::var("BLOOM_TRY").unwrap_or_default();
        let almanac = crate::almanac::Almanac { garden_path: garden, chat_model: "qwen3.5:9b".into(), ..Default::default() };
        let app = App::new(almanac, crate::index::Index::open(std::path::Path::new(&index)).unwrap()).unwrap();
        if what == "vines" {
            let p = crate::vines::page(&app).unwrap();
            println!("{} vines, {} suggested", p.vines.len(), p.suggested.len());
            for r in &p.suggested {
                println!("  {} <> {} | {}", r.a.title, r.b.title, r.because.join("; "));
            }
            for r in p.suggested.iter().take(3) {
                println!("{:?}", crate::vines::draft(&app, &r.a.id, &r.b.id).await.unwrap());
            }
            for q in ["Who do I ask about Kafka?", "snowflake cost", "hiring", "lunch"] {
                println!("{q}: {:?}", crate::directory::who_to_ask(&app, q).iter().map(|a| (a.farmer.name.clone(), a.why.clone())).collect::<Vec<_>>());
            }
        }
        if what == "points" {
            for k in ["standup", "retro", "planning"] {
                let t = std::time::Instant::now();
                println!("######## {k}\n{}\n({}s)", crate::agile::talking_points(&app, k, Scope::All).await.unwrap().markdown, t.elapsed().as_secs());
            }
        }
        if what == "ideas" {
            let t = std::time::Instant::now();
            println!("{} ideas in {}s", think(&app, "all", Scope::All, "everything", "").await.unwrap(), t.elapsed().as_secs());
            for i in list(&app).unwrap().iter().filter(|i| i.state == "new") {
                println!("[{}] {}\n   why: {}\n   step: {}\n   from: {:?}", i.kind, i.title, i.why, i.step, i.sources);
            }
        }
    }
}
