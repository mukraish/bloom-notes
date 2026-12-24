//! The running app: shared state and every garden operation the UI calls.
//! Locks are std mutexes held only around quick file/index work, never across
//! an `.await`. Order when both are needed: garden, then index.

use crate::almanac::Almanac;
use crate::error::{Error, Result};
use crate::garden::{Garden, HARVEST_PLOT};
use crate::health::{self, Nudge, Plant};
use crate::index::Index;
use crate::model::*;
use crate::roots::{atlassian, google};
use crate::strategy::Strategy;
use crate::{secrets, text, threads};
use chrono::Utc;
use std::collections::{HashMap, HashSet};
use std::sync::{Mutex, OnceLock, RwLock};
use tauri::{AppHandle, Emitter};

pub struct App {
    pub almanac: RwLock<Almanac>,
    pub garden: Mutex<Garden>,
    pub index: Mutex<Index>,
    pub google: tokio::sync::Mutex<google::GoogleState>,
    pub status: Mutex<GardenerStatus>,
    pub http: reqwest::Client,
    /// One tending pass and one sync at a time.
    pub tending: tokio::sync::Mutex<()>,
    pub syncing: tokio::sync::Mutex<()>,
    /// Looking for notes that should be private.
    pub looking: tokio::sync::Mutex<()>,
    /// When private notes were last open, with Touch ID on (see `lock`).
    pub unlocked: Mutex<Option<std::time::Instant>>,
    pub handle: OnceLock<AppHandle>,
    /// When each seed last counted as showing up in a search: Forage searches
    /// as you type, so one search shouldn't count once per keystroke.
    pub search_seen: Mutex<HashMap<String, std::time::Instant>>,
    /// The background Organize run, if any.
    pub organize: crate::organize::Tracker,
    /// The meeting being transcribed, if any: only ever in memory.
    pub listen: crate::listen::Desk,
}

/// The old scratchpad: one file, outside any bed (the leading _ keeps it from
/// being read as a seed). Its text moves into a note the first time Bloom opens.
const SCRATCHPAD: &str = "_scratchpad.md";

/// A note's text without the pieces planted elsewhere, blank lines tidied;
/// empty when nothing's left but space.
/// A piece's lines, to be found in the note however many blank lines sit
/// between them.
fn loosely(part: &str) -> Option<regex::Regex> {
    let lines: Vec<String> = part.lines().map(str::trim_end).filter(|l| !l.trim().is_empty()).map(regex::escape).collect();
    if lines.is_empty() {
        return None;
    }
    regex::Regex::new(&lines.join(r"[ \t]*\n(?:[ \t]*\n)*")).ok()
}

fn take_off(body: &str, routes: &[Route]) -> String {
    let mut left = body.to_string();
    for r in routes {
        let parts: Vec<&str> = if r.parts.is_empty() { vec![r.chunk.trim()] } else { r.parts.iter().map(|p| p.trim()).collect() };
        for part in parts.into_iter().filter(|p| !p.is_empty()) {
            if let Some(i) = left.find(part) {
                left.replace_range(i..i + part.len(), "");
            } else if let Some(m) = loosely(part).and_then(|re| re.find(&left).map(|m| m.range())) {
                // The same lines, with blank lines between them or not ("## Heading" then a gap then its list).
                left.replace_range(m, "");
            }
        }
    }
    let kept: Vec<&str> = left.split("\n\n").map(str::trim_end).filter(|b| !b.trim().is_empty()).collect();
    if kept.is_empty() { String::new() } else { kept.join("\n\n") + "\n" }
}

pub fn now() -> String {
    chrono::Local::now().to_rfc3339_opts(chrono::SecondsFormat::Secs, false)
}

fn lock<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|p| p.into_inner())
}

impl App {
    pub fn new(almanac: Almanac, index: Index) -> Result<App> {
        let garden = Garden::open(almanac.garden_root())?;
        crate::images::set_root(&almanac.garden_root());
        let http = reqwest::Client::builder().user_agent("BloomNotes/0.1").build()?;
        let sync_state = if almanac.github_remote.trim().is_empty() { SyncState::Disabled } else { SyncState::Idle };
        let app = App {
            almanac: RwLock::new(almanac),
            garden: Mutex::new(garden),
            index: Mutex::new(index),
            google: Default::default(),
            status: Mutex::new(GardenerStatus {
                state: GardenerState::Idle,
                message: "The Gardener is resting".into(),
                last_tended: None,
                sync_message: if sync_state == SyncState::Disabled { "No GitHub backup set up" } else { "GitHub backup is on" }.into(),
                sync_state,
                last_sync: None,
                update: None,
            }),
            http,
            tending: Default::default(),
            syncing: Default::default(),
            looking: Default::default(),
            unlocked: Default::default(),
            handle: OnceLock::new(),
            search_seen: Default::default(),
            organize: Default::default(),
            listen: Default::default(),
        };
        app.reindex()?;
        app.move_scratchpad_into_a_note()?;
        Ok(app)
    }

    pub fn almanac(&self) -> Almanac {
        self.almanac.read().unwrap_or_else(|p| p.into_inner()).clone()
    }

    pub fn emit(&self, event: &str) {
        if let Some(h) = self.handle.get() {
            let _ = h.emit(event, ());
        }
    }

    pub fn set_status(&self, f: impl FnOnce(&mut GardenerStatus)) {
        let snapshot = {
            let mut s = lock(&self.status);
            f(&mut s);
            s.clone()
        };
        if let Some(h) = self.handle.get() {
            let _ = h.emit("status-changed", snapshot);
        }
    }

    pub fn status(&self) -> GardenerStatus {
        lock(&self.status).clone()
    }

    /// Re-reads every file into the index. Called at start and when the garden moves.
    pub fn reindex(&self) -> Result<Vec<String>> {
        let garden = lock(&self.garden);
        let (seeds, problems) = garden.all();
        lock(&self.index).rebuild(&seeds)?;
        for p in &problems {
            eprintln!("bloom: skipped {p}");
        }
        Ok(problems)
    }

    pub fn save_almanac(&self, next: Almanac) -> Result<Almanac> {
        let moved = next.garden_root() != self.almanac().garden_root();
        next.save()?;
        *self.almanac.write().unwrap_or_else(|p| p.into_inner()) = next.clone();
        if moved {
            *lock(&self.garden) = Garden::open(next.garden_root())?;
            crate::images::set_root(&next.garden_root());
            self.reindex()?;
            self.move_scratchpad_into_a_note()?;
            self.emit("garden-changed");
        }
        self.set_status(|s| {
            if next.github_remote.trim().is_empty() {
                s.sync_state = SyncState::Disabled;
                s.sync_message = "No GitHub backup set up".into();
            } else if s.sync_state == SyncState::Disabled {
                s.sync_state = SyncState::Idle;
                s.sync_message = "Backup ready".into();
            }
        });
        Ok(next)
    }

    // ------------------------------------------------------------ seeds

    pub fn load(&self, id: &str) -> Result<Seed> {
        let garden = lock(&self.garden);
        let path = lock(&self.index).path_of(id)?;
        match path {
            Some(p) => garden.read(&p),
            None => Err(Error::msg("That note isn't here any more.")),
        }
    }

    pub fn visit(&self, id: &str) -> Result<Seed> {
        let seed = self.load(id)?;
        let ix = lock(&self.index);
        ix.record_visit(id)?;
        ix.record_activity(id, crate::index::VISIT, 1.0)?;
        Ok(seed)
    }

    fn store(&self, garden: &Garden, seed: &mut Seed) -> Result<()> {
        garden.write(seed)?;
        lock(&self.index).upsert(seed)
    }

    /// Writes a changed seed under the garden lock, starting from the file on disk.
    pub fn update(&self, id: &str, f: impl FnOnce(&mut Seed) -> Result<()>) -> Result<Seed> {
        let garden = lock(&self.garden);
        let path = lock(&self.index).path_of(id)?.ok_or_else(|| Error::msg("That note isn't here any more."))?;
        let mut seed = garden.read(&path)?;
        f(&mut seed)?;
        self.store(&garden, &mut seed)?;
        Ok(seed)
    }

    pub async fn create(&self, attach_context: bool, event: Option<CalendarEvent>, bed: Option<BedRef>) -> Result<Seed> {
        let event = match event {
            Some(e) => Some(e),
            None if attach_context && bed.is_none() => self.current_event().await.ok().flatten(),
            None => None,
        };
        let stamp = now();
        let mut seed = Seed {
            id: ulid::Ulid::generate().to_string(),
            created: stamp.clone(),
            updated: stamp,
            soil: Soil { event, ..Default::default() },
            ..Default::default()
        };
        let garden = lock(&self.garden);
        if let Some(b) = bed {
            seed.plot = Some(b.plot);
            seed.bed = Some(b.slug);
        } else if let Some((plot, bed, meta)) = self.place_by_soil(&garden, &seed) {
            // Meeting notes go straight into the meeting's bed.
            if garden.bed_meta(&plot, &bed).is_none() {
                garden.write_bed_meta(&plot, &bed, &meta)?;
            }
            seed.plot = Some(plot);
            seed.bed = Some(bed);
        }
        if let Some(e) = &seed.soil.event {
            lock(&self.index).remember_people(&e.attendees)?;
        }
        self.store(&garden, &mut seed)?;
        Ok(seed)
    }

    /// Saves what the UI owns (title, body, meeting) and keeps what the
    /// Gardener owns (bed, markers, vines, suggestions) from the file.
    pub fn save_from_ui(&self, incoming: Seed) -> Result<Seed> {
        let before = self.load(&incoming.id).map(|s| s.title).unwrap_or_default();
        let saved = self.save_fields(incoming)?;
        self.follow_rename(&saved.id, &before, &saved.title);
        // When you write teaches the Gardener your rhythm.
        if let Err(e) = lock(&self.index).record_writing(&saved.id) {
            eprintln!("bloom: couldn't note the time: {e}");
        }
        // People you mention join Farmers.
        if let Err(e) = self.learn_people(std::slice::from_ref(&saved)) {
            eprintln!("bloom: couldn't update farmers: {e}");
        }
        Ok(saved)
    }

    fn save_fields(&self, incoming: Seed) -> Result<Seed> {
        self.update(&incoming.id, |seed| {
            // A title you typed always wins. Otherwise the editor sends the first
            // line, which stands in only until the Gardener names the seed.
            let yours = incoming.title_from.as_deref() == Some(TITLE_YOURS) && !incoming.title.trim().is_empty();
            if yours {
                seed.title = incoming.title.trim().to_string();
                seed.title_from = Some(TITLE_YOURS.into());
            } else if seed.title_from.as_deref() != Some(TITLE_GARDENER) {
                seed.title = incoming.title.trim().to_string();
                // A template's name ("Decision · Dec 19") stands until the Gardener finds a better one.
                let named = incoming.title_from.as_deref() == Some(TITLE_GARDENER) && !seed.title.is_empty();
                seed.title_from = named.then(|| TITLE_GARDENER.to_string());
            }
            // Writing in a resting seed wakes it up.
            if seed.body != incoming.body {
                seed.mulched = false;
            }
            // Who it's with, when that isn't an @mention in the text (a prepared 1:1).
            let typed = text::people(&seed.body);
            let attached: Vec<_> = seed.soil.people.iter().filter(|p| !typed.iter().any(|t| t.name == p.name)).cloned().collect();
            seed.body = incoming.body.clone();
            seed.soil.event = incoming.soil.event.clone();
            seed.priority = incoming.priority.clone().filter(|p| p == "high" || p == "low");
            seed.remind = incoming.remind.clone().filter(|r| !r.is_empty());
            seed.remind_every = if seed.remind.is_some() { incoming.remind_every.clone().filter(|e| crate::reminders::valid_repeat(e)) } else { None };
            seed.practice = incoming.practice;
            seed.kept = incoming.kept;
            // Its tags would still say what it's about.
            if incoming.private && !seed.private {
                seed.markers.retain(|m| matches!(m.as_str(), "meeting" | "one-on-one" | "report"));
            }
            // A save can make a note private, never the reverse: an editor opened before
            // it was made private would undo that without anyone asking. See `set_private`.
            seed.private |= incoming.private;
            seed.color = incoming.color.clone().filter(|c| !c.is_empty());
            seed.pinned = incoming.pinned;
            seed.soil.jira = text::jira_keys(&seed.body);
            seed.soil.people = text::people(&seed.body);
            for p in attached {
                if !seed.soil.people.iter().any(|x| x.name == p.name) {
                    seed.soil.people.push(p);
                }
            }
            let mut pages = text::confluence_links(&seed.body);
            // Keep titles we already fetched for bare links.
            for p in pages.iter_mut() {
                if let Some(old) = seed.soil.confluence.iter().find(|o| o.url == p.url) {
                    if p.title == text::title_from_confluence_url(&p.url) {
                        p.title = old.title.clone();
                    }
                }
            }
            seed.soil.confluence = pages;
            seed.updated = now();
            Ok(())
        })
    }

    pub fn move_seed(&self, id: &str, plot: Option<String>, bed: Option<String>) -> Result<Seed> {
        let seed = self.update(id, |s| {
            s.plot = plot.clone().filter(|p| !p.is_empty());
            s.bed = bed.clone().filter(|b| !b.is_empty());
            if s.bed.is_none() {
                s.plot = None;
            }
            Ok(())
        })?;
        // A bed planted by hand from a #chip may not have a description yet.
        if let (Some(p), Some(b)) = (&seed.plot, &seed.bed) {
            let garden = lock(&self.garden);
            if garden.bed_meta(p, b).is_none() {
                garden.write_bed_meta(p, b, &BedMeta { title: text::titleize(b), kind: BedKind::Topic, description: None, person: None, recurring_id: None, ..Default::default() })?;
            }
        }
        Ok(seed)
    }

    /// Where a topic you make by hand can go, in the way you organize.
    pub fn topic_areas(&self) -> Vec<(String, String)> {
        self.almanac().strategy.guide().buckets.into_iter().filter(|b| !b.rests).map(|b| (b.slug.to_string(), b.title.to_string())).collect()
    }

    /// A topic you name, with this note in it. One that's there already is used.
    pub fn new_topic(&self, id: &str, title: &str, area: Option<String>) -> Result<Seed> {
        let title = title.trim();
        let bed = text::slugify(title);
        if bed.is_empty() {
            crate::bail!("Give the topic a name.");
        }
        let areas = self.topic_areas();
        let plot = area.filter(|a| areas.iter().any(|(s, _)| s == a)).or_else(|| areas.first().map(|(s, _)| s.clone())).unwrap_or_else(|| "topics".into());
        {
            let garden = lock(&self.garden);
            if garden.bed_meta(&plot, &bed).is_none() {
                garden.write_bed_meta(&plot, &bed, &BedMeta { title: title.to_string(), kind: BedKind::Topic, ..Default::default() })?;
            }
        }
        self.move_seed(id, Some(plot), Some(bed))
    }

    /// A seed nobody wrote in (no title, no words): gone, not composted.
    /// Returns whether it was discarded.
    pub fn discard_if_empty(&self, id: &str) -> Result<bool> {
        let Ok(s) = self.load(id) else { return Ok(false) };
        if !s.title.trim().is_empty() || !s.body.trim().is_empty() || s.kept || s.pinned || s.practice {
            return Ok(false);
        }
        crate::gardener::discard_empty(self, id);
        Ok(true)
    }

    /// Every seed left empty, e.g. when Bloom quit with a new one open.
    pub fn discard_all_empty(&self) -> Result<usize> {
        let ids: Vec<String> = lock(&self.index).seeds()?.into_iter().filter(|s| !s.composted && s.title.trim().is_empty() && s.body.trim().is_empty()).map(|s| s.id).collect();
        let mut n = 0;
        for id in ids {
            if self.discard_if_empty(&id)? {
                n += 1;
            }
        }
        Ok(n)
    }

    /// A draft is saved on disk but not finished: the Gardener leaves it
    /// alone (no tending, no sorting) until you save it.
    pub fn set_draft(&self, id: &str, draft: bool) -> Result<Seed> {
        self.update(id, |s| {
            s.markers.retain(|m| m != DRAFT);
            if draft {
                s.markers.push(DRAFT.into());
            }
            Ok(())
        })
    }

    pub fn set_composted(&self, id: &str, composted: bool) -> Result<()> {
        self.update(id, |s| {
            s.composted = composted;
            Ok(())
        })?;
        Ok(())
    }

    pub fn toggle_sprout(&self, id: &str, line: usize, done: bool) -> Result<()> {
        self.update(id, |s| {
            s.body = text::set_sprout(&s.body, line, done).ok_or_else(|| Error::msg("That to-do has moved. Open the note and try again."))?;
            s.updated = now();
            Ok(())
        })?;
        Ok(())
    }

    /// Says no to one of Tend Now's suggested to-dos.
    pub fn dismiss_suggested_sprout(&self, id: &str, index: usize) -> Result<Seed> {
        let mut no = None;
        let saved = self.update(id, |s| {
            if index < s.suggested_sprouts.len() {
                no = Some(s.suggested_sprouts.remove(index).text);
            }
            Ok(())
        })?;
        // Remembered, so tending the note again doesn't bring it back.
        if let Some(t) = no {
            lock(&self.index).dismiss(&format!("todo:{id}:{t}"))?;
        }
        Ok(saved)
    }

    /// The suggested to-dos worth showing: real, and not ones you said no to.
    pub fn good_todos(&self, seed: &Seed, all: &[crate::model::SuggestedSprout]) -> Result<Vec<crate::model::SuggestedSprout>> {
        let prefix = format!("todo:{}:", seed.id);
        let no: Vec<String> = lock(&self.index).dismissed()?.iter().filter_map(|k| k.strip_prefix(&prefix).map(str::to_string)).collect();
        Ok(all.iter().filter(|t| crate::quality::worthwhile_todo(&t.text, seed) && !no.iter().any(|n| crate::quality::same_todo(n, &t.text))).cloned().collect())
    }

    /// Once: clears suggested to-dos and duplicate tags that don't pass [`crate::quality`]. Only the
    /// Gardener's own field changes; each file is copied to a backup first.
    pub fn recheck_suggestions(&self) -> Result<usize> {
        const DONE: &str = "rechecked-suggestions";
        if lock(&self.index).prompt_day(DONE).is_some() {
            return Ok(0);
        }
        let root = lock(&self.garden).root.clone();
        let backup = crate::almanac::data_dir().join("backups").join(format!("before-recheck-{}", chrono::Local::now().format("%Y%m%d-%H%M%S")));
        let mut changed = 0;
        for s in self.live_seeds() {
            let good = self.good_todos(&s, &s.suggested_sprouts)?;
            // "Possible duplicate" goes too, unless the notes really match.
            let tagged = s.markers.iter().any(|m| m == health::DUPLICATE_MARKER);
            let dup = tagged && {
                let near = lock(&self.index).similar(&s.id, 5, 0.95)?;
                near.iter().any(|v| self.load(&v.id).is_ok_and(|o| crate::quality::is_duplicate(&s, &o)))
            };
            if good.len() == s.suggested_sprouts.len() && tagged == dup {
                continue;
            }
            let to = backup.join(&s.path);
            if let Some(dir) = to.parent() {
                std::fs::create_dir_all(dir)?;
            }
            std::fs::copy(root.join(&s.path), &to)?;
            self.update(&s.id, |x| { x.suggested_sprouts = good.clone();
                if !dup {
                    x.markers.retain(|m| m != health::DUPLICATE_MARKER);
                }
                Ok(()) })?;
            changed += 1;
        }
        lock(&self.index).set_prompt_day(DONE, &chrono::Local::now().format("%Y-%m-%d").to_string())?;
        Ok(changed)
    }

    pub fn accept_suggested_sprout(&self, id: &str, index: usize) -> Result<Seed> {
        self.update(id, |s| {
            if index >= s.suggested_sprouts.len() {
                crate::bail!("That suggestion is gone.");
            }
            let sp = s.suggested_sprouts.remove(index);
            let due = sp.due.as_deref().map(|d| format!(" [{}](date:{d})", date_label(d))).unwrap_or_default();
            let trimmed = s.body.trim_end().to_string();
            s.body = if trimmed.is_empty() { format!("- [ ] {}{due}\n", sp.text) } else { format!("{trimmed}\n\n- [ ] {}{due}\n", sp.text) };
            s.updated = now();
            Ok(())
        })
    }

    // ------------------------------------------------------------ views

    pub fn tree(&self) -> Result<GardenTree> {
        let seeds = lock(&self.index).seeds()?;
        let garden = lock(&self.garden);
        let mut tree = GardenTree { seedbed: vec![], plots: vec![], compost: vec![], harvests: vec![] };
        // Cuttings with no bed live in Cuttings, not in the Seedbed.
        let kept: std::collections::HashSet<String> = garden.all().0.into_iter().filter(|s| s.kept && s.bed.is_none()).map(|s| s.id).collect();
        for s in &seeds {
            let summary = summarize(s);
            if s.composted {
                tree.compost.push(summary);
            } else if s.plot.as_deref() == Some(HARVEST_PLOT) {
                tree.harvests.push(summary);
            } else if let (Some(plot), Some(bed)) = (&s.plot, &s.bed) {
                let pi = match tree.plots.iter().position(|p| &p.slug == plot) {
                    Some(i) => i,
                    None => {
                        tree.plots.push(Plot { slug: plot.clone(), title: plot_title(plot), beds: vec![] });
                        tree.plots.len() - 1
                    }
                };
                let beds = &mut tree.plots[pi].beds;
                let bi = match beds.iter().position(|b| &b.slug == bed) {
                    Some(i) => i,
                    None => {
                        let meta = garden.bed_meta(plot, bed);
                        beds.push(Bed {
                            slug: bed.clone(),
                            plot: plot.clone(),
                            title: meta.as_ref().map(|m| m.title.clone()).unwrap_or_else(|| text::titleize(bed)),
                            kind: meta.as_ref().map(|m| m.kind.clone()).unwrap_or(BedKind::Topic),
                            description: meta.as_ref().and_then(|m| m.description.clone()),
                            person: meta.and_then(|m| m.person),
                            seeds: vec![],
                        });
                        beds.len() - 1
                    }
                };
                beds[bi].seeds.push(summary);
            } else if !kept.contains(&s.id) {
                tree.seedbed.push(summary);
            }
        }
        // The strategy's fields in its order (Shipping before Next Up before
        // Parked), then fields of your own; in each, topics A to Z, so they
        // stay where you left them when notes move between them.
        let buckets = self.almanac().strategy.guide().buckets;
        tree.plots.sort_by_key(|p| (buckets.iter().position(|b| b.slug == p.slug).unwrap_or(usize::MAX), plot_order(&p.slug)));
        for p in &mut tree.plots {
            p.beds.sort_by_cached_key(|b| (b.title.to_lowercase(), b.slug.clone()));
        }
        Ok(tree)
    }

    /// Every bed: ones in use plus planted-but-empty ones that have a `_bed.md`.
    pub fn beds(&self) -> Result<Vec<BedRef>> {
        let in_use = lock(&self.index).beds_in_use()?;
        let garden = lock(&self.garden);
        let mut pairs: Vec<(String, String)> = in_use;
        if let Ok(plots) = std::fs::read_dir(garden.root.join("plots")) {
            for plot in plots.flatten().filter(|e| e.path().is_dir()) {
                if let Ok(beds) = std::fs::read_dir(plot.path()) {
                    for bed in beds.flatten().filter(|e| e.path().join("_bed.md").exists()) {
                        pairs.push((plot.file_name().to_string_lossy().into(), bed.file_name().to_string_lossy().into()));
                    }
                }
            }
        }
        pairs.sort();
        pairs.dedup();
        Ok(pairs
            .into_iter()
            .map(|(plot, slug)| {
                let title = garden.bed_meta(&plot, &slug).map(|m| m.title).unwrap_or_else(|| text::titleize(&slug));
                BedRef { slug, title, plot }
            })
            .collect())
    }

    /// Every active plant, its nudges, and the seeds resting under mulch.
    /// The farm: only the work. Projects, tasks and notes you marked
    /// important grow there; reports, meeting notes, 1:1s and daily notes
    /// don't (they're still in their beds, on Today and in search).
    pub fn farm(&self) -> Result<(Vec<Plant>, Vec<Nudge>, Vec<Plant>)> {
        let (plants, nudges, mulch) = self.plants()?;
        let garden = lock(&self.garden);
        let files: HashMap<String, Seed> = garden.all().0.into_iter().map(|s| (s.id.clone(), s)).collect();
        let keep = |p: &Plant| {
            files.get(&p.id).is_none_or(|s| {
                let kind = match (&s.plot, &s.bed) {
                    (Some(pl), Some(b)) => garden.bed_meta(pl, b).map(|m| m.kind),
                    _ => None,
                };
                on_farm(s, kind.as_ref())
            })
        };
        let plants: Vec<Plant> = plants.into_iter().filter(|p| keep(p)).collect();
        let mulch: Vec<Plant> = mulch.into_iter().filter(|p| keep(p)).collect();
        let nudges = nudges.into_iter().filter(|n| plants.iter().any(|p| p.id == n.seed_id)).collect();
        Ok((plants, nudges, mulch))
    }

    pub fn plants(&self) -> Result<(Vec<Plant>, Vec<Nudge>, Vec<Plant>)> {
        let seeds = lock(&self.index).seeds()?;
        let (visits, snoozed, related, usage, labels) = {
            let ix = lock(&self.index);
            (ix.visits()?, ix.snoozed()?, ix.related(health::RELATED_SCORE)?, ix.usage()?, ix.labels()?)
        };
        let now = Utc::now();
        let titles: HashMap<&str, &str> = seeds.iter().map(|s| (s.id.as_str(), s.title.as_str())).collect();
        let mut plants = vec![];
        let mut nudges = vec![];
        let mut mulch = vec![];
        let garden = lock(&self.garden);
        // The index leaves out soil and vines; the files have them.
        let files: HashMap<String, Seed> = garden.all().0.into_iter().map(|s| (s.id.clone(), s)).collect();
        let said = crate::connections::Connections::load(&garden.root);
        let mut beds_aside = HashMap::new();
        let aside: HashSet<String> = files.values().filter(|s| s.mulched || self.set_aside(&garden, s, &mut beds_aside)).map(|s| s.id.clone()).collect();
        let related = health::mutual(related, |id| files.get(id).is_some_and(|o| !aside.contains(&o.id) && !o.composted && !(o.kept && o.bed.is_none())));
        // 1:1s are conversations: they stay off the farm.
        for s in seeds.iter().filter(|s| !s.composted && s.plot.as_deref() != Some(HARVEST_PLOT) && s.plot.as_deref() != Some(crate::garden::ONE_ON_ONE_PLOT) && !s.body.trim().is_empty()) {
            let full = files.get(&s.id).unwrap_or(s);
            // Cuttings with no bed live on their own board, not on the farm.
            if full.kept && full.bed.is_none() {
                continue;
            }
            let alive = |id: &str| files.get(id).is_some_and(|o| !aside.contains(&o.id) && !o.composted);
            // A 1:1 or meeting touches many projects; only vines you made connect it.
            let conversation = |x: &Seed| crate::prep::looks_like_one_on_one(x) || x.soil.event.is_some() || x.markers.iter().any(|m| m == "meeting" || m == "one-on-one");
            let talk = conversation(full);
            let mut links: Vec<health::Link> = related
                .get(&s.id)
                .map(|r| {
                    r.iter()
                        .filter(|(id, _)| alive(id))
                        .filter(|(id, _)| !talk && !files.get(id.as_str()).is_some_and(conversation))
                        .filter(|(id, _)| !said.get(&s.id, id).is_some_and(|c| c.hidden))
                        .filter_map(|(id, score)| titles.get(id.as_str()).map(|t| health::Link { id: id.clone(), title: t.to_string(), score: *score, kind: None, why: None, manual: false, because: None }))
                        .collect()
                })
                .unwrap_or_default();
            // Connections you made yourself, and what you said about any of them.
            for c in said.connection.iter().filter(|c| !c.hidden && (c.a == s.id || c.b == s.id)) {
                let other = if c.a == s.id { &c.b } else { &c.a };
                if let Some(l) = links.iter_mut().find(|l| &l.id == other) {
                    l.kind = Some(c.kind.clone()).filter(|k| !k.is_empty());
                    l.why = Some(c.why.clone()).filter(|w| !w.is_empty());
                    l.manual = c.manual;
                } else if c.manual && alive(other) {
                    if let Some(t) = titles.get(other.as_str()) {
                        links.push(health::Link { id: other.clone(), title: t.to_string(), score: 1.0, kind: Some(c.kind.clone()).filter(|k| !k.is_empty()), why: Some(c.why.clone()).filter(|w| !w.is_empty()), manual: true, because: None });
                    }
                }
            }
            // [[Links]] you wrote are roots too.
            for t in crate::links::wikilinks(&s.body) {
                if let Some(o) = seeds.iter().find(|o| o.id != s.id && crate::links::same(&o.title, &t)) {
                    if let Some(l) = links.iter_mut().find(|l| l.id == o.id) {
                        l.manual = true;
                        l.kind.get_or_insert_with(|| "links to".into());
                    } else if alive(&o.id) && !said.get(&s.id, &o.id).is_some_and(|c| c.hidden) {
                        links.push(health::Link { id: o.id.clone(), title: o.title.clone(), score: 1.0, kind: Some("links to".into()), why: None, manual: true, because: None });
                    }
                }
            }
            // Say what a tie the Gardener found is about.
            for l in links.iter_mut().filter(|l| !l.manual) {
                if let Some(o) = files.get(&l.id) {
                    l.because = Some(in_common(full, o));
                }
            }
            let mut plant = health::assess(s, visits.get(&s.id).map(String::as_str), now)
                .connect(links, full)
                .with_usage(usage.get(&s.id).cloned().unwrap_or_default());
            plant.label = labels.get(&s.id).cloned().unwrap_or_else(|| text::short_label(&s.title, &s.body));
            // Practice notes are evergreen: coming back to them is the point, so they don't wilt.
            if (full.practice || full.kept) && !matches!(plant.condition, health::Condition::Thriving | health::Condition::Overgrown) {
                plant.condition = health::Condition::Dormant;
                plant.reasons = vec![if full.practice { "A practice note: its points come back on Today." } else { "A kept note: it's there when you need it." }.into()];
            }
            if aside.contains(&full.id) {
                mulch.push(plant);
                continue;
            }
            if !snoozed.contains(&s.id) && !matches!(plant.condition, health::Condition::Thriving | health::Condition::Dormant) {
                let other = if s.markers.iter().any(|m| m == health::DUPLICATE_MARKER) {
                    lock(&self.index).similar(&s.id, 1, 0.0).ok().and_then(|v| v.into_iter().next()).map(|v| v.id)
                } else {
                    None
                };
                let other_ref = other.as_deref().and_then(|oid| titles.get(oid).map(|t| (oid, *t)));
                if let Some(n) = health::nudge(&plant, s, other_ref) {
                    nudges.push(n);
                }
            }
            plants.push(plant);
        }
        // Worst first.
        let rank = |c: &health::Condition| match c {
            health::Condition::Rotting => 0,
            health::Condition::Wilting => 1,
            health::Condition::Overgrown => 2,
            health::Condition::Thirsty => 3,
            health::Condition::GoneToSeed => 4,
            _ => 5,
        };
        nudges.sort_by_key(|n| rank(&n.condition));
        Ok((plants, nudges, mulch))
    }

    /// A reminder dealt with: a repeating one moves to its next time, any other is cleared.
    pub fn reminder_done(&self, id: &str) -> Result<Seed> {
        self.update(id, |s| {
            let now = crate::reminders::now_key();
            s.remind = match (&s.remind, s.remind_every.as_deref()) {
                (Some(r), Some(every)) => crate::reminders::next(r, every, &now),
                _ => None,
            };
            if s.remind.is_none() {
                s.remind_every = None;
            }
            Ok(())
        })
    }

    /// Bring a reminder back in `minutes` (keeps its repeat for after).
    pub fn reminder_later(&self, id: &str, minutes: i64) -> Result<Seed> {
        self.update(id, |s| {
            s.remind = Some(crate::reminders::later(minutes));
            Ok(())
        })
    }

    /// Reminders that are due now and haven't been dealt with.
    pub fn due_reminders(&self) -> Vec<Seed> {
        let now = crate::reminders::now_key();
        self.live_seeds().into_iter().filter(|s| s.remind.as_ref().is_some_and(|r| crate::reminders::is_due(r, &now))).collect()
    }

    pub fn snooze(&self, id: &str, days: i64) -> Result<()> {
        lock(&self.index).snooze(id, days)
    }

    /// Search, with filters mixed into the words: `@sam` (mentions a person),
    /// `#hiring` (a theme), `in:migration` (a bed), `is:open` (has open to-dos),
    /// `is:high` (high priority), `is:thorn` (has friction).
    pub fn search(&self, q: &str) -> Result<Vec<SearchHit>> {
        let mut words = vec![];
        let mut filters: Vec<String> = vec![];
        for tok in q.split_whitespace() {
            let lower = tok.to_lowercase();
            if (lower.starts_with('@') || lower.starts_with('#')) && lower.len() > 1 || lower.starts_with("in:") || lower.starts_with("is:") {
                filters.push(lower);
            } else {
                words.push(tok);
            }
        }
        if filters.is_empty() {
            return self.text_search(q);
        }
        let seeds = self.live_seeds();
        let roster = self.roster();
        let who = crate::farmers::who_is_where(&roster, &seeds);
        let keep = |s: &Seed| {
            filters.iter().all(|f| {
                if let Some(name) = f.strip_prefix('@') {
                    let n = crate::farmers::norm(name);
                    who.get(&s.id).is_some_and(|ids| {
                        ids.iter().any(|(id, _)| {
                            roster.farmers.iter().find(|x| x.id == *id).is_some_and(|x| {
                                std::iter::once(&x.name).chain(&x.aliases).chain(x.handles.values()).any(|a| crate::farmers::norm(a).split(' ').any(|w| w.starts_with(&n)) || crate::farmers::norm(a).starts_with(&n))
                            })
                        })
                    })
                } else if let Some(t) = f.strip_prefix('#') {
                    let t = text::slugify(t);
                    s.markers.iter().any(|m| text::slugify(m) == t) || text::themes(&s.body).contains(&t)
                } else if let Some(b) = f.strip_prefix("in:") {
                    s.bed.as_deref().is_some_and(|x| x.contains(b)) || s.plot.as_deref().is_some_and(|x| x.contains(b)) || (b == "seedbed" && s.bed.is_none())
                } else {
                    match f.as_str() {
                        "is:open" => text::sprouts(&s.id, &s.title, None, &s.body).iter().any(|p| !p.done),
                        "is:high" => s.priority.as_deref() == Some("high"),
                        "is:thorn" => !crate::threads::thorns_in(s).is_empty(),
                        "is:mulched" => s.mulched,
                        _ => true,
                    }
                }
            })
        };
        let allowed: HashMap<String, &Seed> = seeds.iter().filter(|s| keep(s)).map(|s| (s.id.clone(), s)).collect();
        let text = words.join(" ");
        if text.trim().is_empty() {
            let mut out: Vec<&Seed> = allowed.values().copied().collect();
            out.sort_by(|a, b| b.updated.cmp(&a.updated));
            return Ok(out.into_iter().take(50).map(|s| SearchHit { id: s.id.clone(), title: s.title.clone(), bed: s.bed.clone(), snippet: text::snippet(&s.body, 140), updated: s.updated.clone() }).collect());
        }
        Ok(lock(&self.index).search(&text, 200)?.into_iter().filter(|h| allowed.contains_key(&h.id)).take(30).collect())
    }

    /// Notes with the words you typed, the likeliest first: most of the words,
    /// then those in the title, then what you've been using. Leaves off words
    /// like "what" and "the", and doesn't need every one to match.
    fn text_search(&self, q: &str) -> Result<Vec<SearchHit>> {
        let words = crate::convo::key_words(q);
        let words: Vec<String> = if words.is_empty() { q.split_whitespace().map(str::to_string).collect() } else { words };
        let found = lock(&self.index).search_any(&words, 200)?;
        let heat = lock(&self.index).heat()?;
        let reports: HashSet<String> = lock(&self.index).seeds()?.into_iter().filter(|s| s.plot.as_deref() == Some(HARVEST_PLOT)).map(|s| s.id).collect();
        let n = words.len().max(1) as f32;
        let phrase = q.trim().to_lowercase();
        let mut scored: Vec<(f32, SearchHit)> = found
            .into_iter()
            .enumerate()
            .map(|(i, (h, has, titled))| {
                let warm = heat.get(&h.id).copied().unwrap_or(0.0);
                let score = has as f32 / n * 4.0 + titled as f32 / n * 1.5 + if words.len() > 1 && h.title.to_lowercase().contains(&phrase) { 2.0 } else { 0.0 } + if h.title.to_lowercase() == phrase { 4.0 } else { 0.0 }
                    + (warm / 6.0).min(1.0) * 1.2
                    - i as f32 * 0.01
                    - if reports.contains(&h.id) { 1.0 } else { 0.0 };
                (score, h)
            })
            .collect();
        scored.sort_by(|a, b| b.0.total_cmp(&a.0));
        // With a good match at the top, ones sharing a single word are noise.
        let best = scored.first().map_or(0.0, |s| s.0);
        let hits: Vec<SearchHit> = scored.into_iter().filter(|(s, _)| *s >= best * 0.4).take(30).map(|(_, h)| h).collect();
        if q.trim().chars().count() >= 3 {
            let mut seen = lock(&self.search_seen);
            let ix = lock(&self.index);
            for h in &hits {
                let fresh = seen.get(&h.id).map_or(true, |t| t.elapsed() > std::time::Duration::from_secs(300));
                if fresh {
                    seen.insert(h.id.clone(), std::time::Instant::now());
                    ix.record_activity(&h.id, crate::index::SEARCH, 1.0)?;
                }
            }
        }
        Ok(hits)
    }

    /// Notes about the same thing in other words ("cost" finds "41,000 for two
    /// contractors"). Empty when the Gardener is offline.
    pub async fn search_meaning(&self, q: &str) -> Result<Vec<SearchHit>> {
        let a = self.almanac();
        let ask = crate::ollama::Ollama::new(self.http.clone(), &a.ollama_url);
        let Ok(Ok(v)) = tokio::time::timeout(std::time::Duration::from_secs(4), ask.embed(&a.embed_model, q)).await else { return Ok(vec![]) };
        let near = lock(&self.index).nearest(&v, 6, 0.5)?;
        Ok(near.into_iter().filter_map(|n| self.load(&n.id).ok()).filter(|s| !s.composted).map(|s| SearchHit { snippet: summarize(&s).snippet, id: s.id, title: s.title, bed: s.bed, updated: s.updated }).collect())
    }

    /// Time you spent actively in a seed (the editor reports it in small slices).
    pub fn record_active(&self, id: &str, secs: f32) -> Result<()> {
        lock(&self.index).record_activity(id, crate::index::ACTIVE_SECS, secs.clamp(0.0, 120.0))
    }

    pub fn sprouts(&self, include_done: bool, done_since: Option<&str>) -> Result<Vec<Sprout>> {
        lock(&self.index).sprouts(include_done, done_since)
    }

    // ------------------------------------------------------------ insights

    /// Seeds in a bed ("plot/bed"), or unsorted ("seedbed"): live ones only.
    pub fn seeds_in(&self, key: &str) -> Result<Vec<Seed>> {
        let seeds = lock(&self.index).seeds()?;
        Ok(seeds
            .into_iter()
            .filter(|s| !s.composted && s.plot.as_deref() != Some(HARVEST_PLOT) && !s.body.trim().is_empty())
            .filter(|s| match key.split_once('/') {
                Some((p, b)) => s.plot.as_deref() == Some(p) && s.bed.as_deref() == Some(b),
                // A whole field (plot) by its slug.
                None if key == "seedbed" => s.bed.is_none(),
                None => s.plot.as_deref() == Some(key),
            })
            .collect())
    }

    /// A summary's identity: changes whenever a seed in it is added, removed or edited.
    pub fn summary_hash(seeds: &[Seed]) -> String {
        let mut parts: Vec<String> = seeds.iter().map(|s| format!("{}@{}", s.id, s.updated)).collect();
        // What a summary says changed (value and people, not a list of notes).
        parts.push("v2".into());
        parts.sort();
        text::content_hash(&parts.join(","))
    }

    pub fn bed_title(&self, key: &str) -> String {
        match key.split_once('/') {
            Some((p, b)) => lock(&self.garden).bed_meta(p, b).map(|m| m.title).unwrap_or_else(|| text::titleize(b)),
            None if key == "seedbed" => "Unsorted".into(),
            None => self.almanac().strategy.guide().buckets.iter().find(|b| b.slug == key).map(|b| b.title.to_string()).unwrap_or_else(|| plot_title(key)),
        }
    }

    /// The seeds a bed's summary is written from. People see a bed's summary
    /// over your shoulder, so private notes stay out, except in the 1:1s bed.
    pub fn summed_up(&self, key: &str) -> Result<Vec<Seed>> {
        let yours = key.split('/').next() == Some(crate::garden::ONE_ON_ONE_PLOT);
        Ok(self.seeds_in(key)?.into_iter().filter(|s| self.may_read(s) && (yours || !s.private)).collect())
    }

    /// The saved summary of a bed, with its counts and attention, without writing a new one.
    pub fn bed_summary(&self, key: &str, plants: &[Plant]) -> Result<BedSummary> {
        let seeds = self.seeds_in(key)?;
        let hash = Self::summary_hash(&self.summed_up(key)?);
        let saved = lock(&self.index).summary(key)?;
        let mine: Vec<&Plant> = plants.iter().filter(|p| seeds.iter().any(|s| s.id == p.id)).collect();
        let mut usage = Usage::default();
        for p in &mine {
            usage.add(&p.usage);
        }
        Ok(BedSummary {
            key: key.to_string(),
            title: self.bed_title(key),
            stale: saved.as_ref().map_or(true, |(_, _, h)| *h != hash),
            views: lock(&self.index).views(key)?.and_then(|v| serde_json::from_str(&v).ok()).unwrap_or_default(),
            text: saved.as_ref().map(|(t, _, _)| t.clone()).unwrap_or_default(),
            generated: saved.map(|(_, g, _)| g),
            seeds: seeds.len(),
            open_sprouts: mine.iter().map(|p| p.open_sprouts).sum(),
            overdue_sprouts: mine.iter().map(|p| p.overdue_sprouts).sum(),
            usage,
        })
    }

    /// Everything the Insights page shows: attention over time, every bed and
    /// seed weighed against the attention it gets, and ways to reorganize.
    pub fn insights(&self) -> Result<Insights> {
        let (plants, _, mulch) = self.plants()?;
        let all: Vec<Plant> = plants.iter().chain(mulch.iter()).cloned().collect();
        let mut totals = Usage::default();
        for p in &all {
            totals.add(&p.usage);
        }
        let days = lock(&self.index).activity_by_day(14)?;

        let mut keys: Vec<String> = all.iter().filter_map(|p| Some(format!("{}/{}", p.plot.as_ref()?, p.bed.as_ref()?))).collect();
        keys.sort();
        keys.dedup();
        if all.iter().any(|p| p.bed.is_none()) {
            keys.insert(0, "seedbed".into());
        }
        let mut beds = keys.iter().map(|k| self.bed_summary(k, &all)).collect::<Result<Vec<_>>>()?;
        beds.sort_by(|a, b| b.usage.attention().total_cmp(&a.usage.attention()));

        let mut seeds: Vec<SeedInsight> = all
            .iter()
            .map(|p| SeedInsight {
                id: p.id.clone(),
                title: p.title.clone(),
                plot: p.plot.clone(),
                bed: p.bed.clone(),
                usage: p.usage.clone(),
                open_sprouts: p.open_sprouts,
                overdue_sprouts: p.overdue_sprouts,
                connections: p.connections,
                days_since_edit: p.days_since_edit,
                weight: p.connections as f32 + p.open_sprouts as f32 * 0.5 + p.overdue_sprouts as f32 * 3.0,
                attention: p.usage.attention(),
            })
            .collect();
        seeds.sort_by(|a, b| b.weight.total_cmp(&a.weight));

        Ok(Insights { totals, days, suggestions: self.suggestions(&all)?, beds, seeds })
    }

    /// Ways to reshape the garden: unsorted seeds, beds grown too big, and
    /// lone seeds that belong with another bed.
    fn suggestions(&self, plants: &[Plant]) -> Result<Vec<GardenSuggestion>> {
        let mut out = vec![];
        let unsorted = plants.iter().filter(|p| p.bed.is_none()).count();
        // With no beds yet there's nothing to sort into: that takes organizing (below).
        if unsorted > 0 && plants.iter().any(|p| p.bed.is_some()) {
            out.push(GardenSuggestion {
                kind: "tend".into(),
                message: format!("{} in Unsorted. The Gardener can sort {} into topics now.", if unsorted == 1 { "1 note is still".to_string() } else { format!("{unsorted} notes are still") }, if unsorted == 1 { "it" } else { "them" }),
                plot: None, bed: None, into_plot: None, into_bed: None,
            });
        }
        let mut by_bed: HashMap<(String, String), Vec<&Plant>> = HashMap::new();
        for p in plants {
            if let (Some(pl), Some(b)) = (&p.plot, &p.bed) {
                by_bed.entry((pl.clone(), b.clone())).or_default().push(p);
            }
        }
        // Too many beds, or many holding a single seed: regroup the lot.
        let singles = by_bed.values().filter(|m| m.len() == 1).count();
        let strategy = self.almanac().strategy.guide();
        let off_plan = by_bed.keys().filter(|(pl, _)| !strategy.buckets.iter().any(|b| b.slug == pl)).count();
        if by_bed.len() > 9 || singles >= 3 || off_plan > 0 || unsorted >= 5 {
            let why = if off_plan > 0 {
                format!("{off_plan} topics aren't laid out for {} yet", strategy.name)
            } else if singles >= 3 {
                format!("{singles} of your {} topics hold a single note", by_bed.len())
            } else if unsorted >= 5 {
                format!("{unsorted} notes have no topic")
            } else {
                format!("{} topics is a lot to keep track of", by_bed.len())
            };
            out.insert(0, GardenSuggestion {
                kind: "organize".into(),
                message: format!("{why}. Let the Gardener regroup everything into a few {} beds?", strategy.name),
                plot: None, bed: None, into_plot: None, into_bed: None,
            });
        }
        let mut by_bed: HashMap<(String, String), Vec<&Plant>> = HashMap::new();
        for p in plants {
            if let (Some(pl), Some(b)) = (&p.plot, &p.bed) {
                by_bed.entry((pl.clone(), b.clone())).or_default().push(p);
            }
        }
        let bed_of: HashMap<&str, (String, String)> = plants.iter().filter_map(|p| Some((p.id.as_str(), (p.plot.clone()?, p.bed.clone()?)))).collect();
        let mut keys: Vec<_> = by_bed.keys().cloned().collect();
        keys.sort();
        for (pl, b) in keys {
            let members = &by_bed[&(pl.clone(), b.clone())];
            let title = self.bed_title(&format!("{pl}/{b}"));
            if members.len() > 8 {
                out.push(GardenSuggestion {
                    kind: "split-bed".into(),
                    message: format!("“{title}” holds {} notes. It's probably more than one subject: split it into new topics?", members.len()),
                    plot: Some(pl.clone()), bed: Some(b.clone()), into_plot: None, into_bed: None,
                });
            }
            if members.len() == 1 {
                // A lone seed whose strongest ties are all in one other bed.
                let mut votes: HashMap<(String, String), usize> = HashMap::new();
                for l in &members[0].links {
                    if let Some(home) = bed_of.get(l.id.as_str()) {
                        if *home != (pl.clone(), b.clone()) {
                            *votes.entry(home.clone()).or_default() += 1;
                        }
                    }
                }
                if let Some(((ipl, ib), n)) = votes.into_iter().max_by_key(|(_, n)| *n) {
                    if n >= 2 {
                        out.push(GardenSuggestion {
                            kind: "merge-bed".into(),
                            message: format!("“{title}” has just one note, and it's closely tied to “{}”. Move it there?", self.bed_title(&format!("{ipl}/{ib}"))),
                            plot: Some(pl.clone()), bed: Some(b.clone()), into_plot: Some(ipl), into_bed: Some(ib),
                        });
                    }
                }
            }
        }
        Ok(out)
    }

    // ------------------------------------------------------------ farmers (people)

    pub fn roster(&self) -> crate::farmers::Roster {
        crate::farmers::Roster::load(&lock(&self.garden).root)
    }

    pub(crate) fn save_roster(&self, r: &crate::farmers::Roster) -> Result<()> {
        r.save(&lock(&self.garden).root)
    }

    /// Adds anyone these seeds mention who isn't in Farmers yet.
    pub fn learn_people(&self, seeds: &[Seed]) -> Result<usize> {
        let mut r = self.roster();
        // A name you're halfway through typing ("@kar") isn't anyone yet: plain
        // @mentions wait until the note has been left alone for a minute.
        let settled = |s: &Seed| chrono::DateTime::parse_from_rfc3339(&s.updated).map_or(true, |t| (Utc::now() - t.with_timezone(&Utc)).num_seconds() > 60);
        let found: Vec<_> = seeds
            .iter()
            .filter(|s| !s.composted)
            .flat_map(|s| {
                let chips: HashSet<String> = text::people(&s.body).into_iter().map(|p| p.name).collect();
                let settled = settled(s);
                crate::farmers::mentions(s).into_iter().filter(move |m| settled || m.from_meeting || chips.contains(&m.name))
            })
            .collect();
        let added = r.learn(&found);
        if added > 0 {
            self.save_roster(&r)?;
        }
        Ok(added)
    }

    /// When a note is renamed, `[[links]]` to its old title follow it.
    pub fn follow_rename(&self, id: &str, old: &str, new: &str) {
        if old.trim().is_empty() || crate::links::same(old, new) {
            return;
        }
        for s in self.live_seeds().into_iter().filter(|s| s.id != id) {
            if crate::links::rename(&s.body, old, new).is_some() {
                let r = self.update(&s.id, |o| {
                    if let Some(b) = crate::links::rename(&o.body, old, new) {
                        o.body = b;
                    }
                    Ok(())
                });
                if let Err(e) = r {
                    eprintln!("bloom: couldn't update links in {}: {e}", s.id);
                }
            }
        }
    }

    pub fn backlinks(&self, id: &str) -> Result<crate::links::Backlinks> {
        let seed = self.load(id)?;
        Ok(crate::links::backlinks(&seed, &self.live_seeds()))
    }

    /// Turns `from`'s plain mention of `to` into a `[[link]]`.
    pub fn link_mention(&self, from: &str, to: &str) -> Result<Seed> {
        let title = self.load(to)?.title;
        self.update(from, |s| {
            s.body = crate::links::link_mention(&s.body, &title).ok_or_else(|| Error::msg("That mention is already a link."))?;
            s.updated = now();
            Ok(())
        })
    }

    /// Opens the note with this exact title, or plants it (for clicking a
    /// `[[link]]` to a note that doesn't exist yet).
    pub async fn open_titled(&self, title: &str, body: Option<String>) -> Result<Seed> {
        let title = title.trim();
        if let Some(s) = self.live_seeds().into_iter().find(|s| crate::links::same(&s.title, title)) {
            return Ok(s);
        }
        let seed = self.create(false, None, None).await?;
        self.update(&seed.id, |s| {
            s.title = title.to_string();
            s.title_from = Some(TITLE_YOURS.into());
            if let Some(b) = &body {
                s.body = b.clone();
            }
            Ok(())
        })
    }

    /// Today's daily note, planted the first time you ask for it.
    pub async fn daily_note(&self) -> Result<Seed> {
        let title = chrono::Local::now().format("%Y-%m-%d").to_string();
        let pretty = chrono::Local::now().format("%A, %B %-d").to_string();
        self.open_titled(&title, Some(format!("**{pretty}**\n\n## Notes\n- \n\n## To-dos\n- [ ] \n"))).await
    }

    /// Gives the Gardener's notes that share a title something to tell them
    /// apart ("Q1 Priorities · Sarah 1:1"). Titles you typed are left alone.
    pub fn untangle_titles(&self) -> usize {
        let mut seeds = self.live_seeds();
        let mut fixed = 0;
        for i in 0..seeds.len() {
            let s = seeds[i].clone();
            if s.title_from.as_deref() == Some(TITLE_YOURS) || !seeds.iter().any(|o| o.id != s.id && crate::links::same(&o.title, &s.title)) {
                continue;
            }
            // The oldest keeps the plain title.
            if !seeds.iter().any(|o| o.id != s.id && crate::links::same(&o.title, &s.title) && o.created < s.created) {
                continue;
            }
            let t = crate::links::unique_title(&s.title, &s, &seeds);
            if self.update(&s.id, |o| { o.title = t.clone(); Ok(()) }).is_ok() {
                seeds[i].title = t;
                fixed += 1;
            }
        }
        fixed
    }

    /// The tags used most across notes, so new ones match them.
    pub fn common_tags(&self, most: usize) -> Vec<String> {
        let mut n: HashMap<String, usize> = HashMap::new();
        for m in self.live_seeds().into_iter().flat_map(|s| s.markers) {
            *n.entry(m).or_default() += 1;
        }
        let mut v: Vec<(String, usize)> = n.into_iter().filter(|(m, c)| *c >= 2 && m != health::DUPLICATE_MARKER && m != "draft" && !m.starts_with("wrap-up")).collect();
        v.sort_by(|a, b| b.1.cmp(&a.1).then(a.0.cmp(&b.0)));
        v.into_iter().take(most).map(|(m, _)| m).collect()
    }

    /// Whether the Gardener may read a note: when it would be sent off this
    /// Mac, only one that [may go out](Self::may_go_out).
    pub fn may_read(&self, seed: &Seed) -> bool {
        let a = self.almanac();
        !a.online() || Self::may_go_out(seed, a.online_one_on_ones)
    }

    /// The live seeds the Gardener may read.
    pub fn readable_seeds(&self) -> Vec<Seed> {
        let a = self.almanac();
        let online = a.online();
        self.live_seeds().into_iter().filter(|s| !online || Self::may_go_out(s, a.online_one_on_ones)).collect()
    }

    /// Whether a note may be read by an AI that isn't on this Mac (an online
    /// one, or an assistant connected to Bloom): never a private note or one
    /// that plainly holds a password, someone's pay and the like, and a 1:1
    /// only when you allowed it.
    pub fn may_go_out(seed: &Seed, one_on_ones: bool) -> bool {
        !seed.private && (one_on_ones || !(Self::is_one_on_one(seed) || seed.plot.as_deref() == Some(crate::garden::ONE_ON_ONE_PLOT))) && crate::sensitive::signs(seed).is_empty()
    }

    /// The notes showing a picture.
    pub fn notes_showing(&self, rel: &str) -> Vec<Seed> {
        self.live_seeds().into_iter().filter(|s| crate::images::pictures_in(&s.body).iter().any(|p| p == rel)).collect()
    }

    /// A picture's words changed: the notes showing it are found by them now.
    pub fn reindex_showing(&self, rel: &str) -> Result<()> {
        let showing = self.notes_showing(rel);
        let mut ix = lock(&self.index);
        for s in &showing {
            ix.upsert(s)?;
        }
        Ok(())
    }

    pub fn live_seeds(&self) -> Vec<Seed> {
        lock(&self.garden).all().0.into_iter().filter(|s| !s.composted && s.plot.as_deref() != Some(HARVEST_PLOT)).collect()
    }

    fn farmer_summaries(&self, r: &crate::farmers::Roster, seeds: &[Seed]) -> Vec<FarmerSummary> {
        let where_ = crate::farmers::who_is_where(r, seeds);
        let by_id: HashMap<&str, &Seed> = seeds.iter().map(|s| (s.id.as_str(), s)).collect();
        r.farmers
            .iter()
            .map(|f| {
                let mut notes = 0;
                let mut meetings = 0;
                let mut last: Option<String> = None;
                let mut todos = 0;
                for (sid, who) in &where_ {
                    if let Some((_, meeting_only)) = who.iter().find(|(id, _)| *id == f.id) {
                        notes += 1;
                        if *meeting_only || by_id[sid.as_str()].soil.event.is_some() {
                            meetings += 1;
                        }
                        let s = by_id[sid.as_str()];
                        if last.as_ref().is_none_or(|l| s.updated > *l) {
                            last = Some(s.updated.clone());
                        }
                        todos += self.todos_for(r, s, &f.id).len();
                    }
                }
                FarmerSummary { farmer: f.clone(), notes, meetings, open_todos: todos, last_seen: last }
            })
            .collect()
    }

    /// Open to-dos in a seed that mention a farmer.
    fn todos_for(&self, r: &crate::farmers::Roster, s: &Seed, farmer: &str) -> Vec<Sprout> {
        let lines: Vec<&str> = s.body.lines().collect();
        text::sprouts(&s.id, &s.title, s.bed.as_deref(), &s.body)
            .into_iter()
            .filter(|sp| !sp.done)
            .filter(|sp| {
                let line = Seed { body: lines.get(sp.line).copied().unwrap_or("").to_string(), ..Default::default() };
                crate::farmers::refs(r, &line).iter().any(|m| r.resolve(&m.name, m.email.as_deref()).is_some_and(|i| r.farmers[i].id == farmer))
            })
            .collect()
    }

    pub fn farmers(&self) -> Result<Farmers> {
        let seeds = self.live_seeds();
        self.learn_people(&seeds)?;
        let r = self.roster();
        let mut people = self.farmer_summaries(&r, &seeds);
        people.sort_by(|a, b| b.notes.cmp(&a.notes).then(a.farmer.name.cmp(&b.farmer.name)));
        let merges = r.duplicates().into_iter().map(|(from, into, reason)| MergeSuggestion { from, into, reason }).collect();
        Ok(Farmers { people, merges })
    }

    pub fn farmer(&self, id: &str) -> Result<FarmerPage> {
        let seeds = self.live_seeds();
        let r = self.roster();
        let summary = self.farmer_summaries(&r, &seeds).into_iter().find(|f| f.farmer.id == id).ok_or_else(|| Error::msg("That person isn't in your garden any more."))?;
        let where_ = crate::farmers::who_is_where(&r, &seeds);
        let mut theirs: Vec<&Seed> = seeds.iter().filter(|s| where_.get(&s.id).is_some_and(|w| w.iter().any(|(f, _)| f == id))).collect();
        theirs.sort_by(|a, b| b.updated.cmp(&a.updated));
        let mut themes: HashMap<String, usize> = HashMap::new();
        for s in &theirs {
            for t in s.markers.iter().cloned().chain(text::themes(&s.body)) {
                *themes.entry(t).or_default() += 1;
            }
        }
        let mut themes: Vec<(String, usize)> = themes.into_iter().collect();
        themes.sort_by(|a, b| b.1.cmp(&a.1).then(a.0.cmp(&b.0)));
        themes.truncate(8);
        let todos = theirs.iter().flat_map(|s| self.todos_for(&r, s, id)).collect();
        let manager = summary.farmer.manager.as_deref().and_then(|m| r.resolve(m, None)).map(|i| (r.farmers[i].id.clone(), r.farmers[i].name.clone())).filter(|(i, _)| i != id);
        let reports = r.farmers.iter().filter(|f| f.id != id && f.manager.as_deref().and_then(|m| r.resolve(m, None)).is_some_and(|i| r.farmers[i].id == id)).map(|f| (f.id.clone(), f.name.clone())).collect();
        Ok(FarmerPage { summary, seeds: theirs.into_iter().map(summarize).collect(), todos, themes, manager, reports })
    }

    pub fn save_farmer(&self, f: crate::farmers::Farmer) -> Result<()> {
        let mut r = self.roster();
        let mut f = f;
        f.name = f.name.trim().to_string();
        if f.name.is_empty() {
            crate::bail!("A person needs a name.");
        }
        f.aliases.retain(|a| !a.trim().is_empty());
        f.handles.retain(|_, h| !h.trim().is_empty());
        match r.farmers.iter_mut().find(|x| x.id == f.id) {
            Some(x) => *x = f,
            None => {
                f.id = text::slugify(&f.name);
                f.pinned = true;
                r.farmers.push(f);
            }
        }
        self.save_roster(&r)
    }

    pub fn merge_farmers(&self, from: &str, into: &str) -> Result<()> {
        let mut r = self.roster();
        r.merge(from, into)?;
        self.save_roster(&r)
    }

    pub fn distinct_farmers(&self, a: &str, b: &str) -> Result<()> {
        let mut r = self.roster();
        r.distinct.push([a.to_string(), b.to_string()]);
        self.save_roster(&r)
    }

    pub fn remove_farmer(&self, id: &str) -> Result<()> {
        let mut r = self.roster();
        if let Some(i) = r.farmers.iter().position(|f| f.id == id) {
            let f = r.farmers.remove(i);
            r.ignored.extend(std::iter::once(&f.name).chain(&f.aliases).map(|n| crate::farmers::norm(n)));
        }
        self.save_roster(&r)
    }

    /// "@Sam": every farmer whose name, alias or handle starts with it.
    pub fn find_farmers(&self, query: &str) -> Result<Vec<FarmerSummary>> {
        let q = crate::farmers::norm(query);
        let seeds = self.live_seeds();
        let r = self.roster();
        let hit = |n: &str| {
            let n = crate::farmers::norm(n);
            n.starts_with(&q) || n.split(' ').any(|w| w.starts_with(&q))
        };
        let mut out: Vec<FarmerSummary> = self
            .farmer_summaries(&r, &seeds)
            .into_iter()
            .filter(|s| q.is_empty() || hit(&s.farmer.name) || s.farmer.aliases.iter().any(|a| hit(a)) || s.farmer.handles.values().any(|h| hit(h)))
            .collect();
        out.sort_by(|a, b| b.notes.cmp(&a.notes));
        Ok(out)
    }

    // ------------------------------------------------------------ themes

    pub fn themes(&self) -> Result<Vec<ThemeSummary>> {
        let seeds = self.live_seeds();
        let mut by: HashMap<String, (usize, HashSet<String>, String)> = HashMap::new();
        for s in &seeds {
            let mut mine: Vec<String> = s.markers.iter().map(|m| text::slugify(m)).chain(text::themes(&s.body)).filter(|t| !t.is_empty()).collect();
            mine.sort();
            mine.dedup();
            for t in mine {
                let e = by.entry(t).or_insert((0, HashSet::new(), String::new()));
                e.0 += 1;
                if let (Some(p), Some(b)) = (&s.plot, &s.bed) {
                    e.1.insert(format!("{p}/{b}"));
                }
                if s.updated > e.2 {
                    e.2 = s.updated.clone();
                }
            }
        }
        let mut out: Vec<ThemeSummary> = by
            .into_iter()
            .map(|(slug, (count, beds, last))| {
                let mut beds: Vec<String> = beds.into_iter().collect();
                beds.sort();
                ThemeSummary { title: text::titleize(&slug), slug, count, beds, last_used: last }
            })
            .collect();
        out.sort_by(|a, b| b.count.cmp(&a.count).then(a.slug.cmp(&b.slug)));
        Ok(out)
    }

    pub fn theme(&self, slug: &str) -> Result<ThemePage> {
        let summary = self.themes()?.into_iter().find(|t| t.slug == slug).ok_or_else(|| Error::msg("No notes have that tag any more."))?;
        let seeds = self.live_seeds();
        let mut mine: Vec<&Seed> = seeds.iter().filter(|s| s.markers.iter().any(|m| text::slugify(m) == slug) || text::themes(&s.body).iter().any(|t| t == slug)).collect();
        mine.sort_by(|a, b| b.updated.cmp(&a.updated));
        let r = self.roster();
        let owned: Vec<Seed> = mine.iter().map(|s| (*s).clone()).collect();
        let mut people: HashMap<String, usize> = HashMap::new();
        for who in crate::farmers::who_is_where(&r, &owned).into_values() {
            for (id, _) in who {
                *people.entry(id).or_default() += 1;
            }
        }
        let mut people: Vec<(String, String, usize)> = people
            .into_iter()
            .filter_map(|(id, n)| r.farmers.iter().find(|f| f.id == id).map(|f| (id, f.name.clone(), n)))
            .collect();
        people.sort_by(|a, b| b.2.cmp(&a.2));
        people.truncate(8);
        Ok(ThemePage { summary, seeds: mine.into_iter().map(summarize).collect(), people })
    }

    // ------------------------------------------------------------ organizing

    /// Moves seeds as the plan says, then clears away beds left empty.
    pub fn apply_organize(&self, plan: &OrganizePlan) -> Result<usize> {
        let guide = plan.strategy.guide();
        let mut moved = 0;
        for g in &plan.groups {
            // You may have renamed it.
            let mut g = g.clone();
            let slug = text::slugify(&g.title);
            if !slug.is_empty() {
                g.bed = slug;
            }
            let g = &g;
            {
                let garden = lock(&self.garden);
                let kind = if g.plot == "projects" { BedKind::Project } else { BedKind::Topic };
                // What the bed is about. Its field's blurb would only confuse sorting.
                let description = g.covers.clone().filter(|c| !c.trim().is_empty()).or_else(|| garden.bed_meta(&g.plot, &g.bed).and_then(|m| m.description)).filter(|d| !guide.buckets.iter().any(|b| b.description == d));
                let was = garden.bed_meta(&g.plot, &g.bed).unwrap_or_default();
                garden.write_bed_meta(&g.plot, &g.bed, &BedMeta { title: g.title.clone(), kind, description, person: None, recurring_id: None, ..was })?;
            }
            for s in &g.seeds {
                if s.from.as_deref() != Some(&format!("{}/{}", g.plot, g.bed)) {
                    self.move_seed(&s.id, Some(g.plot.clone()), Some(g.bed.clone()))?;
                    moved += 1;
                }
            }
        }
        for s in plan.unsorted.iter().filter(|s| s.from.is_some()) {
            self.move_seed(&s.id, None, None)?;
            moved += 1;
        }
        self.prune_empty_beds()?;
        self.emit("garden-changed");
        Ok(moved)
    }

    /// Removes beds that hold nothing but their description, and plots left empty.
    pub fn prune_empty_beds(&self) -> Result<usize> {
        let root = lock(&self.garden).root.join("plots");
        let mut removed = 0;
        for plot in std::fs::read_dir(&root).into_iter().flatten().flatten().filter(|e| e.path().is_dir()) {
            for bed in std::fs::read_dir(plot.path()).into_iter().flatten().flatten().filter(|e| e.path().is_dir()) {
                let files: Vec<_> = std::fs::read_dir(bed.path())?.flatten().map(|e| e.file_name().to_string_lossy().to_string()).filter(|n| n != ".DS_Store").collect();
                if files.iter().all(|n| n == "_bed.md") {
                    std::fs::remove_dir_all(bed.path())?;
                    removed += 1;
                }
            }
            let left = std::fs::read_dir(plot.path())?.flatten().filter(|e| e.file_name() != ".DS_Store").count();
            if left == 0 {
                std::fs::remove_dir_all(plot.path())?;
            }
        }
        Ok(removed)
    }

    // ------------------------------------------------------------ loose threads

    /// What was discussed or decided and never went anywhere, most pressing first.
    pub fn loose_threads(&self) -> Result<Vec<threads::Thread>> {
        const QUIET: i64 = 7;
        let (plants, _, _) = self.plants()?;
        let files: HashMap<String, Seed> = lock(&self.garden).all().0.into_iter().map(|s| (s.id.clone(), s)).collect();
        let strategy = self.almanac().strategy;
        let mut out = vec![];
        for p in &plants {
            let Some(seed) = files.get(&p.id) else { continue };
            if p.plot.as_deref() == Some(HARVEST_PLOT) || p.plot.as_deref() == Some("archive") || p.plot.as_deref() == Some("reference") {
                continue;
            }
            let quiet = p.days_since_edit.min(p.days_since_visit).floor() as i64;
            if quiet >= QUIET && !seed.practice && !seed.kept {
                out.extend(threads::in_seed(seed, quiet, p.importance));
            }
            let structure = |text: String, reason: String, score: f32| threads::Thread {
                key: threads::key(&p.id, &format!("structure {text}")),
                seed_id: p.id.clone(),
                seed_title: p.title.clone(),
                plot: p.plot.clone(),
                bed: p.bed.clone(),
                kind: threads::ThreadKind::Structure,
                text,
                line: None,
                quiet_days: quiet,
                reason,
                score,
                category: None,
            };
            match strategy {
                Strategy::Zettelkasten if p.connections == 0 && quiet >= QUIET => out.push(structure(
                    "Orphan note: nothing links to it".into(),
                    "In a slip-box, a note's value is its links. Connect it to a related note, or let it go.".into(),
                    1.0 + p.importance * 0.2,
                )),
                Strategy::Zettelkasten if seed.body.lines().filter(|l| l.starts_with('#')).count() >= 3 => out.push(structure(
                    "Holds several ideas: split it".into(),
                    "One idea per note makes each one easy to link and find. Split this note at its headings.".into(),
                    1.2,
                )),
                _ => {}
            }
        }
        // Whole beds, for strategies that care about projects.
        let active_plot = match strategy {
            Strategy::Gfd => Some("shipping"),
            Strategy::Para => Some("projects"),
            _ => None,
        };
        if let Some(active_plot) = active_plot {
            let mut beds: HashMap<String, Vec<&Plant>> = HashMap::new();
            for p in plants.iter().filter(|p| p.plot.as_deref() == Some(active_plot)) {
                beds.entry(p.bed.clone().unwrap_or_default()).or_default().push(p);
            }
            let mut keys: Vec<String> = beds.keys().cloned().collect();
            keys.sort();
            for bed in keys {
                let members = &beds[&bed];
                let newest = members.iter().min_by(|a, b| a.days_since_edit.total_cmp(&b.days_since_edit)).unwrap();
                let quiet = members.iter().map(|p| p.days_since_edit.min(p.days_since_visit)).fold(f32::MAX, f32::min).floor() as i64;
                let open: usize = members.iter().map(|p| p.open_sprouts).sum();
                let title = self.bed_title(&format!("{active_plot}/{bed}"));
                // Planted today: give it a couple of days before asking where it's going.
                let mut push = |what: &str, text: String, reason: String, score: f32| {
                    if quiet < 2 {
                        return;
                    }
                    out.push(threads::Thread {
                        key: format!("bed:{active_plot}/{bed}:{what}"),
                        seed_id: newest.id.clone(),
                        seed_title: newest.title.clone(),
                        plot: Some(active_plot.into()),
                        bed: Some(bed.clone()),
                        kind: threads::ThreadKind::Structure,
                        text,
                        line: None,
                        quiet_days: quiet,
                        reason,
                        score,
                        category: None,
                    })
                };
                // How a note is written is yours: Review asks only about where things are.
                match strategy {
                    Strategy::Gfd => {}
                    _ if quiet >= 30 && open == 0 => push(
                        "archive",
                        format!("“{title}” looks finished or paused"),
                        format!("Nothing has happened in {quiet} days and nothing is open. Archive it so Projects only shows what's live."),
                        1.5,
                    ),
                    _ => {}
                }
            }
        }
        let today = chrono::Local::now().format("%Y-%m-%d").to_string();
        let reviews = lock(&self.index).reviews()?;
        out.retain(|t| match reviews.get(&t.key) {
            Some((status, until)) if status == "snoozed" => until.as_deref().is_some_and(|u| u <= today.as_str()),
            Some(_) => false,
            None => true,
        });
        out.sort_by(|a, b| b.score.total_cmp(&a.score));
        Ok(out)
    }

    /// Friction: scope creep, blockers, interruptions, rework, and things working
    /// against how you organize. Most pressing first.
    pub fn thorns(&self) -> Result<Vec<threads::Thread>> {
        let (plants, _, _) = self.plants()?;
        let files: HashMap<String, Seed> = lock(&self.garden).all().0.into_iter().map(|s| (s.id.clone(), s)).collect();
        let strategy = self.almanac().strategy;
        let guide = strategy.guide();
        let mut out = vec![];
        // In the words of recent notes (and anything you marked 🌵).
        for p in &plants {
            let Some(seed) = files.get(&p.id) else { continue };
            if p.plot.as_deref() == Some(HARVEST_PLOT) || p.plot.as_deref() == Some("archive") {
                continue;
            }
            if seed.practice || seed.kept {
                continue;
            }
            let recent = p.days_since_edit <= 60.0;
            out.extend(threads::thorns_in(seed).into_iter().filter(|t| recent || t.category.as_deref() == Some("friction")).map(|mut t| {
                t.quiet_days = p.days_since_edit.floor() as i64;
                t
            }));
        }
        // Someone you keep waiting on.
        let roster = self.roster();
        let mut waits: HashMap<String, Vec<String>> = HashMap::new();
        for t in out.iter().filter(|t| t.category.as_deref() == Some("blocker")) {
            if let (Some(seed), Some(l)) = (files.get(&t.seed_id), t.line) {
                let line = Seed { body: seed.body.lines().nth(l).unwrap_or("").to_string(), ..Default::default() };
                for m in crate::farmers::mentions(&line) {
                    if let Some(i) = roster.resolve(&m.name, m.email.as_deref()) {
                        waits.entry(roster.farmers[i].name.clone()).or_default().push(t.seed_id.clone());
                    }
                }
            }
        }
        let structural = |key: String, seed: &Plant, text: String, reason: String, score: f32, cat: &str| threads::Thread {
            key,
            seed_id: seed.id.clone(),
            seed_title: seed.title.clone(),
            plot: seed.plot.clone(),
            bed: seed.bed.clone(),
            kind: threads::ThreadKind::Thorn,
            text,
            line: None,
            quiet_days: 0,
            reason,
            score,
            category: Some(cat.into()),
        };
        for (name, seeds) in waits {
            let mut seeds = seeds;
            seeds.dedup();
            if seeds.len() >= 2 {
                if let Some(p) = plants.iter().find(|p| p.id == seeds[0]) {
                    out.push(structural(
                        format!("wait:{}", text::slugify(&name)),
                        p,
                        format!("Waiting on {name} again ({} notes)", seeds.len()),
                        format!("{name} keeps coming up as a blocker. Worth a direct conversation about turnaround, or a way around."),
                        2.4,
                        "blocker",
                    ));
                }
            }
        }
        // The garden's shape working against your strategy.
        let mut beds: HashMap<(String, String), Vec<&Plant>> = HashMap::new();
        for p in &plants {
            if let (Some(pl), Some(b)) = (&p.plot, &p.bed) {
                beds.entry((pl.clone(), b.clone())).or_default().push(p);
            }
        }
        let mut keys: Vec<_> = beds.keys().cloned().collect();
        keys.sort();
        let shipping = keys.iter().filter(|(pl, _)| pl == "shipping").count();
        if strategy == Strategy::Gfd && shipping > 3 {
            let first = beds[keys.iter().find(|(pl, _)| pl == "shipping").unwrap()][0];
            out.push(structural(
                format!("wip:shipping:{shipping}"),
                first,
                format!("{shipping} things are shipping at once"),
                "GMD keeps Shipping to about three. Finish something, or move the least valuable to Next Up.".into(),
                3.0,
                "against-strategy",
            ));
        }
        for k in &keys {
            let members = &beds[k];
            let open: usize = members.iter().map(|p| p.open_sprouts).sum();
            let title = self.bed_title(&format!("{}/{}", k.0, k.1));
            let active = matches!(k.0.as_str(), "shipping" | "projects" | "next-up");
            if active && open >= 10 {
                out.push(structural(
                    format!("creep:{}/{}:{}", k.0, k.1, open / 5),
                    members[0],
                    format!("“{title}” keeps growing: {open} open to-dos"),
                    format!("Classic scope creep. Cut it back to what delivers the {} value, and park the rest.", if strategy == Strategy::Gfd { "core" } else { "agreed" }),
                    2.2,
                    "scope-creep",
                ));
            }
            if members.len() > 10 && !active {
                out.push(structural(
                    format!("sprawl:{}/{}", k.0, k.1),
                    members[0],
                    format!("“{title}” is sprawling: {} notes", members.len()),
                    format!("Under {} a topic this big hides what matters. Split it, or organize again.", guide.name),
                    1.4,
                    "against-strategy",
                ));
            }
        }
        if strategy == Strategy::Zettelkasten {
            for p in &plants {
                if files.get(&p.id).is_some_and(|s| text::plain_text(&s.body).split_whitespace().count() > 600) {
                    out.push(structural(
                        format!("long:{}", p.id),
                        p,
                        format!("“{}” is a long note", p.title),
                        "A slip-box works best with small notes, one idea each. Split it into a few linked notes.".into(),
                        1.1,
                        "against-strategy",
                    ));
                }
            }
        }
        let unsorted = plants.iter().filter(|p| p.bed.is_none()).count();
        if unsorted >= 8 {
            if let Some(p) = plants.iter().find(|p| p.bed.is_none()) {
                out.push(structural(
                    format!("inbox:{}", unsorted / 4),
                    p,
                    format!("{unsorted} notes are piling up in the Seedbed"),
                    "An inbox that keeps growing is friction later. Sort it, or organize the garden again.".into(),
                    1.5,
                    "friction",
                ));
            }
        }
        let reviews = lock(&self.index).reviews()?;
        let today = chrono::Local::now().format("%Y-%m-%d").to_string();
        out.retain(|t| match reviews.get(&t.key) {
            Some((status, until)) if status == "snoozed" => until.as_deref().is_some_and(|u| u <= today.as_str()),
            Some(_) => false,
            None => true,
        });
        out.sort_by(|a, b| b.score.total_cmp(&a.score));
        Ok(out)
    }

    /// Today: what's due, what to focus on, and something to rediscover.
    pub fn today(&self) -> Result<Today> {
        let (plants, _, _) = self.plants()?;
        let files: HashMap<String, Seed> = lock(&self.garden).all().0.into_iter().map(|s| (s.id.clone(), s)).collect();
        let today = chrono::Local::now().date_naive();
        let day = |d: i64| (today + chrono::Duration::days(d)).format("%Y-%m-%d").to_string();
        let (today_s, soon) = (day(0), day(3));

        // Promises: open to-dos with a date that's past or within three days.
        // From every note you're using, 1:1s too: the garden map leaves those
        // out, but what you told your manager you'd do still has to get done.
        let mut newest: Vec<&Seed> = files.values().filter(|s| !s.composted && !s.mulched && s.plot.as_deref() != Some(crate::garden::HARVEST_PLOT) && !is_draft(s)).collect();
        newest.sort_by(|a, b| b.updated.cmp(&a.updated));
        let mut due: Vec<Sprout> = vec![];
        for s in &newest {
            due.extend(text::sprouts(&s.id, &s.title, s.bed.as_deref(), &s.body).into_iter().filter(|sp| !sp.done && sp.due.as_ref().is_some_and(|d| *d <= soon)));
        }
        due.sort_by(|a, b| a.due.cmp(&b.due));
        // Everything else you said you'd do, newest notes first, so a to-do
        // without a date isn't forgotten. Ones that start with someone's name are theirs.
        let mut open: Vec<Sprout> = newest
            .iter()
            .flat_map(|s| text::sprouts(&s.id, &s.title, s.bed.as_deref(), &s.body))
            .filter(|sp| !sp.done && !sp.text.trim().is_empty() && sp.due.as_ref().is_none_or(|d| *d > soon) && !sp.text.trim_start().starts_with('@'))
            .collect();
        let open_count = open.len();
        open.sort_by(|a, b| a.due.as_deref().unwrap_or("9999").cmp(b.due.as_deref().unwrap_or("9999")));
        open.truncate(8);
        // What the Gardener thinks you promised, waiting for a yes.
        let suggested = newest.iter().map(|s| s.suggested_sprouts.len()).sum();

        let now = crate::reminders::now_key();
        let reminders: Vec<SeedSummary> = files.values().filter(|s| !s.composted && s.remind.as_ref().is_some_and(|r| crate::reminders::is_due(r, &now))).map(summarize).collect();

        // Focus: what your own habits and the garden say matters today.
        let yesterday_active: HashSet<String> = lock(&self.index).active_on(&day(-1))?.into_iter().collect();
        let mut focus: Vec<FocusItem> = vec![];
        for p in &plants {
            let Some(s) = files.get(&p.id) else { continue };
            let mut score = 0.0;
            let mut why = vec![];
            if s.priority.as_deref() == Some("high") {
                score += 3.0;
                why.push("high priority".to_string());
            }
            if p.overdue_sprouts > 0 {
                score += 2.5 + p.overdue_sprouts as f32;
                why.push(format!("{} overdue", p.overdue_sprouts));
            }
            let due_soon = text::sprouts(&s.id, &s.title, None, &s.body).iter().filter(|sp| !sp.done && sp.due.as_ref().is_some_and(|d| *d >= today_s && *d <= soon)).count();
            if due_soon > 0 {
                score += 2.0;
                why.push(format!("{due_soon} due this week"));
            }
            if yesterday_active.contains(&p.id) {
                score += 1.5;
                why.push("you worked on it yesterday".into());
            }
            if p.importance >= 6.0 && p.usage.attention() < 1.0 {
                score += 1.5;
                why.push(format!("matters ({} connections) but you haven't looked in {}d", p.connections, p.days_since_visit.floor()));
            }
            if s.priority.as_deref() == Some("low") {
                score -= 2.0;
            }
            if score >= 1.5 {
                focus.push(FocusItem { seed: summarize(s), score, why });
            }
        }
        focus.sort_by(|a, b| b.score.total_cmp(&a.score));
        focus.truncate(5);

        // Rediscover: something quiet for three weeks, a different one each day.
        let mut quiet: Vec<&Plant> = plants.iter().filter(|p| p.days_since_visit >= 21.0 && p.days_since_edit >= 21.0 && p.bed.as_deref().is_some()).collect();
        quiet.sort_by(|a, b| a.id.cmp(&b.id));
        let rediscover = (!quiet.is_empty()).then(|| {
            let n = today.format("%j").to_string().parse::<usize>().unwrap_or(0);
            let p = quiet[n % quiet.len()];
            Rediscover { seed: summarize(&files[&p.id]), days_quiet: p.days_since_visit.min(p.days_since_edit).floor() as i64 }
        });

        let thorns = self.thorns()?.into_iter().take(2).collect();
        let threads = self.loose_threads()?.into_iter().take(3).collect();
        let practice = crate::practice::practice(self, 2).map(|p| p.due).unwrap_or_default();
        Ok(Today { due, open, open_count, suggested, reminders, focus, rediscover, thorns, threads, practice })
    }

    /// Deals with a loose thread. `action`: "todo" (make the line a to-do,
    /// or add `text` as a next action), "ticket" (note the ticket it became),
    /// "done", "snooze" (a week), "dismiss", or "archive" (a whole project bed).
    pub fn resolve_thread(&self, thread: &threads::Thread, action: &str, text: Option<&str>) -> Result<()> {
        let extra = text.map(str::trim).filter(|t| !t.is_empty());
        match action {
            "todo" | "ticket" => {
                self.update(&thread.seed_id, |s| {
                    let line = thread.line.filter(|&l| threads::in_seed(s, 0, 0.0).iter().any(|t| t.key == thread.key && t.line == Some(l)));
                    let mut lines: Vec<String> = s.body.lines().map(str::to_string).collect();
                    match (action, line) {
                        // Your own wording: a new to-do at the end ("Push back on SSO in v1").
                        ("todo", _) if extra.is_some() => {
                            while lines.last().is_some_and(|l| l.trim().is_empty()) {
                                lines.pop();
                            }
                            lines.push(String::new());
                            lines.push(format!("- [ ] {}", extra.unwrap()));
                        }
                        ("todo", Some(l)) => {
                            let indent: String = lines[l].chars().take_while(|c| c.is_whitespace()).collect();
                            let rest = lines[l].trim_start().trim_start_matches(['-', '*', '+']).trim_start().trim_start_matches("[ ]").trim_start().to_string();
                            lines[l] = format!("{indent}- [ ] {rest}");
                        }
                        ("ticket", Some(l)) => {
                            let t = extra.ok_or_else(|| Error::msg("Which ticket or link?"))?;
                            lines[l] = format!("{} ({t})", lines[l].trim_end());
                        }
                        ("todo", None) => {
                            let t = extra.ok_or_else(|| Error::msg("What's the next action?"))?;
                            while lines.last().is_some_and(|l| l.trim().is_empty()) {
                                lines.pop();
                            }
                            lines.push(String::new());
                            lines.push(format!("- [ ] {t}"));
                        }
                        _ => crate::bail!("That line has changed. Open the note to deal with it."),
                    }
                    s.body = lines.join("\n") + "\n";
                    s.updated = now();
                    s.mulched = false;
                    Ok(())
                })?;
                lock(&self.index).set_review(&thread.key, "done", None)?;
            }
            "done" | "dismiss" => lock(&self.index).set_review(&thread.key, if action == "done" { "done" } else { "dismissed" }, None)?,
            "snooze" => {
                let until = (chrono::Local::now() + chrono::Duration::days(7)).format("%Y-%m-%d").to_string();
                lock(&self.index).set_review(&thread.key, "snoozed", Some(&until))?;
            }
            "archive" => {
                let bed = thread.bed.clone().ok_or_else(|| Error::msg("No topic to archive."))?;
                let title = self.bed_title(&format!("projects/{bed}"));
                {
                    let garden = lock(&self.garden);
                    garden.write_bed_meta("archive", &bed, &BedMeta { title, kind: BedKind::Project, description: Some("Archived project.".into()), person: None, recurring_id: None, ..Default::default() })?;
                }
                self.merge_beds("projects", &bed, "archive", &bed)?;
                self.prune_empty_beds()?;
                lock(&self.index).set_review(&thread.key, "done", None)?;
            }
            _ => crate::bail!("Unknown action {action}"),
        }
        self.emit("garden-changed");
        Ok(())
    }

    /// Moves every seed in one bed into another.
    pub fn merge_beds(&self, plot: &str, bed: &str, into_plot: &str, into_bed: &str) -> Result<usize> {
        let ids: Vec<String> = self.seeds_in(&format!("{plot}/{bed}"))?.into_iter().map(|s| s.id).collect();
        for id in &ids {
            self.move_seed(id, Some(into_plot.to_string()), Some(into_bed.to_string()))?;
        }
        Ok(ids.len())
    }

    // ------------------------------------------------------------ scratchpad

    /// Two notes, what they share, and what you've said about their connection.
    /// What two notes have in common: the bed, people, themes, tickets, a meeting.
    pub(crate) fn shared(&self, sa: &Seed, sb: &Seed) -> Vec<String> {
        let mut shared = vec![];
        if sa.bed.is_some() && sa.plot == sb.plot && sa.bed == sb.bed {
            shared.push(format!("Same topic: {}", self.bed_title(&format!("{}/{}", sa.plot.as_deref().unwrap_or(""), sa.bed.as_deref().unwrap_or("")))));
        }
        let roster = self.roster();
        let who = |s: &Seed| -> Vec<String> {
            let mut v: Vec<String> = crate::farmers::mentions(s).iter().map(|m| roster.resolve(&m.name, m.email.as_deref()).map(|i| roster.farmers[i].name.clone()).unwrap_or_else(|| m.name.clone())).collect();
            v.sort();
            v.dedup();
            v
        };
        let (pa, pb) = (who(&sa), who(&sb));
        let people: Vec<&String> = pa.iter().filter(|p| pb.contains(p)).collect();
        if !people.is_empty() {
            shared.push(format!("Both mention {}", people.iter().map(|p| format!("@{p}")).collect::<Vec<_>>().join(", ")));
        }
        let (ta, tb) = (text::themes(&sa.body), text::themes(&sb.body));
        let themes: Vec<&String> = ta.iter().filter(|t| tb.contains(t)).collect();
        if !themes.is_empty() {
            shared.push(format!("Both tagged {}", themes.iter().map(|t| format!("#{t}")).collect::<Vec<_>>().join(", ")));
        }
        let tickets: Vec<&String> = sa.soil.jira.iter().filter(|j| sb.soil.jira.contains(j)).collect();
        if !tickets.is_empty() {
            shared.push(format!("Same tickets: {}", tickets.iter().map(|t| t.as_str()).collect::<Vec<_>>().join(", ")));
        }
        if sa.soil.event.is_some() && sa.soil.event.as_ref().map(|e| &e.recurring_id) == sb.soil.event.as_ref().map(|e| &e.recurring_id) && sa.soil.event.as_ref().is_some_and(|e| e.recurring_id.is_some()) {
            shared.push("Same recurring meeting".into());
        }
        shared
    }

    /// A note's vines: the connections you made (or a [[link]] in either
    /// note), which you can name, explain or cut; and, apart from them, notes
    /// the Gardener thinks *might* be related, each with what they share,
    /// for you to make a vine or dismiss. Inferred ones are never written into
    /// the note, so a person who touches every project doesn't tie every note
    /// to every other. Conversations (1:1s, meetings) get fewer, closer
    /// suggestions, and none from other people's 1:1s.
    pub fn vines(&self, id: &str) -> Result<Vec<crate::model::VineLink>> {
        use crate::model::VineLink;
        let seed = self.load(id)?;
        let seeds = self.live_seeds();
        let by_id: HashMap<&str, &Seed> = seeds.iter().map(|s| (s.id.as_str(), s)).collect();
        let said = crate::connections::Connections::load(&lock(&self.garden).root);
        let mut out: Vec<VineLink> = vec![];
        let link = |o: &Seed, source: &str, kind: String, why: Vec<String>| VineLink { id: o.id.clone(), title: o.title.clone(), bed: o.bed.clone(), hard: source != "gardener", source: source.into(), kind, why, effects: String::new() };
        for c in said.connection.iter().filter(|c| c.real() && (c.a == id || c.b == id)) {
            let other = if c.a == id { &c.b } else { &c.a };
            if let Some(o) = by_id.get(other.as_str()) {
                let kind = if c.kind.is_empty() { String::new() } else if c.a == id { c.kind.clone() } else { format!("{} (from it)", c.kind) };
                let mut v = link(o, "you", kind, if c.why.is_empty() { vec![] } else { vec![c.why.clone()] });
                v.effects = c.effects.clone();
                out.push(v);
            }
        }
        let bl = crate::links::backlinks(&seed, &seeds);
        let hidden = |o: &str| said.get(id, o).is_some_and(|c| c.hidden);
        for oid in bl.outgoing.iter().filter_map(|l| l.id.clone()).chain(bl.linked.iter().map(|m| m.id.clone())) {
            if out.iter().any(|v| v.id == oid) || oid == id {
                continue;
            }
            if let Some(o) = by_id.get(oid.as_str()) {
                let out_link = bl.outgoing.iter().any(|l| l.id.as_deref() == Some(oid.as_str()));
                out.push(link(o, "link", String::new(), vec![if out_link { "Linked in this note".into() } else { "Links here".into() }]));
            }
        }
        let conversation = |s: &Seed| crate::prep::looks_like_one_on_one(s) || s.soil.event.is_some() || s.markers.iter().any(|m| m == "meeting" || m == "one-on-one");
        let conv = conversation(&seed);
        let (n, min) = if conv { (3, 0.72) } else { (5, 0.6) };
        let mine: Vec<String> = seed.soil.people.iter().map(|p| p.name.to_lowercase()).collect();
        let near = lock(&self.index).similar(id, 20, min)?;
        for v in near {
            if out.iter().filter(|x| !x.hard).count() >= n {
                break;
            }
            if out.iter().any(|x| x.id == v.id) || hidden(&v.id) {
                continue;
            }
            let Some(o) = by_id.get(v.id.as_str()) else { continue };
            // A 1:1 with someone else isn't related just because the same projects come up.
            if crate::prep::looks_like_one_on_one(o) && !o.soil.people.iter().any(|p| mine.contains(&p.name.to_lowercase())) {
                continue;
            }
            let mut why = self.shared(&seed, o);
            why.push(format!("They read {}% alike", (v.score * 100.0).round()));
            out.push(link(o, "gardener", String::new(), why));
        }
        Ok(out)
    }

    pub fn connection_info(&self, a: &str, b: &str) -> Result<ConnectionInfo> {
        let (sa, sb) = (self.load(a)?, self.load(b)?);
        let score = lock(&self.index).related(health::RELATED_SCORE)?.get(a).and_then(|r| r.iter().find(|(id, _)| id == b).map(|(_, s)| *s));
        let mut shared = self.shared(&sa, &sb);
        if let Some(s) = score {
            shared.push(format!("They read {}% alike", (s * 100.0).round()));
        }
        let saved = crate::connections::Connections::load(&lock(&self.garden).root).get(a, b).cloned();
        Ok(ConnectionInfo { a: summarize(&sa), b: summarize(&sb), score, shared, saved, kinds: crate::connections::KINDS.iter().map(|k| k.to_string()).collect() })
    }

    pub fn save_connection(&self, c: crate::connections::Connection) -> Result<()> {
        self.save_connections(vec![c])
    }

    /// Several at once (the Vines page edits in bulk): all of them, or none if one is wrong.
    pub fn save_connections(&self, changes: Vec<crate::connections::Connection>) -> Result<()> {
        let ids: std::collections::HashSet<String> = self.live_seeds().into_iter().map(|s| s.id).collect();
        for c in &changes {
            if c.a == c.b {
                crate::bail!("A note can't connect to itself.");
            }
            if !ids.contains(&c.a) || !ids.contains(&c.b) {
                crate::bail!("One of those notes isn't in the garden any more.");
            }
        }
        let root = lock(&self.garden).root.clone();
        let mut all = crate::connections::Connections::load(&root);
        for c in changes {
            all.put(c);
        }
        all.prune(|id| ids.contains(id));
        all.save(&root)?;
        self.emit("garden-changed");
        Ok(())
    }

    /// Imports an Obsidian vault (a folder, or a git repository to clone) into
    /// the seedbed. Notes already imported (same title) are skipped.
    pub fn import_obsidian(&self, source: &str) -> Result<crate::obsidian::ImportReport> {
        use crate::obsidian;
        let source = source.trim();
        let _clone;
        let root: std::path::PathBuf = if obsidian::is_git_url(source) {
            _clone = obsidian::clone(source)?;
            _clone.path().join("vault")
        } else {
            let p = std::path::PathBuf::from(expand_home(source));
            if !p.is_dir() {
                crate::bail!("There's no folder at {source}.");
            }
            if p.canonicalize().ok() == Some(self.almanac().garden_root().canonicalize().unwrap_or_default()) {
                crate::bail!("That's your garden itself.");
            }
            p
        };
        let (paths, files) = obsidian::walk(&root)?;
        let have: std::collections::HashSet<String> = lock(&self.index).seeds()?.iter().filter(|s| !s.composted).map(|s| s.title.trim().to_lowercase()).collect();
        let mut report = obsidian::ImportReport { source: source.to_string(), ..Default::default() };
        let mut copied: HashMap<String, String> = HashMap::new();
        let mut folders = std::collections::BTreeSet::new();
        for path in paths {
            let Ok(text) = std::fs::read_to_string(&path) else { continue };
            let stem = path.file_stem().map(|s| s.to_string_lossy().to_string()).unwrap_or_default();
            let mut note = obsidian::convert(&stem, &text);
            let folder = path.parent().and_then(|p| p.file_name()).map(|f| f.to_string_lossy().to_string()).unwrap_or_default();
            // Who it's about counts even if the note itself came in before.
            report.found.extend(obsidian::people_in(&folder, &stem, &text));
            if note.body.trim().is_empty() || have.contains(&note.title.trim().to_lowercase()) {
                report.skipped += 1;
                continue;
            }
            for name in &note.embeds {
                let rel = match copied.get(name) {
                    Some(r) => Some(r.clone()),
                    None => match files.get(name).and_then(|f| std::fs::read(f).ok()) {
                        Some(bytes) => {
                            let r = self.save_attachment(name, &bytes)?;
                            report.attachments += 1;
                            copied.insert(name.clone(), r.clone());
                            Some(r)
                        }
                        None => None,
                    },
                };
                note.body = note.body.replace(&format!("{{{{embed:{name}}}}}"), rel.as_deref().unwrap_or(name));
            }
            if let Some(folder) = path.parent().and_then(|p| p.strip_prefix(&root).ok()).map(|p| p.to_string_lossy().to_string()).filter(|f| !f.is_empty()) {
                folders.insert(folder);
            }
            let modified = std::fs::metadata(&path).and_then(|m| m.modified()).ok().map(|t| chrono::DateTime::<chrono::Local>::from(t).to_rfc3339());
            let created = note.created.clone().or_else(|| modified.clone()).unwrap_or_else(now);
            let mut seed = Seed {
                id: ulid::Ulid::generate().to_string(),
                title: note.title.clone(),
                title_from: Some(TITLE_YOURS.into()),
                created: created.clone(),
                updated: modified.unwrap_or(created),
                markers: note.markers.clone(),
                body: note.body.clone(),
                ..Default::default()
            };
            seed.soil.jira = text::jira_keys(&seed.body);
            seed.soil.people = text::people(&seed.body);
            let garden = lock(&self.garden);
            self.store(&garden, &mut seed)?;
            report.ids.insert(seed.id);
            report.imported += 1;
        }
        report.folders = folders.into_iter().take(20).collect();
        Ok(report)
    }

    /// "Not private any more", said outright.
    pub fn not_private(&self, id: &str) -> Result<Seed> {
        self.update(id, |s| {
            s.private = false;
            Ok(())
        })
    }

    /// Adds a note that came from someone else. False if it's here already.
    pub fn add_shared(&self, mut seed: Seed) -> Result<bool> {
        if lock(&self.index).path_of(&seed.id)?.is_some() {
            return Ok(false);
        }
        let garden = lock(&self.garden);
        self.store(&garden, &mut seed)?;
        Ok(true)
    }

    /// Saves a pasted or dropped file under `attachments/` in the garden and
    /// returns its path relative to the garden (what the Markdown links to).
    pub fn save_attachment(&self, name: &str, bytes: &[u8]) -> Result<String> {
        if bytes.len() > 50 * 1024 * 1024 {
            crate::bail!("That file is over 50 MB, too big to keep in your garden.");
        }
        let (stem, ext) = match name.rsplit_once('.') {
            Some((s, e)) if !s.is_empty() && e.len() <= 8 && e.chars().all(|c| c.is_ascii_alphanumeric()) => (s, e.to_lowercase()),
            _ => (name, String::new()),
        };
        let slug: String = text::slugify(stem).chars().take(40).collect();
        let slug = if slug.is_empty() { "file".to_string() } else { slug };
        let id = ulid::Ulid::generate().to_string().to_lowercase();
        let file = format!("{}-{slug}-{}{}", chrono::Local::now().format("%Y-%m-%d"), &id[id.len() - 6..], if ext.is_empty() { String::new() } else { format!(".{ext}") });
        let dir = self.almanac().garden_root().join("attachments");
        std::fs::create_dir_all(&dir)?;
        std::fs::write(dir.join(&file), bytes)?;
        Ok(format!("attachments/{file}"))
    }

    /// The absolute path of an attachment, refusing anything outside `attachments/`.
    pub fn attachment_path(&self, rel: &str) -> Result<std::path::PathBuf> {
        let rel = rel.trim_start_matches("./");
        if !rel.starts_with("attachments/") || rel.split('/').any(|p| p == ".." || p.is_empty()) {
            crate::bail!("That isn't an attachment in your garden.");
        }
        let p = self.almanac().garden_root().join(rel);
        if !p.exists() {
            crate::bail!("That attachment is missing from your garden.");
        }
        Ok(p)
    }

    /// What was on the old scratchpad becomes a note in Unsorted, once: New
    /// note does everything it did. Returns the note, if there was anything.
    pub fn move_scratchpad_into_a_note(&self) -> Result<Option<Seed>> {
        let garden = lock(&self.garden);
        let path = garden.root.join(SCRATCHPAD);
        let text = std::fs::read_to_string(&path).unwrap_or_default();
        if text.trim().is_empty() {
            let _ = std::fs::remove_file(&path);
            return Ok(None);
        }
        drop(garden);
        let s = self.unsorted_note("Scratchpad", &text)?;
        // Only once the note is safely written.
        std::fs::remove_file(&path)?;
        Ok(Some(s))
    }

    /// A new note in Unsorted with this text.
    pub fn unsorted_note(&self, title: &str, body: &str) -> Result<Seed> {
        let stamp = now();
        let mut s = Seed { id: ulid::Ulid::generate().to_string(), title: title.trim().to_string(), created: stamp.clone(), updated: stamp, body: format!("{}\n", body.trim_end()), ..Default::default() };
        s.soil.jira = text::jira_keys(&s.body);
        s.soil.people = text::people(&s.body);
        let garden = lock(&self.garden);
        self.store(&garden, &mut s)?;
        Ok(s)
    }

    /// Plants pieces of the note `from` where you agreed they go, and takes
    /// them off it. A note left empty is gone; one whose whole text goes to
    /// one new place just moves there, keeping its history. Returns the notes
    /// that changed or were made.
    pub fn apply_routes(&self, routes: Vec<Route>, from: &str) -> Result<Vec<Seed>> {
        let source = self.load(from)?;
        let left = take_off(&source.body, &routes);
        // The whole note to one new place: it moves, rather than being copied and thrown away.
        if let [r] = routes.as_slice() {
            if r.action != "append" && left.is_empty() && !r.formatted.trim().is_empty() {
                let (plot, bed) = self.ready_bed(r)?;
                let formatted = r.formatted.trim().to_string();
                let title = r.title.trim().to_string();
                self.update(from, |s| {
                    s.body = format!("{formatted}\n");
                    if !title.is_empty() && s.title.trim().is_empty() {
                        s.title = title.clone();
                        s.title_from = Some(TITLE_GARDENER.to_string());
                    }
                    s.soil.jira = text::jira_keys(&s.body);
                    s.soil.people = text::people(&s.body);
                    s.updated = now();
                    Ok(())
                })?;
                return Ok(vec![self.move_seed(from, plot, bed)?]);
            }
        }
        let stamp = chrono::Local::now().format("%b %-d").to_string();
        let label = if source.title.trim().is_empty() { "From a new note".to_string() } else { format!("From “{}”", source.title.trim()) };
        let mut touched = vec![];
        for r in &routes {
            let formatted = r.formatted.trim();
            if formatted.is_empty() {
                continue;
            }
            let seed = match (r.action.as_str(), &r.seed_id) {
                ("append", Some(id)) if id != from => self.update(id, |s| {
                    s.body = format!("{}\n\n**{label} · {stamp}**\n\n{formatted}\n", s.body.trim_end());
                    s.soil.jira = text::jira_keys(&s.body);
                    s.soil.people = text::people(&s.body);
                    s.mulched = false;
                    s.updated = now();
                    Ok(())
                })?,
                ("append", _) => continue,
                _ => {
                    let (plot, bed) = self.ready_bed(r)?;
                    let stamp = now();
                    let mut s = Seed {
                        id: ulid::Ulid::generate().to_string(),
                        title: r.title.trim().to_string(),
                        title_from: (!r.title.trim().is_empty()).then(|| TITLE_GARDENER.to_string()),
                        created: stamp.clone(),
                        updated: stamp,
                        plot,
                        bed,
                        body: format!("{formatted}\n"),
                        ..Default::default()
                    };
                    s.soil.jira = text::jira_keys(&s.body);
                    s.soil.people = text::people(&s.body);
                    let garden = lock(&self.garden);
                    self.store(&garden, &mut s)?;
                    s
                }
            };
            touched.push(seed);
        }
        if left.is_empty() {
            crate::gardener::discard_empty(self, from);
        } else {
            self.update(from, |s| {
                s.body = left.clone();
                s.soil.jira = text::jira_keys(&s.body);
                s.soil.people = text::people(&s.body);
                s.updated = now();
                Ok(())
            })?;
        }
        Ok(touched)
    }

    /// The topic a piece goes to, made first when it's new.
    fn ready_bed(&self, r: &Route) -> Result<(Option<String>, Option<String>)> {
        let (plot, bed) = (r.plot.clone().filter(|p| !p.is_empty()), r.bed.clone().filter(|b| !b.is_empty()));
        if let (Some(p), Some(b)) = (&plot, &bed) {
            let garden = lock(&self.garden);
            if garden.bed_meta(p, b).is_none() {
                let title = r.bed_title.clone().unwrap_or_else(|| text::titleize(b));
                garden.write_bed_meta(p, b, &BedMeta { title, kind: BedKind::Topic, description: None, person: None, recurring_id: None, ..Default::default() })?;
            }
        }
        Ok((bed.as_ref().and(plot), bed))
    }

    /// Mulch a seed (rest it, off the farm) or wake it back up.
    pub fn set_mulched(&self, id: &str, mulched: bool) -> Result<()> {
        self.update(id, |s| {
            s.mulched = mulched;
            Ok(())
        })?;
        Ok(())
    }

    /// Grafts one seed into another: its words become a section of the other,
    /// its markers, tickets and vines join the other's, and it goes to compost.
    pub fn graft(&self, from: &str, into: &str) -> Result<Seed> {
        if from == into {
            crate::bail!("A note can't be merged with itself.");
        }
        let source = self.load(from)?;
        let merged = self.update(into, |s| {
            let heading = if source.title.trim().is_empty() { "Grafted" } else { source.title.trim() };
            s.body = format!("{}\n\n## {heading}\n\n{}\n", s.body.trim_end(), source.body.trim());
            for m in &source.markers {
                if !s.markers.contains(m) && m != health::DUPLICATE_MARKER {
                    s.markers.push(m.clone());
                }
            }
            s.markers.retain(|m| m != health::DUPLICATE_MARKER);
            for v in &source.vines {
                if v != into && !s.vines.contains(v) {
                    s.vines.push(v.clone());
                }
            }
            s.vines.retain(|v| v != from);
            s.soil.jira = text::jira_keys(&s.body);
            s.soil.people = text::people(&s.body);
            if s.soil.event.is_none() {
                s.soil.event = source.soil.event.clone();
            }
            s.mulched = false;
            s.updated = now();
            Ok(())
        })?;
        self.set_composted(from, true)?;
        Ok(merged)
    }

    // ------------------------------------------------------------ pruning

    /// Splits a seed into one new seed per `## ` section, in the same bed,
    /// each linked back by a vine. The original keeps only its intro.
    pub fn prune_split(&self, id: &str) -> Result<Vec<Seed>> {
        let original = self.load(id)?;
        let (intro, sections) = split_sections(&original.body);
        if sections.len() < 2 {
            crate::bail!("This note has fewer than two ## sections to split.");
        }
        let garden = lock(&self.garden);
        let mut created = vec![];
        for (heading, body) in sections {
            let stamp = now();
            let mut s = Seed {
                id: ulid::Ulid::generate().to_string(),
                title: heading,
                created: stamp.clone(),
                updated: stamp,
                plot: original.plot.clone(),
                bed: original.bed.clone(),
                markers: original.markers.iter().filter(|m| *m != health::DUPLICATE_MARKER).cloned().collect(),
                soil: original.soil.clone(),
                vines: vec![original.id.clone()],
                body,
                ..Default::default()
            };
            self.store(&garden, &mut s)?;
            created.push(s);
        }
        let mut seed = garden.read(&original.path)?;
        let links: String = created.iter().map(|c| format!("- {}\n", c.title)).collect();
        seed.body = format!("{}\n\n_Pruned into separate seeds:_\n\n{links}", intro.trim_end()).trim_start().to_string();
        seed.vines = created.iter().map(|c| c.id.clone()).collect();
        seed.updated = now();
        self.store(&garden, &mut seed)?;
        // Each part is a real vine back to where it came from.
        let mut said = crate::connections::Connections::load(&garden.root);
        for c in &created {
            said.put(crate::connections::Connection { a: c.id.clone(), b: seed.id.clone(), kind: "part of".into(), manual: true, ..Default::default() });
        }
        said.save(&garden.root)?;
        Ok(created)
    }

    /// Removes finished sprouts. Git history keeps them if you need them back.
    pub fn prune_bloomed(&self, id: &str) -> Result<Seed> {
        self.update(id, |s| {
            let done: HashSet<usize> = text::sprouts(&s.id, &s.title, None, &s.body).into_iter().filter(|p| p.done).map(|p| p.line).collect();
            s.body = s.body.split('\n').enumerate().filter(|(i, _)| !done.contains(i)).map(|(_, l)| l).collect::<Vec<_>>().join("\n");
            s.updated = now();
            Ok(())
        })
    }

    // ------------------------------------------------------------ roots

    fn atlassian_creds(&self, confluence: bool) -> Option<atlassian::Creds> {
        let a = self.almanac();
        let email = a.jira_email.trim().to_string();
        if email.is_empty() {
            return None;
        }
        if confluence {
            let base = a.confluence_base();
            let token = secrets::get("confluence_token").or_else(|| secrets::get("jira_token"))?;
            (!base.is_empty()).then_some(atlassian::Creds { base, email, token })
        } else {
            let base = a.jira_base_url.trim().trim_end_matches('/').to_string();
            let token = secrets::get("jira_token")?;
            (!base.is_empty()).then_some(atlassian::Creds { base, email, token })
        }
    }

    pub async fn todays_events(&self) -> Result<Vec<CalendarEvent>> {
        if !google::connected() {
            return Ok(vec![]);
        }
        let a = self.almanac();
        let mut st = self.google.lock().await;
        let events = google::todays_events(&self.http, &a.google_client_id, &a.google_base_url, &mut st).await?;
        drop(st);
        let people: Vec<Person> = events.iter().flat_map(|e| e.attendees.clone()).collect();
        lock(&self.index).remember_people(&people)?;
        Ok(events)
    }

    /// Meetings from `back` days ago to `ahead` days from now, for linking a note to one.
    pub async fn meetings_around(&self, back: i64, ahead: i64) -> Result<Vec<CalendarEvent>> {
        if !google::connected() {
            return Ok(vec![]);
        }
        let a = self.almanac();
        let today = chrono::Local::now().date_naive().and_hms_opt(0, 0, 0).unwrap().and_local_timezone(chrono::Local).single().unwrap_or_else(chrono::Local::now);
        let mut st = self.google.lock().await;
        let events = google::events_between(&self.http, &a.google_client_id, &a.google_base_url, &mut st, today - chrono::Duration::days(back), today + chrono::Duration::days(ahead + 1)).await?;
        Ok(events)
    }

    pub async fn current_event(&self) -> Result<Option<CalendarEvent>> {
        let events = self.todays_events().await?;
        Ok(google::current_of(&events, Utc::now()))
    }

    pub async fn jira_issue(&self, key: &str) -> Result<JiraIssue> {
        if let Some(json) = lock(&self.index).cached_jira(key, 300)? {
            if let Ok(i) = serde_json::from_str(&json) {
                return Ok(i);
            }
        }
        let creds = self.atlassian_creds(false).ok_or_else(|| Error::msg("Jira isn't connected."))?;
        let issue = atlassian::jira_issue(&self.http, &creds, key).await?;
        lock(&self.index).cache_jira(key, &serde_json::to_string(&issue)?)?;
        Ok(issue)
    }

    pub async fn confluence_page(&self, url: &str) -> ConfluencePage {
        let creds = self.atlassian_creds(true);
        atlassian::confluence_page(&self.http, creds.as_ref(), url).await
    }

    pub async fn people(&self, query: &str) -> Result<Vec<Person>> {
        // Farmers first: the people you actually write about.
        let mut found: Vec<Person> = self.find_farmers(query)?.iter().map(|f| crate::farmers::as_person(&f.farmer)).collect();
        for p in lock(&self.index).people(query, 8)? {
            if !found.iter().any(|f| crate::farmers::norm(&f.name) == crate::farmers::norm(&p.name)) {
                found.push(p);
            }
        }
        if query.chars().count() >= 2 && found.len() < 8 {
            if let Some(creds) = self.atlassian_creds(false) {
                // Offered, not stored: only people you mention join your garden.
                if let Ok(more) = atlassian::search_users(&self.http, &creds, query).await {
                    for p in more {
                        if !found.iter().any(|f| f.name == p.name) {
                            found.push(p);
                        }
                    }
                }
            }
        }
        found.truncate(8);
        Ok(found)
    }

    pub fn recap_data(&self) -> Result<crate::recap::RecapData> {
        let (all, _) = lock(&self.garden).all();
        let seeds = all.iter().map(|s| crate::recap::seed(s, s.plot.as_deref() == Some(HARVEST_PLOT))).collect();
        let ix = lock(&self.index);
        let (blooms, open_sprouts) = ix.bloom_days()?;
        let a = self.almanac();
        let gardener = match a.cloud_models() {
            Some(m) => format!("{} ({})", match a.provider.as_str() { "anthropic" => "Claude", "openai" => "ChatGPT", _ => "an online model" }, m.model),
            None => format!("Ollama on this Mac ({})", a.chat_model),
        };
        let r = self.root_status();
        let conn = |name: &str, connected: bool, hint: &str| crate::recap::Connection { name: name.into(), connected, hint: hint.into() };
        Ok(crate::recap::RecapData {
            seeds,
            blooms,
            open_sprouts,
            activity: ix.all_activity()?,
            work: ix.work_log()?,
            summaries: ix.summary_days()?,
            connections: vec![
                conn("Google Calendar", r.google, "Ties notes to the meeting they were written in"),
                conn("Jira", r.jira, "Shows issue status beside the keys in your notes"),
                conn("Confluence", r.confluence, "Previews the pages your notes point to"),
                conn("GitHub backup", !a.github_remote.trim().is_empty() && r.github_token, "Keeps a copy of your garden in a private repository"),
            ],
            gardener,
        })
    }

    pub fn root_status(&self) -> RootStatus {
        RootStatus {
            google: google::connected(),
            jira: secrets::has("jira_token"),
            confluence: secrets::has("confluence_token") || secrets::has("jira_token"),
            github_token: secrets::has("github_token"),
        }
    }

    // ------------------------------------------------------------ placement

    /// Where the soil says a seed belongs: 1:1s by person, recurring meetings
    /// by series, otherwise the first #bed chip in the body.
    /// A home for a seed from its soil alone, among the beds that exist: the
    /// bed earlier notes from the same recurring meeting went to, or a bed
    /// the seed names with a #chip. Never makes a new bed.
    /// The one bed every 1:1 goes in.
    pub fn one_on_one_bed(garden: &Garden) -> (String, String, BedMeta) {
        let meta = garden.bed_meta(crate::garden::ONE_ON_ONE_PLOT, crate::garden::ONE_ON_ONE_BED).unwrap_or(BedMeta {
            title: "1:1s".into(),
            kind: BedKind::OneOnOne,
            description: Some("Every 1:1 conversation, kept apart from your projects.".into()),
            person: None,
            recurring_id: None,
            ..Default::default()
        });
        (crate::garden::ONE_ON_ONE_PLOT.into(), crate::garden::ONE_ON_ONE_BED.into(), meta)
    }

    /// A 1:1, by its meeting or by how it reads.
    /// Whether a note may go into something you'd pass on (reports, talking
    /// points): never a 1:1, a note you marked private, or a draft.
    pub fn shareable(seed: &Seed) -> bool {
        !seed.private && !Self::is_one_on_one(seed) && seed.plot.as_deref() != Some(crate::garden::ONE_ON_ONE_PLOT) && !is_draft(seed)
    }

    pub fn is_one_on_one(seed: &Seed) -> bool {
        seed.soil.event.as_ref().is_some_and(|e| e.is_one_on_one) || crate::prep::looks_like_one_on_one(seed)
    }

    /// Once: moves 1:1s filed among your projects (or in a bed of their own)
    /// into the 1:1s bed. Each moved file is copied to a backup first.
    /// Returns how many moved.
    pub fn gather_one_on_ones(&self) -> Result<usize> {
        const DONE: &str = "gathered-one-on-ones";
        if lock(&self.index).prompt_day(DONE).is_some() {
            return Ok(0);
        }
        let (root, seeds, beds) = {
            let garden = lock(&self.garden);
            (garden.root.clone(), garden.all().0, self.beds_with_meta(&garden)?)
        };
        let per_person: std::collections::HashSet<(String, String)> =
            beds.iter().filter(|(p, _, m)| m.kind == BedKind::OneOnOne && p != crate::garden::ONE_ON_ONE_PLOT).map(|(p, b, _)| (p.clone(), b.clone())).collect();
        let moving: Vec<&Seed> = seeds
            .iter()
            .filter(|s| !s.composted && s.plot.as_deref() != Some(HARVEST_PLOT) && s.plot.as_deref() != Some(crate::garden::ONE_ON_ONE_PLOT))
            .filter(|s| Self::is_one_on_one(s) || matches!((&s.plot, &s.bed), (Some(p), Some(b)) if per_person.contains(&(p.clone(), b.clone()))))
            .collect();
        if !moving.is_empty() {
            let backup = crate::almanac::data_dir().join("backups").join(format!("before-1on1s-{}", chrono::Local::now().format("%Y%m%d-%H%M%S")));
            for s in &moving {
                let from = root.join(&s.path);
                let to = backup.join(&s.path);
                if let Some(dir) = to.parent() {
                    std::fs::create_dir_all(dir)?;
                }
                std::fs::copy(&from, &to)?;
            }
            {
                let garden = lock(&self.garden);
                let (p, b, meta) = Self::one_on_one_bed(&garden);
                if garden.bed_meta(&p, &b).is_none() {
                    garden.write_bed_meta(&p, &b, &meta)?;
                }
            }
            for s in &moving {
                self.move_seed(&s.id, Some(crate::garden::ONE_ON_ONE_PLOT.into()), Some(crate::garden::ONE_ON_ONE_BED.into()))?;
            }
        }
        lock(&self.index).set_prompt_day(DONE, &chrono::Local::now().format("%Y-%m-%d").to_string())?;
        Ok(moving.len())
    }

    pub fn place_by_soil(&self, garden: &Garden, seed: &Seed) -> Option<(String, String, BedMeta)> {
        if Self::is_one_on_one(seed) {
            return Some(Self::one_on_one_bed(garden));
        }
        let beds = self.beds_with_meta(garden).ok()?;
        if let Some(rid) = seed.soil.event.as_ref().and_then(|e| e.recurring_id.as_ref()) {
            if let Some(found) = beds.iter().find(|(_, _, m)| m.recurring_id.as_deref() == Some(rid)) {
                return Some(found.clone());
            }
            // Where earlier notes from this series ended up.
            let (all, _) = garden.all();
            let mut votes: HashMap<(String, String), usize> = HashMap::new();
            for s in all.iter().filter(|s| s.id != seed.id && s.soil.event.as_ref().and_then(|e| e.recurring_id.as_ref()) == Some(rid)) {
                if let (Some(p), Some(b)) = (&s.plot, &s.bed) {
                    *votes.entry((p.clone(), b.clone())).or_default() += 1;
                }
            }
            if let Some(((p, b), _)) = votes.into_iter().max_by_key(|(_, n)| *n) {
                if let Some(found) = beds.iter().find(|(bp, bb, _)| *bp == p && *bb == b) {
                    return Some(found.clone());
                }
            }
        }
        let wanted = text::bed_refs(&seed.body);
        beds.into_iter().find(|(_, b, _)| wanted.contains(b))
    }

    pub fn beds_with_meta(&self, garden: &Garden) -> Result<Vec<(String, String, BedMeta)>> {
        let mut out = vec![];
        if let Ok(plots) = std::fs::read_dir(garden.root.join("plots")) {
            for plot in plots.flatten().filter(|e| e.path().is_dir()) {
                let pname = plot.file_name().to_string_lossy().to_string();
                if let Ok(beds) = std::fs::read_dir(plot.path()) {
                    for bed in beds.flatten().filter(|e| e.path().is_dir()) {
                        let bname = bed.file_name().to_string_lossy().to_string();
                        if let Some(meta) = garden.bed_meta(&pname, &bname) {
                            out.push((pname.clone(), bname, meta));
                        }
                    }
                }
            }
        }
        Ok(out)
    }
}

/// Whether a seed grows on the farm: work, not records of it.
pub fn on_farm(s: &Seed, bed_kind: Option<&BedKind>) -> bool {
    if s.priority.as_deref() == Some("high") {
        return true;
    }
    let marked = |m: &str| s.markers.iter().any(|x| x == m || x.starts_with(&format!("{m}-")));
    let daily = s.title.len() == 10 && chrono::NaiveDate::parse_from_str(&s.title, "%Y-%m-%d").is_ok();
    !(marked("report") || marked("meeting") || marked("one-on-one") || daily || s.soil.event.is_some() || (s.kept && s.bed.is_none()) || (marked(crate::obsidian::MARKER) && s.bed.is_none()) || matches!(bed_kind, Some(BedKind::OneOnOne | BedKind::Meeting)))
}

/// `~/Notes` → the home folder's Notes.
pub(crate) fn expand_home(p: &str) -> String {
    match (p.strip_prefix("~/"), std::env::var("HOME")) {
        (Some(rest), Ok(home)) => format!("{home}/{rest}"),
        _ => p.to_string(),
    }
}

pub fn summarize(s: &Seed) -> SeedSummary {
    SeedSummary {
        id: s.id.clone(),
        title: s.title.clone(),
        created: s.created.clone(),
        updated: s.updated.clone(),
        plot: s.plot.clone(),
        bed: s.bed.clone(),
        markers: s.markers.clone(),
        // Lists and Today are often on a shared screen.
        snippet: if s.private { "🔒 Private: open it to read it.".into() } else { text::snippet(&s.body, 160) },
        open_sprouts: text::sprouts(&s.id, &s.title, None, &s.body).iter().filter(|p| !p.done).count(),
        priority: s.priority.clone(),
        next_due: text::sprouts(&s.id, &s.title, None, &s.body).into_iter().filter(|p| !p.done).filter_map(|p| p.due).min(),
        remind: s.remind.clone(),
        practice: s.practice,
        private: s.private,
    }
}

fn plot_title(slug: &str) -> String {
    match slug {
        "one-on-ones" => "1:1s".into(),
        other => text::titleize(other),
    }
}

fn plot_order(slug: &str) -> (u8, String) {
    let rank = match slug {
        "one-on-ones" => 0,
        "meetings" => 1,
        "projects" => 2,
        _ => 3,
    };
    (rank, slug.to_string())
}


pub fn date_label(iso: &str) -> String {
    chrono::NaiveDate::parse_from_str(iso, "%Y-%m-%d").map(|d| d.format("%b %-d, %Y").to_string()).unwrap_or_else(|_| iso.to_string())
}

/// Body -> (text before the first `## `, [(heading, section body)]).
fn split_sections(body: &str) -> (String, Vec<(String, String)>) {
    let mut intro = String::new();
    let mut sections: Vec<(String, String)> = vec![];
    let mut in_code = false;
    for line in body.lines() {
        if line.trim_start().starts_with("```") {
            in_code = !in_code;
        }
        if !in_code && line.starts_with("## ") {
            sections.push((line[3..].trim().to_string(), String::new()));
            continue;
        }
        match sections.last_mut() {
            Some((_, b)) => {
                b.push_str(line);
                b.push('\n');
            }
            None => {
                intro.push_str(line);
                intro.push('\n');
            }
        }
    }
    for (_, b) in sections.iter_mut() {
        *b = b.trim().to_string() + "\n";
    }
    (intro, sections)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn test_app() -> (tempfile::TempDir, App) {
        let dir = tempfile::tempdir().unwrap();
        let almanac = Almanac { garden_path: dir.path().join("garden").to_string_lossy().into(), ..Default::default() };
        let app = App::new(almanac, Index::in_memory().unwrap()).unwrap();
        (dir, app)
    }

    fn one_on_one() -> CalendarEvent {
        CalendarEvent {
            id: "e".into(),
            title: "Sarah / Me".into(),
            start: "2026-12-17T15:00:00Z".into(),
            end: "2026-12-17T15:30:00Z".into(),
            attendees: vec![Person { name: "Sarah Chen".into(), email: Some("sarah@x.com".into()), source: None }],
            recurring_id: Some("r1".into()),
            is_one_on_one: true,
            ..Default::default()
        }
    }

    #[tokio::test]
    async fn one_on_ones_share_a_bed_and_meetings_follow_their_series() {
        let (_d, app) = test_app();
        let first = app.create(false, Some(one_on_one()), None).await.unwrap();
        assert_eq!((first.plot.as_deref(), first.bed.as_deref()), (Some(crate::garden::ONE_ON_ONE_PLOT), Some(crate::garden::ONE_ON_ONE_BED)), "every 1:1 goes in the one 1:1s bed");
        assert!(app.people("sar").await.unwrap().iter().any(|p| p.name == "Sarah Chen"));
        // A team meeting isn't a 1:1: it follows wherever its series lives, and never makes a bed.
        let staff = CalendarEvent { title: "Platform staff".into(), is_one_on_one: false, recurring_id: Some("r2".into()), ..one_on_one() };
        let a = app.create(false, Some(staff.clone()), None).await.unwrap();
        assert_eq!(a.bed, None, "no bed is made for you");
        app.move_seed(&a.id, Some("topics".into()), Some("team".into())).unwrap();
        let c = app.new_topic(&a.id, "Hiring Plan", None).unwrap();
        assert_eq!((c.plot.as_deref(), c.bed.as_deref()), (Some("topics"), Some("hiring-plan")));
        assert!(app.beds().unwrap().iter().any(|b| b.title == "Hiring Plan"), "listed by its name");
        app.move_seed(&a.id, Some("topics".into()), Some("team".into())).unwrap();
        let b = app.create(false, Some(staff), None).await.unwrap();
        assert_eq!((b.plot.as_deref(), b.bed.as_deref()), (Some("topics"), Some("team")), "the next one follows the series");
        // Organizing and the farm leave the 1:1s bed alone.
        assert!(!app.plants().unwrap().0.iter().any(|p| p.id == first.id));
    }

    #[tokio::test]
    async fn organizing_moves_seeds_and_clears_empty_beds() {
        let (_d, app) = test_app();
        let a = app.create(false, None, None).await.unwrap();
        let b = app.create(false, None, None).await.unwrap();
        app.move_seed(&a.id, Some("1-1s".into()), Some("q1".into())).unwrap();
        app.move_seed(&b.id, Some("misc".into()), Some("stuff".into())).unwrap();
        let plan = OrganizePlan {
            strategy: Strategy::Para,
            groups: vec![PlanGroup { plot: "projects".into(), plot_title: "Projects".into(), bed: "migration".into(), title: "Migration".into(), covers: Some("Moving services to the new cluster".into()), seeds: vec![PlanSeed { id: a.id.clone(), title: String::new(), from: Some("1-1s/q1".into()) }] }],
            unsorted: vec![PlanSeed { id: b.id.clone(), title: String::new(), from: Some("misc/stuff".into()) }],
            moves: 2, beds_before: 2, beds_after: 1,
            one_on_ones: 0,
        };
        assert_eq!(app.apply_organize(&plan).unwrap(), 2);
        assert_eq!(app.load(&a.id).unwrap().bed.as_deref(), Some("migration"));
        assert_eq!(app.load(&b.id).unwrap().bed, None, "no fit: back to the seedbed");
        let tree = app.tree().unwrap();
        assert_eq!(tree.plots.iter().map(|p| p.slug.as_str()).collect::<Vec<_>>(), vec!["projects"], "old beds are cleared away");
        assert_eq!(tree.plots[0].beds[0].kind, BedKind::Project);
        assert_eq!(tree.plots[0].beds[0].description.as_deref(), Some("Moving services to the new cluster"), "what it's about, not its field's blurb");
    }

    #[tokio::test]
    async fn loose_threads_can_become_todos_or_be_let_go() {
        let (_d, app) = test_app();
        let s = app.create(false, None, None).await.unwrap();
        app.save_from_ui(Seed { body: "- idea: weekly demo day\n- f/u w/ Lena re: contract\n- 40 services\n".into(), ..s.clone() }).unwrap();
        // Quiet for three weeks.
        let old = (Utc::now() - chrono::Duration::days(21)).to_rfc3339();
        app.update(&s.id, |x| {
            x.updated = old.clone();
            x.created = old.clone();
            Ok(())
        })
        .unwrap();
        let threads = app.loose_threads().unwrap();
        assert_eq!(threads.iter().map(|t| t.kind).collect::<Vec<_>>(), vec![threads::ThreadKind::FollowUp, threads::ThreadKind::Idea]);
        app.resolve_thread(&threads[0], "todo", None).unwrap();
        app.resolve_thread(&threads[1], "snooze", None).unwrap();
        assert!(app.load(&s.id).unwrap().body.contains("- [ ] f/u w/ Lena re: contract"));
        assert!(app.loose_threads().unwrap().is_empty(), "dealt with, or snoozed for a week");
    }

    #[test]
    fn only_work_grows_on_the_farm() {
        let work = Seed { title: "Snowflake cost plan".into(), bed: Some("cost".into()), ..Default::default() };
        assert!(on_farm(&work, Some(&BedKind::Project)));
        let report = Seed { markers: vec!["report".into(), "report-weekly".into()], ..work.clone() };
        assert!(!on_farm(&report, None));
        assert!(!on_farm(&work, Some(&BedKind::OneOnOne)), "1:1 notes stay in their bed");
        assert!(!on_farm(&Seed { title: "2026-12-17".into(), ..Default::default() }, None), "daily notes");
        let important = Seed { priority: Some("high".into()), ..work.clone() };
        assert!(on_farm(&important, Some(&BedKind::Meeting)), "unless you marked it important");
    }

    #[test]
    fn imports_an_obsidian_vault_once() {
        let (_dir, app) = test_app();
        let vault = tempfile::tempdir().unwrap();
        let v = vault.path();
        std::fs::create_dir_all(v.join(".obsidian")).unwrap();
        std::fs::create_dir_all(v.join("Projects/assets")).unwrap();
        std::fs::write(v.join(".obsidian/workspace.md"), "ignore me").unwrap();
        std::fs::write(v.join("Projects/Cost plan.md"), "---\ntags: [cost]\n---\nSee [[Budget]].\n\n![[chart.png]]").unwrap();
        std::fs::write(v.join("Budget.md"), "Numbers #finance").unwrap();
        std::fs::write(v.join("Empty.md"), "").unwrap();
        std::fs::write(v.join("Projects/assets/chart.png"), b"png").unwrap();
        let r = app.import_obsidian(&v.to_string_lossy()).unwrap();
        assert_eq!((r.imported, r.skipped, r.attachments), (2, 1, 1));
        let seeds = lock(&app.index).seeds().unwrap();
        let plan = seeds.iter().find(|s| s.title == "Cost plan").unwrap();
        assert!(plan.plot.is_none(), "lands in the seedbed");
        assert!(plan.markers.contains(&"cost".to_string()) && plan.markers.contains(&"obsidian".to_string()));
        let body = app.load(&plan.id).unwrap().body;
        assert!(body.contains("[[Budget]]") && body.contains("](attachments/") && !body.contains("{{embed"), "{body}");
        // Again: nothing new.
        assert_eq!(app.import_obsidian(&v.to_string_lossy()).unwrap().imported, 0);
        assert!(app.import_obsidian("/no/such/folder").is_err());
    }

    #[test]
    fn attachments_stay_inside_the_garden() {
        let (_dir, app) = test_app();
        let rel = app.save_attachment("Whiteboard Photo.PNG", b"png").unwrap();
        assert!(rel.starts_with("attachments/") && rel.ends_with(".png") && rel.contains("whiteboard-photo"), "{rel}");
        assert_eq!(std::fs::read(app.attachment_path(&rel).unwrap()).unwrap(), b"png");
        assert!(app.attachment_path("attachments/../_farmers.toml").is_err());
        assert!(app.attachment_path("plots/x.md").is_err());
    }

    fn route(chunk: &str, action: &str, seed: Option<&str>, plot: Option<&str>, bed: Option<&str>) -> Route {
        Route {
            chunk: chunk.into(), formatted: format!("- {chunk}"), action: action.into(), seed_id: seed.map(Into::into), seed_title: None,
            title: "Dentist".into(), plot: plot.map(Into::into), bed: bed.map(Into::into), bed_title: Some("Health".into()), new_bed: true, reason: String::new(), candidates: vec![], parts: vec![],
        }
    }

    #[test]
    fn a_piece_comes_off_however_its_lines_are_spaced() {
        // Sorting joins a heading to its list; the note has a blank line between them.
        let body = "## To-dos\n\n- [ ] call Sam\n\n## Omni\n\n- BI layer\n- $60k\n\n## People\n\n- @Petr";
        let left = take_off(body, &[route("## Omni\n- BI layer\n- $60k", "new", None, Some("work"), Some("omni"))]);
        assert_eq!(left, "## To-dos\n\n- [ ] call Sam\n\n## People\n\n- @Petr\n");
    }

    #[tokio::test]
    async fn a_new_notes_pieces_land_where_you_agree() {
        let (_d, app) = test_app();
        let a = app.create(false, None, None).await.unwrap();
        app.save_from_ui(Seed { body: "- [ ] cutover".into(), ..a.clone() }).unwrap();
        let n = app.create(false, None, None).await.unwrap();
        app.save_from_ui(Seed { title: "Monday".into(), body: "token svc blocked\n\ncall dentist\n\nkeep this\n".into(), ..n.clone() }).unwrap();
        let touched = app
            .apply_routes(vec![route("token svc blocked", "append", Some(&a.id), None, None), route("call dentist", "new", None, Some("personal"), Some("health"))], &n.id)
            .unwrap();
        assert!(touched[0].body.contains("**From “Monday”"), "{}", touched[0].body);
        assert!(touched[0].body.ends_with("- token svc blocked\n"));
        assert_eq!((touched[1].plot.as_deref(), touched[1].bed.as_deref(), touched[1].title.as_str()), (Some("personal"), Some("health"), "Dentist"));
        assert_eq!(app.bed_title("personal/health"), "Health", "the new bed is planted");
        assert_eq!(app.load(&n.id).unwrap().body, "keep this\n", "planted pieces leave the note");
    }

    #[tokio::test]
    async fn a_note_sorted_whole_moves_and_one_emptied_is_gone() {
        let (_d, app) = test_app();
        let n = app.create(false, None, None).await.unwrap();
        app.save_from_ui(Seed { body: "call dentist\n".into(), ..n.clone() }).unwrap();
        let moved = app.apply_routes(vec![route("call dentist", "new", None, Some("personal"), Some("health"))], &n.id).unwrap();
        assert_eq!(moved[0].id, n.id, "the same note, moved");
        assert_eq!((moved[0].bed.as_deref(), moved[0].title.as_str(), moved[0].body.as_str()), (Some("health"), "Dentist", "- call dentist\n"));

        let a = app.create(false, None, None).await.unwrap();
        app.save_from_ui(Seed { body: "old".into(), ..a.clone() }).unwrap();
        let m = app.create(false, None, None).await.unwrap();
        app.save_from_ui(Seed { body: "token svc blocked\n\n".into(), ..m.clone() }).unwrap();
        app.apply_routes(vec![route("token svc blocked", "append", Some(&a.id), None, None)], &m.id).unwrap();
        assert!(app.load(&m.id).is_err(), "nothing left of it");
        assert!(app.load(&a.id).unwrap().body.contains("**From a new note"));
    }

    #[tokio::test]
    async fn the_old_scratchpad_becomes_a_note_once() {
        let (d, app) = test_app();
        let pad = app.almanac().garden_root().join(SCRATCHPAD);
        std::fs::write(&pad, "call w/ lena\n\nidea: demo day\n").unwrap();
        let s = app.move_scratchpad_into_a_note().unwrap().unwrap();
        assert_eq!((s.title.as_str(), s.bed.as_deref(), s.body.as_str()), ("Scratchpad", None, "call w/ lena\n\nidea: demo day\n"));
        assert!(!pad.exists());
        assert!(app.move_scratchpad_into_a_note().unwrap().is_none(), "only once");
        drop(d);
    }

    #[tokio::test]
    async fn grafting_merges_and_mulch_rests_until_you_write() {
        let (_d, app) = test_app();
        let a = app.create(false, None, None).await.unwrap();
        let b = app.create(false, None, None).await.unwrap();
        app.save_from_ui(Seed { title: "Migration".into(), title_from: Some(TITLE_YOURS.into()), body: "- [ ] cutover".into(), ..a.clone() }).unwrap();
        app.save_from_ui(Seed { title: "Token work".into(), title_from: Some(TITLE_YOURS.into()), body: "Blocked on [PLAT-9](jira:PLAT-9)".into(), ..b.clone() }).unwrap();

        let merged = app.graft(&b.id, &a.id).unwrap();
        assert!(merged.body.contains("## Token work\n\nBlocked on"), "{}", merged.body);
        assert_eq!(merged.soil.jira, vec!["PLAT-9"]);
        assert!(app.load(&b.id).unwrap().composted, "the grafted seed goes to compost");
        assert!(app.graft(&a.id, &a.id).is_err());

        app.set_mulched(&a.id, true).unwrap();
        let (plants, _, mulch) = app.plants().unwrap();
        assert!(plants.is_empty() && mulch.len() == 1, "mulched seeds leave the farm");
        let woke = app.save_from_ui(Seed { body: "- [ ] cutover\n- [ ] comms".into(), ..app.load(&a.id).unwrap() }).unwrap();
        assert!(!woke.mulched, "writing in it wakes it up");
    }

    #[tokio::test]
    async fn a_blank_note_is_not_marked_read() {
        let (_d, app) = test_app();
        app.almanac.write().unwrap().ollama_url = "http://127.0.0.1:9".into();
        let s = app.create(false, None, None).await.unwrap();
        crate::gardener::tend(&app, Some(&s.id)).await.unwrap();
        assert!(app.load(&s.id).unwrap().tended.is_none(), "its words may be on their way");
    }

    #[tokio::test]
    async fn private_notes_never_go_online() {
        let (_d, app) = test_app();
        let s = app.create(false, None, None).await.unwrap();
        let s = app.update(&s.id, |x| {
            x.title = "Chat with Robin".into();
            x.body = "- Robin is on a performance plan until March\n- Pay stays at $90k".into();
            x.private = true;
            Ok(())
        })
        .unwrap();
        assert!(!App::shareable(&s));
        // What lists and summaries read comes from the index, which has to know too.
        let listed = app.tree().unwrap().seedbed;
        assert!(listed.iter().all(|x| !x.snippet.contains("Robin")), "{listed:?}");
        assert!(app.summed_up("seedbed").unwrap().is_empty() && app.seeds_in("seedbed").unwrap().len() == 1);
        assert!(app.may_read(&s), "on this Mac, the Gardener can help with it");
        app.almanac.write().unwrap().provider = "anthropic".into();
        assert!(!app.may_read(&s) && app.readable_seeds().is_empty());
        let hide = crate::ollama::Hidden::of(&app.live_seeds(), false);
        let sent = hide.scrub("Today is Saturday.\n- Robin is on a performance pl\nFrom “Chat with Robin”: Pay stays at $90k\n- Ship the beta Monday");
        assert!(!sent.contains("Robin") && !sent.contains("90k"), "{sent}");
        assert!(sent.contains("Today is Saturday.") && sent.contains("Ship the beta Monday"));
        app.almanac.write().unwrap().provider = "compatible".into();
        app.almanac.write().unwrap().cloud.compatible_url = "http://localhost:1234/v1".into();
        assert!(app.may_read(&s));
    }

    #[tokio::test]
    async fn today_has_what_you_promised_in_a_one_on_one() {
        let (_d, app) = test_app();
        let s = app.create(false, None, None).await.unwrap();
        let soon = (chrono::Local::now() + chrono::Duration::days(1)).format("%Y-%m-%d");
        app.update(&s.id, |x| {
            x.title = "Nadia 1:1".into();
            x.plot = Some(crate::garden::ONE_ON_ONE_PLOT.into());
            x.bed = Some("one-on-ones".into());
            x.body = format!("- [ ] Write the one-pager [Wed](date:{soon})\n- [ ] Book a desk");
            Ok(())
        })
        .unwrap();
        let t = app.today().unwrap();
        assert_eq!((t.due.len(), t.open_count), (1, 1));
    }

    #[tokio::test]
    async fn titles_you_type_win_and_the_gardener_names_the_rest() {
        let (_d, app) = test_app();
        let s = app.create(false, None, None).await.unwrap();
        let ui = |title: &str, from: Option<&str>| Seed { title: title.into(), title_from: from.map(Into::into), body: "call the dentist".into(), ..s.clone() };

        // The editor's first line stands in until the Gardener names it.
        assert_eq!(app.save_from_ui(ui("call the dentist", None)).unwrap().title, "call the dentist");
        app.update(&s.id, |x| {
            x.title = "Dentist appointment".into();
            x.title_from = Some(TITLE_GARDENER.into());
            Ok(())
        })
        .unwrap();
        let saved = app.save_from_ui(ui("call the dentist", None)).unwrap();
        assert_eq!((saved.title.as_str(), saved.title_from.as_deref()), ("Dentist appointment", Some(TITLE_GARDENER)));

        // A template names its note; saving it again doesn't fall back to the first line.
        let t = app.create(false, None, None).await.unwrap();
        let t = app.save_from_ui(Seed { title: "Decision · Dec 19".into(), title_from: Some(TITLE_GARDENER.into()), body: "**Context**".into(), ..t }).unwrap();
        let t = app.save_from_ui(Seed { title: "Context".into(), title_from: None, ..t }).unwrap();
        assert_eq!(t.title, "Decision · Dec 19");

        // A 1:1 keeps who it's with, though the text never @mentions them.
        app.update(&t.id, |x| {
            x.soil.people = text::people("[@Nadia Brooks](person:nadia-brooks)");
            Ok(())
        })
        .unwrap();
        let t = app.save_from_ui(Seed { body: "We talked about the audit".into(), ..t }).unwrap();
        assert_eq!(t.soil.people.len(), 1);

        // A title you type replaces it and stays yours.
        let saved = app.save_from_ui(ui("Teeth", Some(TITLE_YOURS))).unwrap();
        assert_eq!((saved.title.as_str(), saved.title_from.as_deref()), ("Teeth", Some(TITLE_YOURS)));
        // Clearing it hands naming back.
        let saved = app.save_from_ui(ui("call the dentist", None)).unwrap();
        assert_eq!((saved.title.as_str(), saved.title_from), ("call the dentist", None));
    }

    #[tokio::test]
    async fn saving_keeps_gardener_fields_and_reads_soil() {
        let (_d, app) = test_app();
        let s = app.create(false, None, None).await.unwrap();
        app.update(&s.id, |x| {
            x.markers = vec!["hiring".into()];
            Ok(())
        })
        .unwrap();
        let mut from_ui = s.clone();
        from_ui.title = "Hiring".into();
        from_ui.body = "Talk to [@Diego](person:diego@x.com) about [OPS-7](jira:OPS-7)\n- [ ] post role\n".into();
        let saved = app.save_from_ui(from_ui).unwrap();
        assert_eq!(saved.markers, vec!["hiring"], "gardener's markers survive a UI save");
        assert_eq!(saved.soil.jira, vec!["OPS-7"]);
        assert_eq!(saved.soil.people[0].name, "Diego");
        assert!(saved.path.contains("-hiring-"), "file named after the title: {}", saved.path);

        app.toggle_sprout(&s.id, 1, true).unwrap();
        assert!(app.load(&s.id).unwrap().body.contains("- [x] post role"));
        assert_eq!(app.search("diego").unwrap().len(), 1);

        app.set_composted(&s.id, true).unwrap();
        assert_eq!(app.tree().unwrap().compost.len(), 1);
        assert!(app.search("diego").unwrap().is_empty());
    }

    #[tokio::test]
    async fn prunes_long_seeds_into_sections() {
        let (_d, app) = test_app();
        let s = app.create(false, None, None).await.unwrap();
        let mut ui = s.clone();
        ui.title = "Big brain dump".into();
        ui.body = "Intro line\n\n## Hiring\n\nhire people\n\n## Budget\n\n```\n## not a heading\n```\n".into();
        app.save_from_ui(ui).unwrap();
        let parts = app.prune_split(&s.id).unwrap();
        assert_eq!(parts.iter().map(|p| p.title.as_str()).collect::<Vec<_>>(), vec!["Hiring", "Budget"]);
        assert!(parts[1].body.contains("## not a heading"));
        let original = app.load(&s.id).unwrap();
        assert!(original.body.starts_with("Intro line"));
        assert_eq!(original.vines.len(), 2);
    }

    #[tokio::test]
    async fn clears_bloomed_sprouts() {
        let (_d, app) = test_app();
        let s = app.create(false, None, None).await.unwrap();
        let mut ui = s.clone();
        ui.body = "- [x] a\n- [ ] b\n- [x] c\n".into();
        app.save_from_ui(ui).unwrap();
        assert_eq!(app.prune_bloomed(&s.id).unwrap().body, "- [ ] b\n");
    }
}

/// What two notes have in common, in a few words: the tickets, people and
/// themes both mention, else that they're about much the same thing.
pub fn in_common(a: &Seed, b: &Seed) -> String {
    let mut out: Vec<String> = vec![];
    let jira: Vec<&String> = a.soil.jira.iter().filter(|k| b.soil.jira.contains(k)).collect();
    if !jira.is_empty() {
        out.push(format!("both cite {}", jira.iter().take(2).map(|k| k.as_str()).collect::<Vec<_>>().join(", ")));
    }
    let pa: Vec<String> = text::people(&a.body).into_iter().map(|p| p.name).collect();
    let people: Vec<String> = text::people(&b.body).into_iter().map(|p| p.name).filter(|n| pa.contains(n)).collect();
    if !people.is_empty() {
        let mut p = people;
        p.dedup();
        out.push(format!("both mention {}", p.iter().take(2).map(|n| n.split_whitespace().next().unwrap_or(n)).collect::<Vec<_>>().join(" & ")));
    }
    if out.len() < 2 {
        let ta = text::themes(&a.body);
        let themes: Vec<String> = text::themes(&b.body).into_iter().filter(|t| ta.contains(t)).collect();
        if !themes.is_empty() {
            out.push(format!("both about {}", themes.iter().take(2).map(|t| t.as_str()).collect::<Vec<_>>().join(" & ")));
        }
    }
    if out.is_empty() {
        "written about much the same thing".into()
    } else {
        out.truncate(2);
        out.join("; ")
    }
}

/// The marker on a seed that's still a draft.
pub const DRAFT: &str = "draft";

pub fn is_draft(s: &Seed) -> bool {
    s.markers.iter().any(|m| m == DRAFT)
}
