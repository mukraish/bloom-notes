//! The Gardener: the local LLM (via Ollama) that tends seeds in the
//! background, writes harvests, and the schedule that runs it and the backup.

use crate::almanac::Task;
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
use crate::strategy::Strategy;
use std::collections::{BTreeSet, HashMap};
use std::sync::LazyLock;
use std::sync::Arc;
use std::time::Duration;

/// Don't tend a seed you're still typing in.
const QUIET_SECS: i64 = 120;
/// Empty seeds (opened, never written in) are cleared after this long.
const EMPTY_SEED_SECS: i64 = 3600;
const DUPLICATE_SCORE: f32 = 0.95;

/// The Gardener's model client: Ollama, or the online provider the Almanac picks.
pub(crate) fn ollama(app: &App) -> Ollama {
    let a = app.almanac();
    let o = Ollama::new(app.http.clone(), &a.ollama_url).with_cloud(crate::cloud::Cloud::for_provider(&a.provider, &a.cloud.compatible_url, None));
    if a.online() {
        o.hiding(crate::ollama::Hidden::of(&app.live_seeds(), a.online_one_on_ones))
    } else {
        o
    }
}

pub async fn check(app: &App) -> OllamaCheck {
    let a = app.almanac();
    if let (Some(c), Some(models)) = (crate::cloud::Cloud::for_provider(&a.provider, &a.cloud.compatible_url, None), a.cloud_models()) {
        if let Some(why) = c.missing(&models.model) {
            return OllamaCheck { ok: false, models: vec![], message: why };
        }
        // Related notes still come from Ollama's embeddings, when it runs.
        let local = Ollama::new(app.http.clone(), &a.ollama_url).models().await.unwrap_or_default();
        let related = local.iter().any(|have| have == &a.embed_model || have.split(':').next() == Some(a.embed_model.as_str()));
        let message = format!("Ready · {} ({}){}", c.name, models.model, if related { "" } else { ". Related notes need Ollama running with an embedding model." });
        return OllamaCheck { ok: true, models: vec![models.model.clone()], message };
    }
    match ollama(app).models().await {
        Ok(models) => {
            let missing: Vec<&str> = a
                .all_models()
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
                    && !crate::app::is_draft(s)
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
            s.message = format!("Reading note {} of {}…", i + 1, todo.len());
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
            (GardenerState::Error, format!("Couldn't read {failed} notes; see the log"))
        } else if llm_ready {
            (GardenerState::Idle, "The Gardener is resting".into())
        } else {
            (GardenerState::Offline, "Sorted by meetings only; set up the Gardener in Settings for more".into())
        };
        s.last_tended = Some(stamp);
    });
    app.emit("garden-changed");
    Ok(tended)
}

/// Embeds notes that are new or changed, so Ask, Forage and related notes know
/// them before the Gardener gets round to tending. Quick (a fraction of a
/// second each) and changes nothing in the notes. Returns how many it did.
pub async fn embed_missing(app: &App, most: usize) -> usize {
    let a = app.almanac();
    let o = ollama(app);
    let mut done = 0;
    for s in app.live_seeds().into_iter().filter(|s| !s.body.trim().is_empty()) {
        if done >= most {
            break;
        }
        let hash = index::embed_hash(&s);
        if app.index.lock().unwrap_or_else(|p| p.into_inner()).embedding_is_current(&s.id, &hash, &a.embed_model).unwrap_or(true) {
            continue;
        }
        // Ollama isn't there, or the model isn't: try again later.
        let Ok(v) = o.embed(&a.embed_model, &index::embed_text(&s)).await else { break };
        if app.index.lock().unwrap_or_else(|p| p.into_inner()).put_embedding(&s.id, &hash, &a.embed_model, &v).is_err() {
            break;
        }
        done += 1;
    }
    done
}

/// Keeps the status bar honest about whether the Gardener can work right now.
/// Returns true when it has just come back, so waiting work can start.
pub async fn watch(app: &App) -> bool {
    let c = check(app).await;
    let was = app.status();
    if was.state == GardenerState::Tending {
        return false;
    }
    if c.ok {
        if was.state == GardenerState::Offline {
            app.set_status(|s| (s.state, s.message) = (GardenerState::Idle, "The Gardener is back".into()));
            return true;
        }
        return false;
    }
    let a = app.almanac();
    let why = if a.cloud_models().is_some() {
        c.message
    } else if c.models.is_empty() {
        "Ollama isn't running".into()
    } else {
        "a model is missing".into()
    };
    let message = format!("Gardener offline: {why}");
    if was.state != GardenerState::Offline || was.message != message {
        app.set_status(|s| (s.state, s.message) = (GardenerState::Offline, message));
    }
    false
}

pub(crate) fn discard_empty(app: &App, id: &str) {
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
    title: Option<String>,
    markers: Option<Vec<String>>,
    suggestions: Option<Vec<SuggestedSprout>>,
    duplicate: bool,
}

async fn tend_one(app: &App, id: &str, llm_ready: bool) -> Result<()> {
    let seed = app.load(id)?;
    // Nothing written (or not saved yet): marking it read would skip it for good.
    if seed.body.trim().is_empty() {
        return Ok(());
    }
    let mut f = Findings::default();

    // A kept note with no bed stays on Cuttings, out of the beds.
    if seed.bed.is_none() && !seed.kept {
        let garden = app.garden.lock().unwrap_or_else(|p| p.into_inner());
        f.placement = app.place_by_soil(&garden, &seed);
    }

    if llm_ready && app.may_read(&seed) {
        let a = app.almanac();
        let o = ollama(app);
        if text::plain_text(&seed.body).split_whitespace().count() >= 8 {
            match classify(app, &o, a.model(Task::Quick), &seed, f.placement.is_none() && seed.bed.is_none() && !seed.kept).await {
                Ok((placement, title, markers, suggestions)) => {
                    if f.placement.is_none() {
                        f.placement = placement;
                    }
                    // Names and tags show in the sidebar and on Today, so a
                    // private note's never say what's in it.
                    if !seed.private {
                        f.title = title;
                        f.markers = Some(markers);
                    }
                    f.suggestions = Some(app.good_todos(&seed, &suggestions)?);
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
        // Related notes are only suggested (on the note's panel), never written
        // into it: a vine is a connection you make.
        let near = app.index.lock().unwrap_or_else(|p| p.into_inner()).similar(&seed.id, 5, DUPLICATE_SCORE)?;
        f.duplicate = near.iter().any(|v| app.load(&v.id).is_ok_and(|o| crate::quality::is_duplicate(&seed, &o)));
    }

    // One note per title, as in Obsidian: a second "Q1 Priorities" gets told apart.
    if let Some(t) = f.title.take() {
        f.title = Some(crate::links::unique_title(&t, &seed, &app.live_seeds()));
    }

    // Apply to the file as it is now: you may have typed more meanwhile.
    if let Some((plot, bed, meta)) = &f.placement {
        let garden = app.garden.lock().unwrap_or_else(|p| p.into_inner());
        if garden.bed_meta(plot, bed).is_none() {
            garden.write_bed_meta(plot, bed, meta)?;
        }
    }
    let renamed = app.update(id, |s| {
        if s.bed.is_none() && !s.kept {
            if let Some((plot, bed, _)) = &f.placement {
                s.plot = Some(plot.clone());
                s.bed = Some(bed.clone());
            }
        }
        // Name it from what it's about, unless you named it yourself.
        if s.title_from.as_deref() != Some(TITLE_YOURS) {
            if let Some(t) = &f.title {
                s.title = t.clone();
                s.title_from = Some(TITLE_GARDENER.into());
            }
        }
        if let Some(m) = &f.markers {
            s.markers = m.clone();
        }
        if llm_ready && !f.duplicate {
            s.markers.retain(|m| m != DUPLICATE_MARKER);
        }
        if f.duplicate && !s.markers.iter().any(|m| m == DUPLICATE_MARKER) {
            s.markers.push(DUPLICATE_MARKER.into());
        }
        if let Some(sp) = &f.suggestions {
            s.suggested_sprouts = sp.clone();
        }
        // Earlier tends wrote guesses here; keep only vines you made.
        if !s.vines.is_empty() {
            let said = crate::connections::Connections::load(&app.garden.lock().unwrap_or_else(|p| p.into_inner()).root);
            let mine = s.id.clone();
            s.vines.retain(|v| said.get(&mine, v).is_some_and(|c| c.manual && !c.hidden));
        }
        // Typed in meanwhile: the new words still need reading.
        if s.body == seed.body {
            s.tended = Some(now());
        }
        Ok(())
    })?;
    app.follow_rename(id, &seed.title, &renamed.title);
    // Keep count of what the Gardener did, for the recap.
    let ix = app.index.lock().unwrap_or_else(|p| p.into_inner());
    let new = |now: usize, before: usize| now.saturating_sub(before) as f32;
    if llm_ready {
        ix.log_work("tended", 1.0)?;
    }
    if seed.bed.is_none() && renamed.bed.is_some() {
        ix.log_work("sorted", 1.0)?;
    }
    if renamed.title != seed.title && renamed.title_from.as_deref() == Some(TITLE_GARDENER) {
        ix.log_work("named", 1.0)?;
    }
    if renamed.markers != seed.markers {
        ix.log_work("tagged", 1.0)?;
    }
    ix.log_work("suggested", renamed.suggested_sprouts.iter().filter(|p| !seed.suggested_sprouts.contains(p)).count() as f32)?;
    ix.log_work("linked", new(renamed.vines.iter().filter(|v| !seed.vines.contains(v)).count(), 0))?;
    Ok(())
}

pub(crate) fn gardener_system(persona: Persona) -> String {
    format!(
        "You are the Gardener inside Bloom Notes, a note-taking app. Notes are called seeds. \
         Seeds are organized into a few beds, one per subject. Keep the garden simple: few beds, named after \
         what the notes are about, never after the kind of note. Return JSON only. Never invent facts.\n\n{}",
        persona.guide().guidance
    )
}

async fn classify(
    app: &App,
    o: &Ollama,
    model: &str,
    seed: &Seed,
    needs_bed: bool,
) -> Result<(Option<(String, String, BedMeta)>, Option<String>, Vec<String>, Vec<SuggestedSprout>)> {
    let persona = app.almanac().persona;
    // The 1:1s bed is only for 1:1s, which are filed by how they look, not chosen here.
    let beds: Vec<_> = {
        let garden = app.garden.lock().unwrap_or_else(|p| p.into_inner());
        app.beds_with_meta(&garden)?.into_iter().filter(|(p, _, _)| p != crate::garden::ONE_ON_ONE_PLOT).collect()
    };
    // Only existing beds: new ones come from organizing, which you approve.
    let choosing = needs_bed && !beds.is_empty();
    let bed_list = beds
        .iter()
        .enumerate()
        .map(|(i, (_, _, m))| format!("{}. {}{}", i + 1, m.title, m.description.as_deref().map(|d| format!(" ({d})")).unwrap_or_default()))
        .collect::<Vec<_>>()
        .join("\n");
    let tags = app.common_tags(15);
    let meeting = seed.soil.event.as_ref().map(|e| format!("Meeting: {} ({} people)\n", e.title, e.attendees.len() + 1)).unwrap_or_default();
    let body: String = seed.body.chars().take(5000).collect();
    let today = chrono::Local::now().format("%Y-%m-%d (%A)");
    let prompt = format!(
        "Today is {today}.\n\nSeed title: {}{}\n{meeting}Seed body (Markdown; `- [ ]` lines are existing sprouts/to-dos):\n<<<\n{body}\n>>>\n\n{}\
         Return:\n\
         - title: a short title, 2 to 7 words, for what the seed is about as a whole: its main subject, decision or purpose, \
           not just its first line. Use the names of people, projects or tickets when they matter. No quotes, dates or ending punctuation.\n\
         - bed: {}\n\
         - markers: up to 4 short lowercase topic tags (single words or kebab-case), spelled as in the note. {}\n\
         - action_items: everything the note plainly says someone will do, must do or owes, in the note's own words and starting with who \
           if it isn't the author, that no checkbox (`- [ ]` or `- [x]`) covers. At most 5. Never invent work from facts, definitions, \
           metrics, finished work or ideas; empty if there are none. An ISO date in `due` only if the text gives a day for it.",
        seed.title,
        if seed.title_from.is_none() { " (just its first line)" } else { "" },
        if choosing { format!("Beds:\n{bed_list}\n\n") } else { String::new() },
        if choosing {
            "the number of the bed whose subject this seed belongs to: the same project, system, team or goal, even if the bed's name isn't in it. 0 if it's about something else altogether."
        } else {
            "0."
        },
        if seed.markers.is_empty() { String::new() } else { format!("It is tagged {} now: keep those that still fit. ", seed.markers.join(", ")) },
    );
    let schema = json!({
        "type": "object",
        "properties": {
            "title": { "type": "string" },
            "bed": { "type": "integer" },
            "markers": { "type": "array", "items": { "type": "string" } },
            "action_items": { "type": "array", "items": { "type": "object", "properties": { "text": { "type": "string" }, "due": { "type": "string" } }, "required": ["text"] } }
        },
        "required": ["title", "bed", "markers", "action_items"]
    });
    let v = o.chat_json(model, &gardener_system(persona), &prompt, schema).await?;
    let placement = if choosing { pick_bed(&v["bed"], &beds) } else { None };
    Ok((placement, parse_title(&v), real_tags(parse_markers(&v), seed, &tags), parse_actions(&v, seed)))
}

/// A numbered choice from a list: 1-based, 0 or out of range is none.
fn pick<T: Clone>(v: &Value, list: &[T]) -> Option<T> {
    let n = v.as_i64().or_else(|| v.as_str().and_then(|s| s.trim().trim_end_matches('.').parse().ok()))?;
    (n >= 1).then(|| list.get(n as usize - 1).cloned()).flatten()
}

fn pick_bed(v: &Value, beds: &[(String, String, BedMeta)]) -> Option<(String, String, BedMeta)> {
    pick(v, beds)
}

// ------------------------------------------------------------------ organizing

/// Names that describe a kind of note, not what it's about.
const NOT_SUBJECTS: &[&str] = &[
    "meetings", "meeting", "notes", "note", "tasks", "todos", "to-dos", "ideas", "priorities", "planning", "operations",
    "personal", "misc", "miscellaneous", "other", "general", "1-1s", "one-on-ones", "projects", "updates", "random", "work",
];

/// Has the Gardener regroup every seed into a few subjects, laid out by your
/// strategy. Nothing moves until you apply the plan.
pub async fn plan_organize(app: &App) -> Result<OrganizePlan> {
    if !check(app).await.ok {
        crate::bail!("Organizing needs the Gardener: set up the Gardener in Settings and try again.");
    }
    let a = app.almanac();
    let guide = a.strategy.guide();
    let o = ollama(app);
    let (seeds, _) = app.garden.lock().unwrap_or_else(|p| p.into_inner()).all();
    // 1:1s keep their own bed whatever the strategy.
    let seeds: Vec<Seed> = seeds
        .into_iter()
        .filter(|s| !s.composted && app.may_read(s) && !crate::app::is_draft(s) && s.plot.as_deref() != Some(crate::garden::HARVEST_PLOT) && s.plot.as_deref() != Some(crate::garden::ONE_ON_ONE_PLOT) && !App::is_one_on_one(s) && !(s.kept && s.bed.is_none()))
        .collect();
    let one_on_ones = app.live_seeds().iter().filter(|s| App::is_one_on_one(s) || s.plot.as_deref() == Some(crate::garden::ONE_ON_ONE_PLOT)).count();
    let (plants, _, mulch) = app.plants()?;
    let quiet: HashMap<String, (f32, usize)> = plants.iter().chain(mulch.iter()).map(|p| (p.id.clone(), (p.days_since_edit.min(p.days_since_visit), p.open_sprouts))).collect();
    let beds_before = {
        let garden = app.garden.lock().unwrap_or_else(|p| p.into_inner());
        app.beds_with_meta(&garden)?.into_iter().filter(|(p, _, _)| p != crate::garden::HARVEST_PLOT && p != crate::garden::ONE_ON_ONE_PLOT).count()
    };
    let gist = |s: &Seed| {
        let first: String = text::plain_text(&s.body).lines().map(str::trim).filter(|l| !l.is_empty()).take(3).collect::<Vec<_>>().join(" · ");
        format!("{}: {}", if s.title.is_empty() { "Untitled" } else { &s.title }, first.chars().take(120).collect::<String>())
    };
    let listing = seeds.iter().map(|s| format!("- {}", gist(s))).collect::<Vec<_>>().join("\n");
    app.organize.step(&format!("Finding the subjects your {} notes are about", seeds.len()), Some(seeds.len()));
    app.emit("organize-progress");
    // A handful of notes is one or two subjects, not three.
    let few = seeds.len() < 10;
    let want = (seeds.len() as f32 / 4.0).round().clamp(if few { 2.0 } else { 3.0 }, 7.0) as usize;
    let per_subject_bucket = guide.buckets.len() > 1 && a.strategy != Strategy::Zettelkasten;
    let bucket_names: Vec<&str> = guide.buckets.iter().map(|b| b.title).collect();
    let bucket_help = guide.buckets.iter().map(|b| format!("- {}: {}", b.title, b.description)).collect::<Vec<_>>().join("\n");

    // 1. The subjects.
    let prompt = format!(
        "A person's notes:\n{listing}\n\nWhat are the {} to {want} main SUBJECTS these notes are about? Each should cover several notes; leave out anything only one note is about. A subject is a project, a team, a person or a goal, \
         named in 1 to 3 words, like 'Platform migration' or 'Hiring'. Not a kind of note: never 'Meetings', 'Ideas', 'Tasks' or 'Priorities'. \
         For each, also say in one short phrase what it covers.{}",
        want.saturating_sub(1).max(if few { 1 } else { 3 }),
        if per_subject_bucket { format!("\n\nThey are organized with {}. For each subject also say which part it belongs in:\n{bucket_help}", guide.name) } else { String::new() },
    );
    let mut item = json!({ "type": "object", "properties": { "name": { "type": "string" }, "covers": { "type": "string" } }, "required": ["name", "covers"] });
    if per_subject_bucket {
        item["properties"]["part"] = json!({ "type": "string", "enum": bucket_names });
        item["required"] = json!(["name", "part"]);
    }
    let schema = json!({ "type": "object", "properties": { "subjects": { "type": "array", "items": item } }, "required": ["subjects"] });
    let v = o.chat_json(a.model(Task::Organize), &gardener_system(a.persona), &prompt, schema).await?;
    let mut subjects: Vec<(String, String)> = vec![]; // (title, bucket slug)
    let mut covers: Vec<String> = vec![];
    for s in v["subjects"].as_array().into_iter().flatten() {
        let name = clean_title(s["name"].as_str().or(s.as_str()).unwrap_or(""), "");
        let slug = text::slugify(&name);
        if slug.is_empty() || NOT_SUBJECTS.contains(&slug.as_str()) || subjects.iter().any(|(t, _)| text::slugify(t) == slug) {
            continue;
        }
        let part = s["part"].as_str().unwrap_or("");
        let bucket = guide.buckets.iter().find(|b| b.title.eq_ignore_ascii_case(part) || b.slug == text::slugify(part)).unwrap_or(&guide.buckets[0]);
        subjects.push((name, bucket.slug.to_string()));
        covers.push(s["covers"].as_str().unwrap_or("").trim().to_string());
        if subjects.len() >= want + 1 {
            break;
        }
    }
    if subjects.is_empty() {
        crate::bail!("The Gardener couldn't find subjects in these notes. Try again, or a bigger model.");
    }
    if app.organize.cancelled() {
        crate::bail!("Cancelled.");
    }
    app.organize.log(format!("Found {} subjects: {}", subjects.len(), subjects.iter().map(|(t, _)| t.as_str()).collect::<Vec<_>>().join(", ")));
    app.organize.step("Sorting each note into a subject", None);
    app.organize.sorting_started();
    app.emit("organize-progress");

    // 2. Each seed picks a subject (and, in a slip-box, whether it's a source).
    let none = subjects.len() + 1;
    let options = subjects
        .iter()
        .zip(&covers)
        .enumerate()
        .map(|(i, ((t, _), c))| if c.is_empty() { format!("{}. {t}", i + 1) } else { format!("{}. {t}: {c}", i + 1) })
        .chain(std::iter::once(format!("{none}. None of these: it's about something else")))
        .collect::<Vec<_>>()
        .join("\n");
    let mut groups: Vec<PlanGroup> = vec![];
    let mut unsorted = vec![];
    for s in &seeds {
        if app.organize.cancelled() {
            crate::bail!("Cancelled.");
        }
        let body: String = s.body.chars().take(900).collect();
        let source_q = if a.strategy == Strategy::Zettelkasten { "\n- source: true if the note mostly records what a meeting, doc, talk or article said; false if it's the author's own idea." } else { "" };
        let prompt = format!(
            "Note \"{}\":\n<<<\n{body}\n>>>\n\nWhich subject is this note mostly about?\n{options}\n\nReturn:\n- subject: its number.{source_q}",
            s.title
        );
        let mut props = json!({ "subject": { "type": "integer" } });
        if a.strategy == Strategy::Zettelkasten {
            props["source"] = json!({ "type": "boolean" });
        }
        let schema = json!({ "type": "object", "properties": props, "required": ["subject"] });
        let from = s.plot.as_ref().zip(s.bed.as_ref()).map(|(p, b)| format!("{p}/{b}"));
        let ps = PlanSeed { id: s.id.clone(), title: s.title.clone(), from };
        let chosen = match o.chat_json(a.model(Task::Organize), &gardener_system(a.persona), &prompt, schema).await {
            Ok(v) => pick(&v["subject"], &subjects).map(|(t, b)| (t, if v["source"] == true { "sources".to_string() } else { b })),
            Err(e) => {
                eprintln!("bloom: organize failed for {}: {e}", s.id);
                None
            }
        };
        let name = if s.title.is_empty() { "Untitled" } else { s.title.as_str() };
        let Some((title, mut bucket)) = chosen else {
            app.organize.tick(format!("“{name}” → Unsorted (fits no subject)"), ps.from.is_some());
            app.emit("organize-progress");
            unsorted.push(ps);
            continue;
        };
        // PARA: a project nobody has touched in a month, with nothing open, is archived.
        if a.strategy == Strategy::Para && bucket == "projects" && quiet.get(&s.id).is_some_and(|(d, open)| *d >= 30.0 && *open == 0) {
            bucket = "archive".into();
        }
        let bed = text::slugify(&title);
        let bucket_title = guide.buckets.iter().find(|b| b.slug == bucket).map(|b| b.title).unwrap_or(bucket.as_str());
        let moved = ps.from.as_deref() != Some(&format!("{bucket}/{bed}"));
        app.organize.tick(format!("“{name}” → {bucket_title} / {title}{}", if moved { "" } else { " (stays)" }), moved);
        app.emit("organize-progress");
        match groups.iter_mut().find(|g| g.plot == bucket && g.bed == bed) {
            Some(g) => g.seeds.push(ps),
            None => groups.push(PlanGroup {
                covers: subjects.iter().position(|(t, _)| *t == title).map(|i| covers[i].clone()).filter(|c| !c.is_empty()),
                plot_title: guide.buckets.iter().find(|b| b.slug == bucket).map(|b| b.title.to_string()).unwrap_or_else(|| text::titleize(&bucket)),
                plot: bucket,
                bed,
                title,
                seeds: vec![ps],
            }),
        }
    }
    keep_shared(&mut groups, &mut unsorted);
    let order = |slug: &str| guide.buckets.iter().position(|b| b.slug == slug).unwrap_or(99);
    groups.sort_by(|x, y| order(&x.plot).cmp(&order(&y.plot)).then(y.seeds.len().cmp(&x.seeds.len())));
    let moves = groups.iter().flat_map(|g| g.seeds.iter().map(move |s| (g, s))).filter(|(g, s)| s.from.as_deref() != Some(&format!("{}/{}", g.plot, g.bed))).count()
        + unsorted.iter().filter(|s| s.from.is_some()).count();
    Ok(OrganizePlan { strategy: a.strategy, beds_after: groups.len(), groups, unsorted, moves, beds_before, one_on_ones })
}

/// A bed for one note is only another name for the note: it waits in the
/// Seedbed for company, unless it lives in that bed already.
fn keep_shared(groups: &mut Vec<PlanGroup>, unsorted: &mut Vec<PlanSeed>) {
    let alone = |g: &PlanGroup| g.seeds.len() == 1 && g.seeds[0].from.is_none();
    unsorted.extend(groups.iter().filter(|g| alone(g)).flat_map(|g| g.seeds.clone()));
    groups.retain(|g| !alone(g));
}

/// Where the Gardener says a seed belongs. Small models answer loosely
/// ("Personal", "hiring/backend-engineer", a bed's title instead of its slug),
/// so match existing beds generously and otherwise plant a new one.
fn parse_placement(v: &Value, beds: &[(String, String, BedMeta)], needs_bed: bool, seed_title: &str) -> Option<(String, String, BedMeta)> {
    if !needs_bed {
        return None;
    }
    let mut area = v["area"].as_str().unwrap_or("").trim().to_string();
    let mut bed = v["bed"].as_str().unwrap_or("").trim().to_string();
    if let Some((a, b)) = bed.clone().split_once('/') {
        if area.is_empty() || text::slugify(&area) == text::slugify(a) {
            area = a.trim().to_string();
        }
        bed = b.trim().to_string();
    }
    let plot = text::slugify(&area);
    let mut title = clean_title(&bed, &area);
    let mut slug = text::slugify(&title);

    let same = |b: &str, m: &BedMeta, slug: &str| b == slug || text::slugify(&m.title) == slug;
    if !slug.is_empty() {
        if let Some(found) = beds.iter().find(|(p, b, m)| *p == plot && same(b, m, &slug)) {
            return Some(found.clone());
        }
        // The same subject under another area name: keep it together.
        if let Some(found) = beds.iter().find(|(_, b, m)| same(b, m, &slug)) {
            return Some(found.clone());
        }
    }
    // Only an area (or a generic name): name the bed after the seed.
    if slug.is_empty() || is_generic(&slug) || slug == plot {
        title = clean_title(&seed_title.split_whitespace().take(3).collect::<Vec<_>>().join(" "), &area);
        slug = text::slugify(&title);
    }
    if slug.is_empty() || plot.is_empty() || is_generic(&slug) || is_generic(&plot) {
        return None;
    }
    let kind = if v["kind"] == "project" { BedKind::Project } else { BedKind::Topic };
    Some((plot, slug, BedMeta { title, kind, description: None, person: None, recurring_id: None, ..Default::default() }))
}

/// "Projects: Data contractor" or "Hiring backend engineer" (in Hiring) -> the subject alone.
fn clean_title(raw: &str, area: &str) -> String {
    let mut t = raw.trim().trim_matches(|c: char| c == '"' || c == '\'').trim();
    if let Some((head, rest)) = t.split_once(':') {
        if !rest.trim().is_empty() && head.split_whitespace().count() <= 2 {
            t = rest.trim();
        }
    }
    let lower = t.to_lowercase();
    let area = area.trim().to_lowercase();
    if !area.is_empty() && lower.starts_with(&format!("{area} ")) {
        t = t[area.len()..].trim_start_matches([' ', '-', '/', '·']).trim();
    }
    // "GovCloud and": a name cut short ends on a word that leads nowhere.
    let mut words: Vec<&str> = t.split_whitespace().collect();
    while words.last().is_some_and(|w| matches!(w.to_lowercase().trim_end_matches([',', ':', ';']), "and" | "&" | "or" | "of" | "the" | "a" | "an" | "with" | "for" | "to" | "in" | "on" | "at" | "by" | "from" | "-" | "/" | "·")) {
        words.pop();
    }
    let t = words.join(" ");
    let mut c = t.chars();
    match c.next() {
        Some(f) => f.to_uppercase().chain(c).collect(),
        None => String::new(),
    }
}

/// The Gardener's title for a seed, tidied; `None` if it gave nothing usable.
pub(crate) fn parse_title(v: &Value) -> Option<String> {
    let t = v["title"].as_str()?.trim().trim_matches(|c: char| c == '"' || c == '\'' || c == '*' || c == '#').trim();
    let t = t.trim_end_matches(['.', '!', ':', ';', ',']).trim();
    if t.chars().count() < 3 || is_generic(&text::slugify(t)) {
        return None;
    }
    // "parking at hill street" gets a capital; "iPhone rollout" keeps its own.
    let first = t.split(' ').next().unwrap_or("");
    let fixed = if first.chars().all(char::is_lowercase) { first[..first.chars().next().map_or(0, char::len_utf8)].to_uppercase() + &t[first.chars().next().map_or(0, char::len_utf8)..] } else { t.to_string() };
    let t = fixed.as_str();
    Some(if t.chars().count() > 80 { t.chars().take(79).collect::<String>() + "…" } else { t.to_string() })
}

/// Names that say what a note looks like, not what it's about.
fn is_generic(slug: &str) -> bool {
    matches!(slug, "to-dos" | "todos" | "to-do" | "todo" | "action-items" | "next-steps" | "open-questions" | "questions" | "decisions" | "meeting-notes" | "notes" | "note" | "scratch-pad" | "scratchpad" | "scratch" | "misc" | "miscellaneous" | "general" | "random" | "other" | "untitled" | "seed" | "seeds" | "none" | "new")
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

/// A short tag is a name or an acronym ("sso"), so it must be in the note or
/// already in use: models misspell them ("ssr").
fn real_tags(tags: Vec<String>, seed: &Seed, known: &[String]) -> Vec<String> {
    let said = text::slugify_all(&format!("{} {}", seed.title, text::plain_text(&seed.body)));
    tags.into_iter().filter(|t| t.len() > 4 || known.contains(t) || said.split('-').any(|w| w == t)).collect()
}

/// The to-dos a model found. They're in the note's own words, so being in the
/// note is expected; ones already a checkbox are dropped later, in quality.rs.
/// Days are read from the note itself: models write "Wednesday", or guess.
fn parse_actions(v: &Value, seed: &Seed) -> Vec<SuggestedSprout> {
    let written = chrono::DateTime::parse_from_rfc3339(&seed.updated).map(|t| t.with_timezone(&chrono::Local).date_naive()).unwrap_or_else(|_| chrono::Local::now().date_naive());
    let mut out: Vec<SuggestedSprout> = vec![];
    // What you plainly said you'd do comes first, whether the model noticed or not.
    let said = crate::quality::promises(&seed.body);
    for raw in said.iter().map(String::as_str).chain(v["action_items"].as_array().into_iter().flatten().filter_map(|x| x["text"].as_str())) {
        let t = crate::quality::as_todo(raw.trim().trim_start_matches("- [ ]"));
        if t.len() < 4 || out.iter().any(|o| crate::quality::same_todo(&o.text, &t)) {
            continue;
        }
        let line = crate::quality::source_line(&t, &seed.body);
        // Quoted from another note ("Review the PR · [[Standup]]"): it's a to-do there already.
        if line.as_deref().is_some_and(|l| l.contains("· [[")) {
            continue;
        }
        let due = line.and_then(|l| text::day_in(&l, written));
        out.push(SuggestedSprout { text: t, due });
    }
    out.truncate(5);
    out
}

// ------------------------------------------------------------------ bed summaries

/// Rewrites summaries whose fields or beds changed since they were written,
/// up to `max`. Returns how many it rewrote.
pub async fn refresh_summaries(app: &App, max: usize) -> usize {
    let Ok((plants, _, _)) = app.plants() else { return 0 };
    let mut keys: Vec<String> = plants.iter().filter_map(|p| Some(format!("{}/{}", p.plot.as_ref()?, p.bed.as_ref()?))).collect();
    // fields too (Shipping, Next Up, …): their summary is on the field page
    keys.extend(plants.iter().filter_map(|p| p.plot.clone()).filter(|p| p != HARVEST_PLOT));
    if plants.iter().any(|p| p.bed.is_none()) {
        keys.push("seedbed".into());
    }
    keys.sort();
    keys.dedup();
    let mut done = 0;
    for k in keys {
        if done >= max {
            break;
        }
        if app.bed_summary(&k, &plants).is_ok_and(|b| b.stale) {
            let _ = crate::summary::summarize(app, &k, false).await;
            done += 1;
        }
    }
    done
}

// ------------------------------------------------------------------ plant labels

static LABELING: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

/// Writes a one- or two-word label for seeds that don't have a current one
/// (it's the sign in front of each plant). Returns how many it labeled.
pub async fn refresh_labels(app: &App, max: usize) -> usize {
    use std::sync::atomic::Ordering;
    if LABELING.swap(true, Ordering::SeqCst) {
        return 0;
    }
    let mut done = 0;
    if check(app).await.ok {
        let a = app.almanac();
        let o = ollama(app);
        let seeds = app.readable_seeds();
        for s in seeds.iter().filter(|s| !s.body.trim().is_empty() && s.plot.as_deref() != Some(crate::garden::HARVEST_PLOT)) {
            if done >= max {
                break;
            }
            let body: String = s.body.chars().take(1200).collect();
            let hash = text::content_hash(&format!("{}\n{body}", s.title));
            let key = format!("label:{}", s.id);
            let current = app.index.lock().unwrap_or_else(|p| p.into_inner()).summary(&key).ok().flatten();
            if current.is_some_and(|(_, _, h)| h == hash) {
                continue;
            }
            let prompt = format!(
                "Note titled \"{}\":\n<<<\n{body}\n>>>\n\nGive it a label of ONE or TWO words naming what it's about, like a sign on a garden plant: \
                 'Token service', 'Hiring', 'Demo day', 'Q1 roadmap'. A subject, not the kind of note (never 'Meeting', 'Notes', 'Ideas').",
                s.title
            );
            let schema = json!({ "type": "object", "properties": { "label": { "type": "string" } }, "required": ["label"] });
            let Ok(v) = o.chat_json(a.model(Task::Quick), "You name things in one or two words.", &prompt, schema).await else { continue };
            let label = clean_label(v["label"].as_str().unwrap_or(""));
            if label.is_empty() {
                continue;
            }
            let _ = app.index.lock().unwrap_or_else(|p| p.into_inner()).put_summary(&key, &label, &crate::app::now(), &hash);
            done += 1;
            if done % 8 == 0 {
                app.emit("garden-changed");
            }
        }
    }
    LABELING.store(false, Ordering::SeqCst);
    if done > 0 {
        app.emit("garden-changed");
    }
    done
}

/// "**Token Service.**" -> "Token Service"; at most two words, 18 letters.
fn clean_label(raw: &str) -> String {
    let words: Vec<&str> = raw.split_whitespace().map(|w| w.trim_matches(|c: char| !c.is_alphanumeric())).filter(|w| !w.is_empty()).take(2).collect();
    let mut out = words.join(" ");
    if out.chars().count() > 18 {
        out = words.first().map(|w| w.chars().take(18).collect()).unwrap_or_default();
    }
    let mut c = out.chars();
    c.next().map(|f| f.to_uppercase().collect::<String>() + c.as_str()).unwrap_or_default()
}

// ------------------------------------------------------------------ scratchpad

/// The scratchpad's pieces: blocks separated by blank lines, with a lone
/// heading or "label:" line kept with what follows it.
pub fn scratch_chunks(pad: &str) -> Vec<String> {
    let mut out: Vec<String> = vec![];
    let mut carry = String::new();
    for block in pad.split("\n\n").map(str::trim).filter(|b| !b.is_empty()) {
        let joined = if carry.is_empty() { block.to_string() } else { format!("{carry}\n{block}") };
        let lone_heading = !block.contains('\n') && (block.starts_with('#') || block.ends_with(':'));
        if lone_heading {
            carry = joined;
        } else {
            out.push(joined);
            carry.clear();
        }
    }
    if !carry.is_empty() {
        out.push(carry);
    }
    out
}

/// Suggests where each piece of the scratchpad belongs.
/// `from` is the note the text comes from: never suggested as a place for
/// its own pieces, and when the Gardener may not read it (a private note with
/// an online AI) it's sorted without the Gardener.
pub async fn suggest_routes(app: &App, pad: &str, from: Option<&str>) -> Result<Vec<Route>> {
    let a = app.almanac();
    let o = ollama(app);
    let readable = from.and_then(|id| app.load(id).ok()).is_none_or(|s| app.may_read(&s));
    let llm = readable && check(app).await.ok;
    let mut beds = {
        let garden = app.garden.lock().unwrap_or_else(|p| p.into_inner());
        app.beds_with_meta(&garden)?
    };
    let mut out = vec![];
    // The note's own to-dos, decisions and questions stay with it.
    for chunk in scratch_chunks(pad).into_iter().filter(|c| !summary_list(c)).take(15) {
        let near = if llm {
            match o.embed(&a.embed_model, &chunk).await {
                Ok(v) => app.index.lock().unwrap_or_else(|p| p.into_inner()).nearest(&v, 4, 0.5)?,
                Err(_) => vec![],
            }
        } else {
            let words: String = text::plain_text(&chunk).split_whitespace().filter(|w| w.len() > 3).take(6).collect::<Vec<_>>().join(" ");
            app.index.lock().unwrap_or_else(|p| p.into_inner()).search(&words, 4)?.into_iter().map(|h| crate::model::Vine { id: h.id, title: h.title, bed: h.bed, score: 0.6 }).collect()
        };
        let candidates: Vec<RouteCandidate> = near.iter().filter(|v| Some(v.id.as_str()) != from).map(|v| RouteCandidate { id: v.id.clone(), title: v.title.clone(), score: v.score }).collect();
        let route = if llm {
            match route_by_llm(app, &o, a.model(Task::Quick), &chunk, &candidates, &beds).await {
                Ok(r) => r,
                Err(e) => {
                    eprintln!("bloom: routing failed: {e}");
                    route_by_hand(&chunk, candidates)
                }
            }
        } else {
            route_by_hand(&chunk, candidates)
        };
        // The next piece sees the topics this one proposed, so one subject gets one topic.
        if route.new_bed {
            if let (Some(p), Some(b), Some(t)) = (&route.plot, &route.bed, &route.bed_title) {
                if !beds.iter().any(|(bp, bb, _)| bp == p && bb == b) {
                    beds.push((p.clone(), b.clone(), BedMeta { title: t.clone(), ..Default::default() }));
                }
            }
        }
        out.push(route);
    }
    let roster = app.roster();
    Ok(settle_routes(out, |name| roster.resolve(name.trim_start_matches('@'), None).is_some()))
}

/// The lists Tidy puts at the top of a note ("## To-dos", "## Decisions",
/// "## Open questions"): they're about the whole note, so they stay in it.
fn summary_list(chunk: &str) -> bool {
    let head = chunk.lines().next().unwrap_or("").trim();
    head.starts_with('#') && matches!(text::slugify(head.trim_start_matches('#').trim()).as_str(), "to-dos" | "todos" | "to-do" | "decisions" | "open-questions" | "questions" | "action-items" | "next-steps")
}

/// At most this many new topics from one note: a garden of few beds.
const MAX_NEW_TOPICS: usize = 3;

/// Pieces made sensible as a whole. A person isn't a topic (they have their
/// own page); pieces bound for the same topic become one note there; and one
/// note starts at most a few new topics, the biggest subjects, the rest
/// staying in Unsorted for the Gardener.
fn settle_routes(routes: Vec<Route>, is_person: impl Fn(&str) -> bool) -> Vec<Route> {
    let unsorted = |r: &mut Route, why: &str| {
        r.plot = None;
        r.bed = None;
        r.bed_title = None;
        r.new_bed = false;
        r.reason = why.to_string();
    };
    let mut out: Vec<Route> = vec![];
    for mut r in routes {
        let mentioned = |t: &str| r.chunk.to_lowercase().contains(&format!("@{}", t.to_lowercase()));
        if r.action == "new" && r.new_bed && r.bed_title.as_deref().is_some_and(|t| is_person(t) || mentioned(t)) {
            let who = r.bed_title.clone().unwrap_or_default();
            unsorted(&mut r, &format!("About {who}: a person has their own page, not a topic. It stays in Unsorted, linked to them."));
        }
        let same = (r.action == "new" && r.bed.is_some())
            .then(|| out.iter().position(|o| o.action == "new" && o.plot == r.plot && o.bed == r.bed))
            .flatten();
        match same {
            Some(i) => {
                let o = &mut out[i];
                if o.parts.is_empty() {
                    o.parts.push(o.chunk.clone());
                }
                o.parts.extend(if r.parts.is_empty() { vec![r.chunk.clone()] } else { r.parts.clone() });
                o.chunk = format!("{}\n\n{}", o.chunk, r.chunk);
                o.formatted = format!("{}\n\n{}", o.formatted, r.formatted);
            }
            None => out.push(r),
        }
    }
    // The biggest new subjects keep their topics.
    let mut fresh: Vec<(usize, usize)> = out.iter().enumerate().filter(|(_, r)| r.action == "new" && r.new_bed).map(|(i, r)| (i, r.formatted.len())).collect();
    fresh.sort_by_key(|a| std::cmp::Reverse(a.1));
    for (i, _) in fresh.into_iter().skip(MAX_NEW_TOPICS) {
        unsorted(&mut out[i], "A smaller subject: it stays in Unsorted rather than starting yet another topic.");
    }
    out
}

fn first_words(chunk: &str, n: usize) -> String {
    let line = text::plain_text(chunk).lines().map(str::trim).find(|l| !l.is_empty()).unwrap_or("").to_string();
    let t: Vec<&str> = line.split_whitespace().take(n).collect();
    t.join(" ")
}

/// Without the Gardener: join a very close seed, or start a new one in the seedbed.
fn route_by_hand(chunk: &str, candidates: Vec<RouteCandidate>) -> Route {
    let best = candidates.first().filter(|c| c.score >= 0.72).cloned();
    Route {
        chunk: chunk.to_string(),
        formatted: chunk.to_string(),
        action: if best.is_some() { "append" } else { "new" }.into(),
        seed_id: best.as_ref().map(|b| b.id.clone()),
        seed_title: best.as_ref().map(|b| b.title.clone()),
        title: first_words(chunk, 7),
        plot: None,
        bed: None,
        bed_title: None,
        new_bed: false,
        reason: match &best {
            Some(b) => format!("Very close to “{}”.", b.title),
            None => "Nothing close yet: a new note for the Gardener to sort.".into(),
        },
        candidates,
        parts: vec![],
    }
}

async fn route_by_llm(app: &App, o: &Ollama, model: &str, chunk: &str, candidates: &[RouteCandidate], beds: &[(String, String, BedMeta)]) -> Result<Route> {
    let seeds: Vec<Seed> = candidates.iter().filter_map(|c| app.load(&c.id).ok()).filter(|s| app.may_read(s)).collect();
    let listing = if seeds.is_empty() {
        "(none are close)".to_string()
    } else {
        seeds
            .iter()
            .enumerate()
            .map(|(i, s)| {
                let home = match (&s.plot, &s.bed) {
                    (Some(p), Some(b)) => format!(" (in {p}/{b})"),
                    _ => String::new(),
                };
                format!("{}. “{}”{home}: {}", i + 1, s.title, text::plain_text(&s.body).chars().take(220).collect::<String>().replace('\n', " "))
            })
            .collect::<Vec<_>>()
            .join("\n")
    };
    let guide = app.almanac().strategy.guide();
    let bed_list = if beds.is_empty() {
        "(none yet)".to_string()
    } else {
        beds.iter().map(|(_, _, m)| format!("- {}", m.title)).collect::<Vec<_>>().join("\n")
    };
    let parts = guide.buckets.iter().map(|b| format!("- {}: {}", b.title, b.description)).collect::<Vec<_>>().join("\n");
    let prompt = format!(
        "Today is {}. The author organizes notes with {}.\n\nA piece of the author's scratchpad:\n<<<\n{chunk}\n>>>\n\nSeeds it might belong to:\n{listing}\n\nExisting beds:\n{bed_list}\n\n\
         Return:\n\
         - choice: the number of the seed this piece adds to, only if it's clearly about the same thing; 0 if it should be a new seed.\n\
         - reason: one short sentence on why.\n\
         - formatted: the piece as tidy notes in Markdown, in the author's own words and shorthand: short bullets, its own \
           structure kept. Fix obvious typos. Add nothing that isn't there: no labels, sections or fields the piece doesn't have.\n\
         - title: for a new seed, 2 to 7 words on what it's about as a whole.\n\
         - bed: for a new seed, copy an existing bed's name if it's the same subject; otherwise its subject in 1 to 3 words: a project, system or goal that lasts. Never a person's name and never a kind of note like Meetings or Ideas.\n\
         - area: for a new seed, which part of the garden:\n{parts}",
        chrono::Local::now().format("%Y-%m-%d (%A)"),
        guide.name,
    );
    let area_names: Vec<&str> = guide.buckets.iter().map(|b| b.title).collect();
    let schema = json!({
        "type": "object",
        "properties": {
            "choice": { "type": "integer" },
            "reason": { "type": "string" },
            "formatted": { "type": "string" },
            "title": { "type": "string" },
            "area": { "type": "string", "enum": area_names },
            "bed": { "type": "string" }
        },
        "required": ["choice", "reason", "formatted", "title", "area", "bed"]
    });
    let v = o.chat_json(model, &gardener_system(app.almanac().persona), &prompt, schema).await?;
    Ok(read_route(&v, chunk, candidates, &seeds, beds))
}

/// Labels the model filled with nothing ("**Value:** ?", "Later: --",
/// "Owner: TBD", or "Done when:" with nothing under it) taken out: a line
/// that says it doesn't know says nothing. A line you wrote yourself stays.
fn without_blanks(formatted: &str, chunk: &str) -> String {
    // "Label:" (bold or not, maybe a bullet), then nothing or a stand-in for nothing.
    static BLANK: LazyLock<regex::Regex> = LazyLock::new(|| {
        regex::Regex::new(r"(?i)^\s*(?:[-*]\s+)?(?:\*\*|__)?\p{L}[\p{L} /']{0,24}:(?:\*\*|__)?\s*(?:\*\*|__)?(?P<v>\?+|-+|—|–|n/?a|tbd|tbc|unknown|none|not stated|not specified|unclear|\(none\)|\(unknown\)|\.\.\.|…)?(?:\*\*|__)?\s*$").unwrap()
    });
    let yours: BTreeSet<String> = chunk.lines().map(|l| l.trim().to_lowercase()).collect();
    let lines: Vec<&str> = formatted.lines().collect();
    let kept: Vec<&str> = lines
        .iter()
        .enumerate()
        .filter(|(i, line)| {
            let Some(c) = BLANK.captures(line) else { return true };
            if yours.contains(&line.trim().to_lowercase()) {
                return true;
            }
            if c.name("v").is_some() {
                return false;
            }
            // An empty label is a heading when a list follows it ("Later:" then "- polish").
            lines.get(i + 1).is_some_and(|n| {
                let n = n.trim_start();
                n.starts_with("- ") || n.starts_with("* ")
            })
        })
        .map(|(_, l)| *l)
        .collect();
    let text = kept.join("\n");
    let text = text.trim();
    if text.is_empty() { chunk.to_string() } else { text.to_string() }
}

fn read_route(v: &Value, chunk: &str, candidates: &[RouteCandidate], seeds: &[Seed], beds: &[(String, String, BedMeta)]) -> Route {
    let formatted = v["formatted"].as_str().map(str::trim).filter(|f| !f.is_empty()).unwrap_or(chunk);
    let formatted = without_blanks(formatted, chunk);
    let reason = v["reason"].as_str().unwrap_or("").trim().to_string();
    let title = parse_title(v).unwrap_or_else(|| first_words(chunk, 7));
    let choice = v["choice"].as_i64().unwrap_or(0);
    if choice >= 1 && (choice as usize) <= seeds.len() {
        let s = &seeds[choice as usize - 1];
        return Route {
            chunk: chunk.to_string(),
            formatted,
            action: "append".into(),
            seed_id: Some(s.id.clone()),
            seed_title: Some(s.title.clone()),
            title,
            plot: s.plot.clone(),
            bed: s.bed.clone(),
            bed_title: None,
            new_bed: false,
            reason,
            candidates: candidates.to_vec(),
            parts: vec![],
        };
    }
    let placement = parse_placement(v, beds, true, &title);
    let new_bed = placement.as_ref().is_some_and(|(p, b, _)| !beds.iter().any(|(bp, bb, _)| bp == p && bb == b));
    Route {
        chunk: chunk.to_string(),
        formatted,
        action: "new".into(),
        seed_id: None,
        seed_title: None,
        title,
        plot: placement.as_ref().map(|(p, _, _)| p.clone()),
        bed: placement.as_ref().map(|(_, b, _)| b.clone()),
        bed_title: placement.map(|(_, _, m)| m.title),
        new_bed,
        reason,
        candidates: candidates.to_vec(),
        parts: vec![],
    }
}

// ------------------------------------------------------------------ ask

/// Answers a question from your notes, citing them. Finds notes by meaning
/// (embeddings) and by words, then has the Gardener answer from those alone.
pub async fn ask(app: &App, question: &str) -> Result<Answer> {
    if !check(app).await.ok {
        crate::bail!("Asking needs the Gardener: set up the Gardener in Settings and try again.");
    }
    let a = app.almanac();
    let o = ollama(app);
    let mut ids: Vec<String> = vec![];
    if let Ok(v) = o.embed(&a.embed_model, question).await {
        ids.extend(app.index.lock().unwrap_or_else(|p| p.into_inner()).nearest(&v, 6, 0.45)?.into_iter().map(|v| v.id));
    }
    for h in app.search(question).unwrap_or_default().into_iter().take(4) {
        if !ids.contains(&h.id) {
            ids.push(h.id);
        }
    }
    let seeds: Vec<Seed> = ids.iter().filter_map(|id| app.load(id).ok()).filter(|s| !s.composted && app.may_read(s)).take(8).collect();
    if seeds.is_empty() {
        return Ok(Answer { answer: "I couldn't find anything in your notes about that.".into(), sources: vec![] });
    }
    let material = seeds
        .iter()
        .enumerate()
        .map(|(i, s)| format!("[{}] {} (edited {})\n{}", i + 1, if s.title.is_empty() { "Untitled" } else { &s.title }, &s.updated[..10.min(s.updated.len())], s.body.chars().take(1800).collect::<String>()))
        .collect::<Vec<_>>()
        .join("\n\n");
    let prompt = format!(
        "Today is {}. My notes:\n\n{material}\n\nQuestion: {question}\n\n\
         Answer from these notes only, briefly (a few sentences or bullets). Cite the notes you used like [1] or [2][3]. \
         If the notes don't answer it, say so and say what's closest.",
        chrono::Local::now().format("%Y-%m-%d")
    );
    let answer = o.chat_text(a.model(Task::Ask), &gardener_system(a.persona), &prompt).await?.trim().to_string();
    app.index.lock().unwrap_or_else(|p| p.into_inner()).log_work("answer", 1.0)?;
    Ok(Answer { answer, sources: seeds.iter().map(crate::app::summarize).collect() })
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
        .filter(|s| !s.composted && s.plot.as_deref() != Some(HARVEST_PLOT) && !s.body.trim().is_empty() && App::shareable(s))
        .filter(|s| chrono::DateTime::parse_from_rfc3339(&s.updated).map(|t| t.with_timezone(&Utc).to_rfc3339() >= cutoff).unwrap_or(false))
        .collect();
    let sprouts = app.sprouts(false, None)?;
    let start = (chrono::Local::now() - chrono::Duration::days(days - 1)).format("%b %-d");
    let end = chrono::Local::now().format("%b %-d, %Y");
    let title = format!("Summary · {start}–{end}");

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
            .chat_text(a.model(Task::Writing), &format!("You are the Gardener in Bloom Notes. {}", guide.guidance), &prompt)
            .await
            .unwrap_or_default()
    } else {
        String::new()
    };
    if body.is_empty() {
        body = format!("## Notes\n\n{}", seeds.iter().map(|s| format!("- {}\n", if s.title.is_empty() { "Untitled" } else { &s.title })).collect::<String>());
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
    // Nothing to send, and no key yet: a readable copy kept now would be sent
    // along with the first real backup.
    if a.github_remote.trim().is_empty() && a.encrypt_private && !secrets::has("backup_key") {
        let msg = "No GitHub backup set up".to_string();
        app.set_status(|s| (s.sync_state, s.sync_message) = (SyncState::Disabled, msg.clone()));
        return Ok(msg);
    }
    let key = secrets::get("backup_key").map(|k| crate::sealed::Key::parse(&k)).transpose();
    let result = match key {
        Ok(None) if a.encrypt_private => Err(crate::error::Error::msg("Nothing is sent until you've saved a recovery key. It takes a minute: Settings, Backup & privacy.")),
        Ok(key) => {
            // What the other Macs decided first: notes they checked needn't be read again.
            let _ = crate::choices::sync(app);
            if a.encrypt_private {
                // What's new is looked at first, so most of it needn't be locked at all.
                crate::sensitive::look(app, true).await;
                let _ = crate::choices::sync(app);
            }
            let mut tries = 0;
            let r = loop {
                let checks = crate::sensitive::Checks::of(app);
                let open = |s: &Seed, out: bool| App::shareable(s) && checks.may_go_readable(s, out);
                let r = sync::sync(&root, &a.github_remote, token.as_deref(), a.encrypt_private, key.as_ref(), a.encrypt_private.then_some(&open as &(dyn Fn(&Seed, bool) -> bool + Sync))).await;
                tries += 1;
                match &r {
                    Err(e) if e.to_string() == sync::CHANGED && tries < 4 => tokio::time::sleep(std::time::Duration::from_secs(2)).await,
                    _ => break r,
                }
            };
            // And what came with the pull. It goes up with the next backup.
            if r.is_ok() && crate::choices::sync(app).is_ok_and(|n| n > 0) {
                app.emit("garden-changed");
            }
            r
        }
        Err(e) => Err(e),
    };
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
pub async fn run_schedule(app: Arc<App>, notify: impl Fn(&str, &str) + Send + 'static, open: impl Fn(serde_json::Value) + Send + 'static) {
    let mut prompts = crate::day::PromptState::default();
    // Reminders already announced: (note, when).
    let mut told: std::collections::HashSet<(String, String)> = std::collections::HashSet::new();
    // A first pass shortly after launch.
    tokio::time::sleep(Duration::from_secs(20)).await;
    if crate::automations::is_on(&app.almanac(), "tend") {
        let _ = tend(&app, None).await;
    }
    loop {
        // Everything on a schedule (Automations), then what follows your day and your calendar.
        crate::automations::tick(&app, &notify, &open).await;
        if let Err(e) = crate::day::tick(&app, &mut prompts, &notify, &open).await {
            eprintln!("bloom: daily prompts: {e}");
        }
        let hour: u32 = chrono::Local::now().format("%H").to_string().parse().unwrap_or(0);
        // Reminders you set on notes, when they come due (date-only ones from 9am).
        if crate::automations::is_on(&app.almanac(), "reminders") {
            for s in app.due_reminders() {
                let Some(r) = s.remind.clone() else { continue };
                if !r.contains('T') && hour < 9 {
                    continue;
                }
                if told.insert((s.id.clone(), r.clone())) {
                    let title = if s.title.is_empty() { "A note".to_string() } else { s.title.clone() };
                    let again = match s.remind_every.as_deref() {
                        Some("day") => " (every day)",
                        Some("weekday") => " (every weekday)",
                        Some("week") => " (every week)",
                        Some("month") => " (every month)",
                        _ => "",
                    };
                    notify("🔔 Reminder", &format!("{title}{again}"));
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
    fn organizing_makes_no_beds_for_one_note() {
        let note = |id: &str, from: Option<&str>| PlanSeed { id: id.into(), title: String::new(), from: from.map(str::to_string) };
        let bed = |b: &str, seeds| PlanGroup { plot: "topics".into(), plot_title: "Topics".into(), bed: b.into(), title: b.into(), covers: None, seeds };
        let mut groups = vec![bed("office-move", vec![note("a", None), note("b", None)]), bed("boiler", vec![note("c", None)]), bed("hiring", vec![note("d", Some("topics/hiring"))])];
        let mut unsorted = vec![];
        keep_shared(&mut groups, &mut unsorted);
        assert_eq!(groups.iter().map(|g| g.bed.as_str()).collect::<Vec<_>>(), vec!["office-move", "hiring"]);
        assert_eq!(unsorted[0].id, "c");
    }

    #[test]
    fn reads_the_gardeners_answer() {
        let beds = vec![(
            "projects".to_string(),
            "platform-migration".to_string(),
            BedMeta { title: "Platform migration".into(), kind: BedKind::Project, description: None, person: None, recurring_id: None, ..Default::default() },
        )];
        let v = json!({"area": "projects", "bed": "platform-migration", "markers": ["Auth", "migration", "auth"], "action_items": [{"text": "Email Diego the plan", "due": "2026-12-19"}, {"text": "post role"}]});
        assert_eq!(parse_placement(&v, &beds, true, "x").unwrap().1, "platform-migration");
        assert!(parse_placement(&v, &beds, false, "x").is_none());
        assert_eq!(parse_markers(&v), vec!["auth", "migration"]);
        // In the note's own words, as asked: these used to be thrown away for being in the note.
        let seed = Seed { body: "- [ ] post role\n- I'll email Diego the plan by Dec 21".into(), updated: Utc::now().to_rfc3339().replace(&Utc::now().format("%Y").to_string(), "2026"), ..Default::default() };
        let v = json!({"action_items": [{"text": "I'll email Diego the plan by Dec 21", "due": "Dec 21"}, {"text": "post role"}]});
        let mut actions = parse_actions(&v, &seed);
        assert_eq!(actions[0].text, "Email Diego the plan by Dec 21");
        assert!(actions[0].due.as_deref().is_some_and(|d| d.ends_with("-12-21")), "the day is read from the note");
        let fresh = Seed { updated: Utc::now().to_rfc3339(), ..seed };
        actions.retain(|a| crate::quality::worthwhile_todo(&a.text, &fresh));
        let quoted = Seed { body: "- Review Sam's PR · [[Standup]]".into(), ..fresh.clone() };
        assert!(parse_actions(&json!({"action_items": [{"text": "Review Sam's PR"}]}), &quoted).is_empty());
        assert_eq!(actions.len(), 1, "already-written sprouts aren't suggested again");

        let new = json!({"area": "Work", "bed": "Hiring Q1", "kind": "project", "markers": [], "action_items": []});
        let (plot, slug, meta) = parse_placement(&new, &beds, true, "x").unwrap();
        assert_eq!((plot.as_str(), slug.as_str(), meta.kind), ("work", "hiring-q1", BedKind::Project));
    }

    #[test]
    fn names_areas_and_beds_from_the_subject() {
        let beds = vec![(
            "work".to_string(),
            "platform-migration".to_string(),
            BedMeta { title: "Platform migration".into(), kind: BedKind::Project, description: None, person: None, recurring_id: None, ..Default::default() },
        )];
        let place = |area: &str, bed: &str| parse_placement(&json!({"area": area, "bed": bed}), &beds, true, "Vendor contract renewal");

        // Any area the Gardener comes up with, not a fixed list.
        let (plot, slug, meta) = place("Personal", "Errands").unwrap();
        assert_eq!((plot.as_str(), slug.as_str(), meta.title.as_str()), ("personal", "errands", "Errands"));
        // Prefixes repeating the area are dropped.
        assert_eq!(place("Projects", "Projects: data contractor").unwrap().2.title, "Data contractor");
        assert_eq!(place("Hiring", "Hiring backend engineer").unwrap().1, "backend-engineer");
        // A subject that already has a bed goes there.
        assert_eq!(place("Engineering", "Platform migration").unwrap().0, "work");
        // A bed's title, or "area/bed" in one field, finds the existing bed.
        assert_eq!(place("", "work/platform-migration").unwrap().1, "platform-migration");
        assert_eq!(place("Work", "Platform Migration").unwrap().1, "platform-migration");
        // Only an area, or a name that describes the format: the bed is named after the seed.
        assert_eq!(place("Projects", "").unwrap().1, "vendor-contract-renewal");
        assert_eq!(place("Personal", "Misc").unwrap().2.title, "Vendor contract renewal");
        assert!(place("Notes", "Scratch pad").is_none());
    }

    #[test]
    fn scratchpad_splits_into_pieces_and_routes() {
        let pad = "call dentist\n\nMigration:\n- token svc blocked\n- ask Jordan\n\n# Ideas\n\ndemo day fridays";
        assert_eq!(scratch_chunks(pad), vec!["call dentist", "Migration:\n- token svc blocked\n- ask Jordan", "# Ideas\ndemo day fridays"]);

        let beds = vec![("work".to_string(), "platform-migration".to_string(), BedMeta { title: "Platform migration".into(), kind: BedKind::Project, description: None, person: None, recurring_id: None, ..Default::default() })];
        let seed = Seed { id: "m".into(), title: "Migration plan".into(), plot: Some("work".into()), bed: Some("platform-migration".into()), ..Default::default() };
        let cands = vec![RouteCandidate { id: "m".into(), title: "Migration plan".into(), score: 0.8 }];
        let r = read_route(&json!({"choice": 1, "reason": "same work", "formatted": "- token svc **blocked**", "title": "x", "area": "", "bed": ""}), "token svc blocked", &cands, &[seed.clone()], &beds);
        assert_eq!((r.action.as_str(), r.seed_id.as_deref()), ("append", Some("m")));
        let r = read_route(&json!({"choice": 0, "reason": "", "formatted": "", "title": "Dentist appointment", "area": "Personal", "bed": "Health"}), "call dentist", &cands, &[seed], &beds);
        assert_eq!((r.action.as_str(), r.plot.as_deref(), r.bed.as_deref(), r.new_bed), ("new", Some("personal"), Some("health"), true));
        assert_eq!(r.formatted, "call dentist", "falls back to what you wrote");
        assert_eq!(route_by_hand("lunch w/ sam", vec![]).action, "new");
    }
    fn piece(chunk: &str, plot: &str, bed: &str, title: &str, new_bed: bool) -> Route {
        Route {
            chunk: chunk.into(), formatted: chunk.into(), action: "new".into(), seed_id: None, seed_title: None, title: chunk.into(),
            plot: Some(plot.into()), bed: Some(bed.into()), bed_title: Some(title.into()), new_bed, reason: String::new(), candidates: vec![], parts: vec![],
        }
    }

    #[test]
    fn one_meeting_makes_few_real_topics() {
        let routes = vec![
            piece("## GovCloud\n- Snowflake in GovCloud", "work", "govcloud", "GovCloud", true),
            piece("## People\n- @Matt runs data", "work", "matt", "Matt", true),
            piece("## Illuminate\n- US people required", "work", "govcloud", "GovCloud", true),
            piece("## Omni\n- BI layer, $60k a year for the platform", "work", "omni", "Omni", true),
            piece("## Salesforce\n- start again, a long story about why", "work", "salesforce", "Salesforce", true),
            piece("## Linear\n- kanban", "work", "linear", "Linear", true),
        ];
        let got = settle_routes(routes, |n| n == "Dana");
        // GovCloud's two pieces are one note; Matt is a person, not a topic.
        assert_eq!(got.len(), 5);
        assert_eq!(got[0].parts.len(), 2);
        assert!(got[0].formatted.contains("Snowflake") && got[0].formatted.contains("US people"));
        assert_eq!(got[1].bed, None);
        assert!(got[1].reason.contains("person"));
        // Three new topics at most: the smallest subject waits in Unsorted.
        assert_eq!(got.iter().filter(|r| r.new_bed).count(), 3);
        assert_eq!(got[4].bed, None, "{:?}", got[4].bed_title);
    }

    #[test]
    fn labels_with_nothing_known_are_left_out() {
        let made = "**Value:** ?\n- [ ] Ship the export\n**Done when:** \n\nLater: --";
        assert_eq!(without_blanks(made, "ship the export"), "- [ ] Ship the export");
        // What the note does say stays, and so does a label heading a list.
        let good = "**Value:** saves support 5 hours a week\n- [ ] Ship the export\nLater:\n- dark mode";
        assert_eq!(without_blanks(good, "ship the export"), good);
        // A placeholder you typed yourself is yours to keep.
        assert_eq!(without_blanks("Owner: TBD\n- call Sam", "Owner: TBD\ncall Sam"), "Owner: TBD\n- call Sam");
    }

    #[test]
    fn a_meetings_lists_stay_and_names_dont_dangle() {
        assert!(summary_list("## To-dos\n- [ ] call Sam"));
        assert!(summary_list("## Open questions\n- remote?"));
        assert!(!summary_list("## GovCloud\n- Snowflake"));
        assert_eq!(clean_title("GovCloud and", ""), "GovCloud");
        assert_eq!(clean_title("Data for the", ""), "Data");
    }


    #[test]
    fn titles_come_tidied() {
        assert_eq!(parse_title(&json!({"title": "\"Q1 headcount ask for Sarah.\""})).as_deref(), Some("Q1 headcount ask for Sarah"));
        assert_eq!(parse_title(&json!({"title": "Notes"})), None);
        assert_eq!(parse_title(&json!({"title": "To-dos"})), None);
        assert_eq!(parse_title(&json!({"title": ""})), None);
        assert_eq!(parse_title(&json!({})), None);
    }
}

/// Plans (never applies) an organize on a copy of a real garden:
/// `BLOOM_TRY_GARDEN=<copy> cargo test try_organize -- --ignored --nocapture`.
#[cfg(test)]
mod try_it {
    use super::*;
    use crate::almanac::Almanac;
    use crate::index::Index;

    #[tokio::test]
    #[ignore]
    async fn try_organize() {
        let Ok(path) = std::env::var("BLOOM_TRY_GARDEN") else { return };
        // BLOOM_TRY_APPLY=topics plans once with that strategy and applies it.
        if let Ok(which) = std::env::var("BLOOM_TRY_APPLY") {
            let strategy: Strategy = serde_json::from_value(json!(which)).unwrap();
            let almanac = Almanac { garden_path: path.clone(), chat_model: "llama3.2:3b".into(), strategy, ..Default::default() };
            let app = App::new(almanac, Index::in_memory().unwrap()).unwrap();
            let plan = plan_organize(&app).await.unwrap();
            for g in &plan.groups {
                println!("  [{}] {} / {}: {}", g.seeds.len(), g.plot_title, g.title, g.seeds.iter().map(|s| s.title.chars().take(26).collect::<String>()).collect::<Vec<_>>().join(" | "));
            }
            println!("  [{}] Seedbed", plan.unsorted.len());
            println!("moved {}", app.apply_organize(&plan).unwrap());
            return;
        }
        for strategy in [Strategy::Topics, Strategy::Para, Strategy::Gfd] {
            let almanac = Almanac { garden_path: path.clone(), chat_model: "llama3.2:3b".into(), strategy, ..Default::default() };
            let app = App::new(almanac, Index::in_memory().unwrap()).unwrap();
            let plan = plan_organize(&app).await.unwrap();
            println!("\n=== {:?}: {} beds -> {} beds, {} moves", strategy, plan.beds_before, plan.beds_after, plan.moves);
            for g in &plan.groups {
                println!("  [{}] {} / {}: {}", g.seeds.len(), g.plot_title, g.title, g.seeds.iter().map(|s| s.title.chars().take(26).collect::<String>()).collect::<Vec<_>>().join(" | "));
            }
            println!("  [{}] Seedbed: {}", plan.unsorted.len(), plan.unsorted.iter().map(|s| s.title.chars().take(26).collect::<String>()).collect::<Vec<_>>().join(" | "));
        }
    }
}

#[cfg(test)]
mod try_people {
    use crate::almanac::Almanac;
    use crate::app::App;
    use crate::index::Index;

    /// `BLOOM_TRY_GARDEN=<copy> cargo test try_people -- --ignored --nocapture`
    #[test]
    #[ignore]
    fn try_people() {
        let Ok(path) = std::env::var("BLOOM_TRY_GARDEN") else { return };
        let app = App::new(Almanac { garden_path: path, ..Default::default() }, Index::in_memory().unwrap()).unwrap();
        let f = app.farmers().unwrap();
        for p in &f.people {
            println!("{:<22} notes {:>2} meetings {:>2} todos {:>2}  {:?}", p.farmer.name, p.notes, p.meetings, p.open_todos, p.farmer.handles);
        }
        for m in &f.merges {
            println!("merge? {} -> {}: {}", m.from, m.into, m.reason);
        }
        for t in app.themes().unwrap().iter().take(15) {
            println!("#{} {} {:?}", t.slug, t.count, t.beds);
        }
    }
}
