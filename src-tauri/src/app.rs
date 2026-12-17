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
use crate::{secrets, text};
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
    pub handle: OnceLock<AppHandle>,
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
                sync_state,
                sync_message: "No GitHub backup set up".into(),
                last_sync: None,
            }),
            http,
            tending: Default::default(),
            syncing: Default::default(),
            handle: OnceLock::new(),
        };
        app.reindex()?;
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
            self.reindex()?;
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
            None => Err(Error::msg("That seed isn't in the garden any more.")),
        }
    }

    pub fn visit(&self, id: &str) -> Result<Seed> {
        let seed = self.load(id)?;
        lock(&self.index).record_visit(id)?;
        Ok(seed)
    }

    fn store(&self, garden: &Garden, seed: &mut Seed) -> Result<()> {
        garden.write(seed)?;
        lock(&self.index).upsert(seed)
    }

    /// Writes a changed seed under the garden lock, starting from the file on disk.
    pub fn update(&self, id: &str, f: impl FnOnce(&mut Seed) -> Result<()>) -> Result<Seed> {
        let garden = lock(&self.garden);
        let path = lock(&self.index).path_of(id)?.ok_or_else(|| Error::msg("That seed isn't in the garden any more."))?;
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
        self.update(&incoming.id, |seed| {
            seed.title = incoming.title.trim().to_string();
            seed.body = incoming.body.clone();
            seed.soil.event = incoming.soil.event.clone();
            seed.soil.jira = text::jira_keys(&seed.body);
            seed.soil.people = text::people(&seed.body);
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
                garden.write_bed_meta(p, b, &BedMeta { title: text::titleize(b), kind: BedKind::Topic, description: None, person: None, recurring_id: None })?;
            }
        }
        Ok(seed)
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
            s.body = text::set_sprout(&s.body, line, done).ok_or_else(|| Error::msg("That sprout has moved. Open the seed and try again."))?;
            s.updated = now();
            Ok(())
        })?;
        Ok(())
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
            } else {
                tree.seedbed.push(summary);
            }
        }
        tree.plots.sort_by_key(|p| plot_order(&p.slug));
        for p in &mut tree.plots {
            p.beds.sort_by(|a, b| a.title.to_lowercase().cmp(&b.title.to_lowercase()));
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

    pub fn plants(&self) -> Result<(Vec<Plant>, Vec<Nudge>)> {
        let seeds = lock(&self.index).seeds()?;
        let (visits, snoozed) = {
            let ix = lock(&self.index);
            (ix.visits()?, ix.snoozed()?)
        };
        let now = Utc::now();
        let titles: HashMap<&str, &str> = seeds.iter().map(|s| (s.id.as_str(), s.title.as_str())).collect();
        let mut plants = vec![];
        let mut nudges = vec![];
        let garden = lock(&self.garden);
        for s in seeds.iter().filter(|s| !s.composted && s.plot.as_deref() != Some(HARVEST_PLOT) && !s.body.trim().is_empty()) {
            let plant = health::assess(s, visits.get(&s.id).map(String::as_str), now);
            if !snoozed.contains(&s.id) && !matches!(plant.condition, health::Condition::Thriving | health::Condition::Dormant) {
                // Only duplicates need the file (for vines); read it just then.
                let other = if s.markers.iter().any(|m| m == health::DUPLICATE_MARKER) {
                    garden.read(&s.path).ok().and_then(|full| full.vines.first().cloned())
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
        Ok((plants, nudges))
    }

    pub fn snooze(&self, id: &str, days: i64) -> Result<()> {
        lock(&self.index).snooze(id, days)
    }

    pub fn search(&self, q: &str) -> Result<Vec<SearchHit>> {
        lock(&self.index).search(q, 30)
    }

    pub fn sprouts(&self, include_done: bool) -> Result<Vec<Sprout>> {
        lock(&self.index).sprouts(include_done)
    }

    pub fn vines(&self, id: &str) -> Result<Vec<Vine>> {
        lock(&self.index).similar(id, 6, 0.55)
    }

    // ------------------------------------------------------------ pruning

    /// Splits a seed into one new seed per `## ` section, in the same bed,
    /// each linked back by a vine. The original keeps only its intro.
    pub fn prune_split(&self, id: &str) -> Result<Vec<Seed>> {
        let original = self.load(id)?;
        let (intro, sections) = split_sections(&original.body);
        if sections.len() < 2 {
            crate::bail!("This seed has fewer than two ## sections to split.");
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
        let client_id = self.almanac().google_client_id;
        let mut st = self.google.lock().await;
        let events = google::todays_events(&self.http, &client_id, &mut st).await?;
        drop(st);
        let people: Vec<Person> = events.iter().flat_map(|e| e.attendees.clone()).collect();
        lock(&self.index).remember_people(&people)?;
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
        let mut found = lock(&self.index).people(query, 8)?;
        if query.chars().count() >= 2 && found.len() < 8 {
            if let Some(creds) = self.atlassian_creds(false) {
                if let Ok(more) = atlassian::search_users(&self.http, &creds, query).await {
                    lock(&self.index).remember_people(&more)?;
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
    pub fn place_by_soil(&self, garden: &Garden, seed: &Seed) -> Option<(String, String, BedMeta)> {
        if let Some(e) = &seed.soil.event {
            if e.is_one_on_one {
                if let Some(other) = e.attendees.first() {
                    let bed = text::slugify(&other.name);
                    if !bed.is_empty() {
                        let meta = BedMeta {
                            title: format!("1:1 · {}", other.name),
                            kind: BedKind::OneOnOne,
                            description: Some(format!("Notes from 1:1s with {}.", other.name)),
                            person: Some(other.clone()),
                            recurring_id: e.recurring_id.clone(),
                        };
                        return Some(("one-on-ones".into(), bed, meta));
                    }
                }
            }
            if let Some(rid) = &e.recurring_id {
                // Follow an existing bed for this series if one exists.
                if let Ok(beds) = self.beds_with_meta(garden) {
                    if let Some((plot, slug, meta)) = beds.into_iter().find(|(_, _, m)| m.recurring_id.as_deref() == Some(rid)) {
                        return Some((plot, slug, meta));
                    }
                }
                let title = clean_meeting_title(&e.title);
                let bed = text::slugify(&title);
                if !bed.is_empty() {
                    let meta = BedMeta {
                        title,
                        kind: BedKind::Meeting,
                        description: Some(format!("Notes from the recurring “{}” meeting.", e.title)),
                        person: None,
                        recurring_id: Some(rid.clone()),
                    };
                    return Some(("meetings".into(), bed, meta));
                }
            }
        }
        let bed = text::bed_refs(&seed.body).into_iter().next()?;
        let plot = self
            .beds_with_meta(garden)
            .ok()
            .and_then(|b| b.into_iter().find(|(_, s, _)| *s == bed).map(|(p, _, _)| p))
            .unwrap_or_else(|| "topics".into());
        let meta = garden.bed_meta(&plot, &bed).unwrap_or(BedMeta {
            title: text::titleize(&bed),
            kind: BedKind::Topic,
            description: None,
            person: None,
            recurring_id: None,
        });
        Some((plot, bed, meta))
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

pub fn summarize(s: &Seed) -> SeedSummary {
    SeedSummary {
        id: s.id.clone(),
        title: s.title.clone(),
        created: s.created.clone(),
        updated: s.updated.clone(),
        plot: s.plot.clone(),
        bed: s.bed.clone(),
        markers: s.markers.clone(),
        snippet: text::snippet(&s.body, 160),
        open_sprouts: text::sprouts(&s.id, &s.title, None, &s.body).iter().filter(|p| !p.done).count(),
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

/// "Weekly Platform Sync (Zoom)" -> "Weekly Platform Sync".
fn clean_meeting_title(t: &str) -> String {
    let mut s = t.to_string();
    if let Some(i) = s.find(" (") {
        s.truncate(i);
    }
    s.trim().to_string()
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
    async fn one_on_one_notes_land_in_the_persons_bed() {
        let (_d, app) = test_app();
        let s = app.create(false, Some(one_on_one()), None).await.unwrap();
        assert_eq!(s.plot.as_deref(), Some("one-on-ones"));
        assert_eq!(s.bed.as_deref(), Some("sarah-chen"));
        let tree = app.tree().unwrap();
        assert_eq!(tree.plots[0].title, "1:1s");
        assert_eq!(tree.plots[0].beds[0].title, "1:1 · Sarah Chen");
        assert_eq!(tree.plots[0].beds[0].kind, BedKind::OneOnOne);
        assert!(app.people("sar").await.unwrap().iter().any(|p| p.name == "Sarah Chen"));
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
