//! The Gardener: the local LLM (via Ollama) that tends seeds in the
//! background, writes harvests, and the schedule that runs it and the backup.

use crate::app::{now, App};
use crate::error::Result;
use crate::garden::HARVEST_PLOT;
use crate::health::DUPLICATE_MARKER;
use crate::index;
use crate::model::*;
use crate::ollama::Ollama;
use crate::persona::Persona;
use crate::{secrets, sync, text};
use chrono::Utc;
use serde_json::{json, Value};
use std::sync::Arc;
use std::time::Duration;

/// Don't tend a seed you're still typing in.
const QUIET_SECS: i64 = 120;
/// Empty seeds (opened, never written in) are cleared after this long.
const EMPTY_SEED_SECS: i64 = 3600;
const DUPLICATE_SCORE: f32 = 0.95;

fn ollama(app: &App) -> Ollama {
    Ollama::new(app.http.clone(), &app.almanac().ollama_url)
}

pub async fn check(app: &App) -> OllamaCheck {
    let a = app.almanac();
    match ollama(app).models().await {
        Ok(models) => {
            let missing: Vec<&str> = [a.chat_model.as_str(), a.embed_model.as_str()]
                .into_iter()
                .filter(|m| !models.iter().any(|have| have == m || have.split(':').next() == Some(m) || have.trim_end_matches(":latest") == *m))
                .collect();
            let message = if missing.is_empty() {
                "Ready".into()
            } else {
                format!("Missing models; run: {}", missing.iter().map(|m| format!("ollama pull {m}")).collect::<Vec<_>>().join(" && "))
            };
            OllamaCheck { ok: missing.is_empty(), models, message }
        }
        Err(_) => OllamaCheck { ok: false, models: vec![], message: format!("Ollama isn't running at {}. Install it from ollama.com and start it.", a.ollama_url) },
    }
}

fn since(ts: &str) -> i64 {
    chrono::DateTime::parse_from_rfc3339(ts).map(|t| (Utc::now() - t.with_timezone(&Utc)).num_seconds()).unwrap_or(i64::MAX)
}

/// Tends one seed, or (with `None`) every seed that changed since it was last tended.
pub async fn tend(app: &App, only: Option<&str>) -> Result<usize> {
    let _one_at_a_time = app.tending.lock().await;
    let seeds = app.index.lock().unwrap_or_else(|p| p.into_inner()).seeds()?;

    if only.is_none() {
        for s in seeds.iter().filter(|s| s.body.trim().is_empty() && s.title.is_empty() && since(&s.created) > EMPTY_SEED_SECS) {
            discard_empty(app, &s.id);
        }
    }

    let todo: Vec<String> = seeds
        .iter()
        .filter(|s| match only {
            Some(id) => s.id == id,
            None => {
                !s.composted
                    && s.plot.as_deref() != Some(HARVEST_PLOT)
                    && !s.body.trim().is_empty()
                    && since(&s.updated) > QUIET_SECS
                    && s.tended.as_deref().map_or(true, |t| t < s.updated.as_str())
            }
        })
        .map(|s| s.id.clone())
        .collect();
    if todo.is_empty() {
        return Ok(0);
    }

    let llm_ready = check(app).await.ok;
    let mut tended = 0;
    for (i, id) in todo.iter().enumerate() {
        app.set_status(|s| {
            s.state = GardenerState::Tending;
            s.message = format!("Tending seed {} of {}…", i + 1, todo.len());
        });
        match tend_one(app, id, llm_ready).await {
            Ok(()) => tended += 1,
            Err(e) => eprintln!("bloom: tending {id} failed: {e}"),
        }
    }
    let stamp = now();
    let failed = todo.len() - tended;
    app.set_status(|s| {
        (s.state, s.message) = if failed > 0 && tended == 0 {
            (GardenerState::Error, format!("Couldn't tend {failed} seeds; see the log"))
        } else if llm_ready {
            (GardenerState::Idle, "The Gardener is resting".into())
        } else {
            (GardenerState::Offline, "Sorted by meetings only; start Ollama for more".into())
        };
        s.last_tended = Some(stamp);
    });
    app.emit("garden-changed");
    Ok(tended)
}

fn discard_empty(app: &App, id: &str) {
    let garden = app.garden.lock().unwrap_or_else(|p| p.into_inner());
    let mut ix = app.index.lock().unwrap_or_else(|p| p.into_inner());
    if let Ok(Some(path)) = ix.path_of(id) {
        let _ = std::fs::remove_file(garden.root.join(path));
        let _ = ix.remove(id);
    }
}

#[derive(Default)]
struct Findings {
    placement: Option<(String, String, BedMeta)>,
    markers: Option<Vec<String>>,
    suggestions: Option<Vec<SuggestedSprout>>,
    vines: Option<Vec<String>>,
    duplicate: bool,
}

async fn tend_one(app: &App, id: &str, llm_ready: bool) -> Result<()> {
    let seed = app.load(id)?;
    let mut f = Findings::default();

    if seed.bed.is_none() {
        let garden = app.garden.lock().unwrap_or_else(|p| p.into_inner());
        f.placement = app.place_by_soil(&garden, &seed);
    }

    if llm_ready {
        let a = app.almanac();
        let o = ollama(app);
        if text::plain_text(&seed.body).split_whitespace().count() >= 8 {
            match classify(app, &o, &a.chat_model, &seed, f.placement.is_none() && seed.bed.is_none()).await {
                Ok((placement, markers, suggestions)) => {
                    if f.placement.is_none() {
                        f.placement = placement;
                    }
                    f.markers = Some(markers);
                    f.suggestions = Some(suggestions);
                }
                Err(e) => eprintln!("bloom: classify failed: {e}"),
            }
        }
        // Embeddings power vines (related seeds) and duplicate detection.
        let hash = index::embed_hash(&seed);
        let current = app.index.lock().unwrap_or_else(|p| p.into_inner()).embedding_is_current(&seed.id, &hash, &a.embed_model)?;
        if !current {
            if let Ok(v) = o.embed(&a.embed_model, &index::embed_text(&seed)).await {
                app.index.lock().unwrap_or_else(|p| p.into_inner()).put_embedding(&seed.id, &hash, &a.embed_model, &v)?;
            }
        }
        let vines = app.index.lock().unwrap_or_else(|p| p.into_inner()).similar(&seed.id, 6, 0.55)?;
        f.duplicate = vines.first().is_some_and(|v| v.score >= DUPLICATE_SCORE);
        f.vines = Some(vines.into_iter().map(|v| v.id).collect());
    }

    // Apply to the file as it is now: you may have typed more meanwhile.
    if let Some((plot, bed, meta)) = &f.placement {
        let garden = app.garden.lock().unwrap_or_else(|p| p.into_inner());
        if garden.bed_meta(plot, bed).is_none() {
            garden.write_bed_meta(plot, bed, meta)?;
        }
    }
    app.update(id, |s| {
        if s.bed.is_none() {
            if let Some((plot, bed, _)) = &f.placement {
                s.plot = Some(plot.clone());
                s.bed = Some(bed.clone());
            }
        }
        if let Some(m) = &f.markers {
            s.markers = m.clone();
        }
        if f.duplicate && !s.markers.iter().any(|m| m == DUPLICATE_MARKER) {
            s.markers.push(DUPLICATE_MARKER.into());
        }
        if let Some(sp) = &f.suggestions {
            s.suggested_sprouts = sp.clone();
        }
        if let Some(v) = &f.vines {
            s.vines = v.clone();
        }
        s.tended = Some(now());
        Ok(())
    })?;
    Ok(())
}

fn gardener_system(persona: Persona) -> String {
    format!(
        "You are the Gardener inside Bloom Notes, a note-taking app. Notes are called seeds. \
         Seeds are organized into beds (like folders), and beds are grouped into plots (areas). \
         You read one seed and return JSON only. Be conservative: prefer existing beds, and never invent facts.\n\n{}",
        persona.guide().guidance
    )
}

async fn classify(
    app: &App,
    o: &Ollama,
    model: &str,
    seed: &Seed,
    needs_bed: bool,
) -> Result<(Option<(String, String, BedMeta)>, Vec<String>, Vec<SuggestedSprout>)> {
    let persona = app.almanac().persona;
    let guide = persona.guide();
    let beds = {
        let garden = app.garden.lock().unwrap_or_else(|p| p.into_inner());
        app.beds_with_meta(&garden)?
    };
    let bed_list = if beds.is_empty() {
        "(none yet)".to_string()
    } else {
        beds.iter()
            .map(|(p, b, m)| format!("- {p}/{b}: {}{}", m.title, m.description.as_deref().map(|d| format!(" ({d})")).unwrap_or_default()))
            .collect::<Vec<_>>()
            .join("\n")
    };
    let meeting = seed.soil.event.as_ref().map(|e| format!("Meeting: {} ({} people)\n", e.title, e.attendees.len() + 1)).unwrap_or_default();
    let body: String = seed.body.chars().take(5000).collect();
    let today = chrono::Local::now().format("%Y-%m-%d (%A)");
    let prompt = format!(
        "Today is {today}.\n\nExisting beds:\n{bed_list}\n\nSeed title: {}\n{meeting}Seed body (Markdown; `- [ ]` lines are existing sprouts/to-dos):\n<<<\n{body}\n>>>\n\n\
         Return:\n\
         - bed: {}\n\
         - markers: up to 4 short lowercase topic tags (single words or kebab-case).\n\
         - action_items: up to 3 concrete things the author said they or someone must do that are NOT already `- [ ]` lines. Use an ISO date in `due` only if the text gives a date. Empty if none.",
        seed.title,
        if needs_bed {
            "the existing bed as \"plot/bed\" if one clearly fits; \"new\" with new_bed filled in if the seed clearly starts a new project or topic; otherwise \"none\"."
        } else {
            "\"none\" (this seed is already placed)."
        },
    );
    let schema = json!({
        "type": "object",
        "properties": {
            "bed": { "type": "string" },
            "new_bed": {
                "type": "object",
                "properties": {
                    "plot": { "type": "string", "enum": guide.plots },
                    "title": { "type": "string" },
                    "kind": { "type": "string", "enum": ["project", "topic"] },
                    "description": { "type": "string" }
                }
            },
            "markers": { "type": "array", "items": { "type": "string" } },
            "action_items": { "type": "array", "items": { "type": "object", "properties": { "text": { "type": "string" }, "due": { "type": "string" } }, "required": ["text"] } }
        },
        "required": ["bed", "markers", "action_items"]
    });
    let v = o.chat_json(model, &gardener_system(persona), &prompt, schema).await?;
    Ok((parse_placement(&v, &beds, needs_bed), parse_markers(&v), parse_actions(&v, &seed.body)))
}

fn parse_placement(v: &Value, beds: &[(String, String, BedMeta)], needs_bed: bool) -> Option<(String, String, BedMeta)> {
    if !needs_bed {
        return None;
    }
    let choice = v["bed"].as_str()?.trim();
    if choice == "new" {
        let nb = &v["new_bed"];
        let title = nb["title"].as_str()?.trim().to_string();
        let slug = text::slugify(&title);
        let plot = text::slugify(nb["plot"].as_str().unwrap_or("topics"));
        if slug.is_empty() || plot.is_empty() {
            return None;
        }
        let kind = if nb["kind"] == "project" { BedKind::Project } else { BedKind::Topic };
        let description = nb["description"].as_str().map(str::to_string).filter(|d| !d.is_empty());
        return Some((plot, slug, BedMeta { title, kind, description, person: None, recurring_id: None }));
    }
    let (plot, bed) = choice.split_once('/')?;
    beds.iter().find(|(p, b, _)| p == plot && b == bed).cloned()
}

fn parse_markers(v: &Value) -> Vec<String> {
    let mut out: Vec<String> = v["markers"]
        .as_array()
        .map(|a| a.iter().filter_map(|m| m.as_str()).map(text::slugify).filter(|m| !m.is_empty() && m.len() <= 30).collect())
        .unwrap_or_default();
    let mut seen = std::collections::HashSet::new();
    out.retain(|m| seen.insert(m.clone()));
    out.truncate(4);
    out
}

fn parse_actions(v: &Value, body: &str) -> Vec<SuggestedSprout> {
    let existing = body.to_lowercase();
    v["action_items"]
        .as_array()
        .map(|a| {
            a.iter()
                .filter_map(|x| {
                    let t = x["text"].as_str()?.trim().trim_start_matches("- [ ]").trim().to_string();
                    if t.len() < 4 || existing.contains(&t.to_lowercase()) {
                        return None;
                    }
                    let due = x["due"].as_str().filter(|d| chrono::NaiveDate::parse_from_str(d, "%Y-%m-%d").is_ok()).map(str::to_string);
                    Some(SuggestedSprout { text: t, due })
                })
                .take(3)
                .collect()
        })
        .unwrap_or_default()
}

// ------------------------------------------------------------------ harvest

/// A summary of the last `days` days, saved as a seed in harvests/.
pub async fn harvest(app: &App, days: i64) -> Result<Seed> {
    let cutoff = (Utc::now() - chrono::Duration::days(days)).to_rfc3339();
    let seeds: Vec<Seed> = app
        .index
        .lock()
        .unwrap_or_else(|p| p.into_inner())
        .seeds()?
        .into_iter()
        .filter(|s| !s.composted && s.plot.as_deref() != Some(HARVEST_PLOT) && !s.body.trim().is_empty())
        .filter(|s| chrono::DateTime::parse_from_rfc3339(&s.updated).map(|t| t.with_timezone(&Utc).to_rfc3339() >= cutoff).unwrap_or(false))
        .collect();
    let sprouts = app.sprouts(false)?;
    let start = (chrono::Local::now() - chrono::Duration::days(days - 1)).format("%b %-d");
    let end = chrono::Local::now().format("%b %-d, %Y");
    let title = format!("Harvest · {start}–{end}");

    let mut body = if check(app).await.ok && !seeds.is_empty() {
        let mut material = String::new();
        for s in &seeds {
            let bed = s.bed.as_deref().map(|b| format!(" #{b}")).unwrap_or_default();
            material.push_str(&format!("\n### {}{bed}\n{}\n", if s.title.is_empty() { "Untitled" } else { &s.title }, s.body.chars().take(1500).collect::<String>()));
            if material.len() > 14000 {
                break;
            }
        }
        let a = app.almanac();
        let guide = a.persona.guide();
        let sections = guide.harvest_sections.iter().map(|h| format!("`## {h}`")).collect::<Vec<_>>().join(", ");
        let prompt = format!(
            "Here are my notes from the last {days} days:\n{material}\n\nWrite {} in Markdown with these sections: {sections}. \
             Use 3-6 bullets per section. Be specific and brief. Only use what is in the notes. \
             Leave a section out if it would be empty. Don't add a title.",
            guide.harvest_voice
        );
        ollama(app)
            .chat_text(&a.chat_model, &format!("You are the Gardener in Bloom Notes. {}", guide.guidance), &prompt)
            .await
            .unwrap_or_default()
    } else {
        String::new()
    };
    if body.is_empty() {
        body = format!("## Seeds tended\n\n{}", seeds.iter().map(|s| format!("- {}\n", if s.title.is_empty() { "Untitled seed" } else { &s.title })).collect::<String>());
    }
    let open: String = sprouts.iter().take(25).map(|s| format!("- [ ] {} _({})_\n", s.text, if s.seed_title.is_empty() { "untitled" } else { &s.seed_title })).collect();
    if !open.is_empty() {
        body.push_str(&format!("\n\n## Still growing\n\n{open}"));
    }

    let mut seed = app.create(false, None, None).await?;
    seed.title = title;
    seed.body = body;
    app.save_from_ui(seed.clone())?;
    let s = app.update(&seed.id, |s| {
        s.plot = Some(HARVEST_PLOT.into());
        s.bed = None;
        s.tended = Some(now());
        Ok(())
    })?;
    app.emit("garden-changed");
    Ok(s)
}

// ------------------------------------------------------------------ backup

pub async fn sync_now(app: &App) -> Result<String> {
    let _one = app.syncing.lock().await;
    let a = app.almanac();
    app.set_status(|s| {
        s.sync_state = SyncState::Syncing;
        s.sync_message = "Backing up…".into();
    });
    let root = app.garden.lock().unwrap_or_else(|p| p.into_inner()).root.clone();
    let token = secrets::get("github_token");
    let result = sync::sync(&root, &a.github_remote, token.as_deref()).await;
    let stamp = now();
    app.set_status(|s| match &result {
        Ok(msg) => {
            s.sync_state = if a.github_remote.trim().is_empty() { SyncState::Disabled } else { SyncState::Idle };
            s.sync_message = msg.clone();
            s.last_sync = Some(stamp);
        }
        Err(e) => {
            s.sync_state = SyncState::Error;
            s.sync_message = format!("Backup failed: {e}");
        }
    });
    // Pulling may have brought in seeds from another machine.
    app.reindex()?;
    app.emit("garden-changed");
    result
}

// ------------------------------------------------------------------ schedule

/// Runs forever: tends and backs up on the Almanac's schedule, and once a
/// day sends a reminder if plants need tending.
pub async fn run_schedule(app: Arc<App>, notify: impl Fn(&str, &str) + Send + 'static) {
    let mut last_tend = std::time::Instant::now();
    let mut last_sync = std::time::Instant::now();
    let mut last_nudge_day = String::new();
    // A first pass shortly after launch.
    tokio::time::sleep(Duration::from_secs(20)).await;
    let _ = tend(&app, None).await;
    loop {
        let a = app.almanac();
        if a.auto_tend && last_tend.elapsed() >= Duration::from_secs(a.tend_every_minutes.max(1) * 60) {
            last_tend = std::time::Instant::now();
            let _ = tend(&app, None).await;
        }
        if a.auto_sync && !a.github_remote.trim().is_empty() && last_sync.elapsed() >= Duration::from_secs(a.sync_every_minutes.max(5) * 60) {
            last_sync = std::time::Instant::now();
            let _ = sync_now(&app).await;
        }
        let today = chrono::Local::now().format("%Y-%m-%d").to_string();
        let hour: u32 = chrono::Local::now().format("%H").to_string().parse().unwrap_or(0);
        if today != last_nudge_day && hour >= 9 {
            last_nudge_day = today;
            if let Ok((_, nudges)) = app.plants() {
                if let Some(first) = nudges.first() {
                    let more = if nudges.len() > 1 { format!(" (and {} more)", nudges.len() - 1) } else { String::new() };
                    notify("Your garden needs tending 🌱", &format!("{}{more}", first.message));
                }
            }
        }
        tokio::time::sleep(Duration::from_secs(60)).await;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_the_gardeners_answer() {
        let beds = vec![(
            "projects".to_string(),
            "platform-migration".to_string(),
            BedMeta { title: "Platform migration".into(), kind: BedKind::Project, description: None, person: None, recurring_id: None },
        )];
        let v = json!({"bed": "projects/platform-migration", "markers": ["Auth", "migration", "auth"], "action_items": [{"text": "Email Diego the plan", "due": "2026-12-19"}, {"text": "post role"}]});
        assert_eq!(parse_placement(&v, &beds, true).unwrap().1, "platform-migration");
        assert!(parse_placement(&v, &beds, false).is_none());
        assert_eq!(parse_markers(&v), vec!["auth", "migration"]);
        let actions = parse_actions(&v, "- [ ] post role");
        assert_eq!(actions.len(), 1, "already-written sprouts aren't suggested again");
        assert_eq!(actions[0].due.as_deref(), Some("2026-12-19"));

        let new = json!({"bed": "new", "new_bed": {"plot": "projects", "title": "Hiring Q1", "kind": "project"}, "markers": [], "action_items": []});
        let (plot, slug, meta) = parse_placement(&new, &beds, true).unwrap();
        assert_eq!((plot.as_str(), slug.as_str(), meta.kind), ("projects", "hiring-q1", BedKind::Project));
        assert!(parse_placement(&json!({"bed": "nope/missing"}), &beds, true).is_none());
    }
}
