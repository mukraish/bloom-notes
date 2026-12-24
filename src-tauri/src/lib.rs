//! Bloom Notes desktop app.

mod almanac;
mod updates;
mod attention;
mod app;
mod error;
mod garden;
mod gardener;
mod strategy;
mod farmers;
mod workflows;
mod organize;
mod connections;
mod practice;
mod keep;
mod previews;
mod obsidian;
mod people;
mod sensitive;
mod share;
mod reminders;
mod mcp;
mod threads;
mod health;
mod index;
mod model;
mod fields;
mod links;
use tauri_plugin_window_state::{AppHandleExt, StateFlags};
mod cite;
#[cfg(test)]
mod compare;
mod cloud;
mod automations;
mod day;
mod prep;
mod recall;
mod convo;
mod inbox;
mod quality;
mod vines;
mod agile;
mod ideas;
mod listen;
mod directory;
mod summary;
mod fill;
mod recap;
mod rhythm;
mod images;
mod nearby;
mod ollama;
mod persona;
mod roots;
mod sealed;
mod choices;
mod cleanup;
mod lock;
mod secrets;
mod sync;
mod text;

use crate::almanac::Almanac;
use crate::app::App;
use crate::error::Result;
use crate::health::{Nudge, Plant};
use crate::model::*;
use serde::Serialize;
use std::sync::Arc;
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::TrayIconBuilder;
use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};
use tauri_plugin_notification::NotificationExt;

type S<'a> = State<'a, Arc<App>>;

// ------------------------------------------------------------------ commands

#[tauri::command]
fn get_almanac(app: S) -> Almanac {
    app.almanac()
}

#[tauri::command]
fn save_almanac(app: S, handle: AppHandle, mut almanac: Almanac) -> Result<Almanac> {
    let old_shortcut = app.almanac().quick_capture_shortcut;
    // Automations change only through their own commands, so a page holding an
    // older copy of the Almanac can't undo them.
    almanac.automations = app.almanac().automations;
    let saved = app.save_almanac(almanac)?;
    allow_attachments(&handle, &saved);
    if saved.quick_capture_shortcut != old_shortcut {
        let gs = handle.global_shortcut();
        let _ = gs.unregister(old_shortcut.as_str());
        register_quick_capture(&handle, &saved.quick_capture_shortcut);
    }
    Ok(saved)
}

#[tauri::command]
fn garden_tree(app: S) -> Result<GardenTree> {
    app.tree()
}

#[tauri::command]
fn load_seed(app: S, id: String) -> Result<Seed> {
    if app.load(&id).is_ok_and(|s| app.locked(&s)) {
        crate::bail!("{}", lock::LOCKED);
    }
    app.visit(&id)
}

/// Touch ID, then private notes and 1:1s open for a while.
#[tauri::command]
async fn unlock_private(app: S<'_>) -> Result<bool> {
    app.unlock().await
}

#[tauri::command]
fn lock_private(app: S) {
    app.lock_now();
}

/// What search shows of a note that's locked: its title, not its words.
fn hide_locked(app: &App, mut hits: Vec<SearchHit>) -> Vec<SearchHit> {
    for h in &mut hits {
        if app.load(&h.id).is_ok_and(|s| app.locked(&s)) {
            h.snippet = lock::LOCKED.into();
        }
    }
    hits
}

#[tauri::command]
async fn create_seed(app: S<'_>, attach_context: bool, event: Option<CalendarEvent>, bed: Option<BedRef>) -> Result<Seed> {
    app.create(attach_context, event, bed).await
}

#[tauri::command]
fn save_seed(app: S, seed: Seed) -> Result<Seed> {
    // Writing in one keeps them open.
    let _ = app.locked(&seed);
    app.save_from_ui(seed)
}

#[tauri::command]
fn compost_seed(app: S, id: String) -> Result<()> {
    app.set_composted(&id, true)
}

#[tauri::command]
fn restore_seed(app: S, id: String) -> Result<()> {
    app.set_composted(&id, false)
}

#[tauri::command]
fn move_seed(app: S, id: String, plot: Option<String>, bed: Option<String>) -> Result<Seed> {
    app.move_seed(&id, plot, bed)
}

/// A new topic, named by you, with this note in it.
#[tauri::command]
fn new_topic(app: S, id: String, title: String, area: Option<String>) -> Result<Seed> {
    let s = app.new_topic(&id, &title, area)?;
    app.emit("garden-changed");
    Ok(s)
}

#[tauri::command]
fn topic_areas(app: S) -> Vec<(String, String)> {
    app.topic_areas()
}

#[tauri::command]
fn list_beds(app: S) -> Result<Vec<BedRef>> {
    app.beds()
}

#[tauri::command]
fn forage(app: S, query: String) -> Result<Vec<SearchHit>> {
    Ok(hide_locked(&app, app.search(&query)?))
}

#[tauri::command]
fn vines_for(app: S, id: String) -> Result<Vec<model::VineLink>> {
    app.vines(&id)
}

#[tauri::command]
fn list_sprouts(app: S, include_done: bool, done_since: Option<String>) -> Result<Vec<Sprout>> {
    app.sprouts(include_done, done_since.as_deref())
}

#[tauri::command]
fn toggle_sprout(app: S, seed_id: String, line: usize, done: bool) -> Result<()> {
    app.toggle_sprout(&seed_id, line, done)
}

#[tauri::command]
fn accept_suggested_sprout(app: S, id: String, index: usize) -> Result<Seed> {
    app.accept_suggested_sprout(&id, index)
}

#[derive(Serialize)]
struct GardenView {
    plants: Vec<Plant>,
    nudges: Vec<Nudge>,
    /// Seeds resting under mulch, off the farm.
    mulch: Vec<Plant>,
    /// How many active seeds the garden holds comfortably.
    capacity: usize,
    /// Past capacity: the quietest seeds to mulch first.
    mulch_suggestions: Vec<String>,
    /// The strategy's fields: where each sits on the farm and how many beds it holds.
    fields: Vec<strategy::Bucket>,
    /// Seeds in resting fields (Parked, Archive): they don't crowd the farm.
    resting: usize,
}

#[tauri::command]
fn garden_view(app: S) -> Result<GardenView> {
    let (plants, nudges, mulch) = app.farm()?;
    let fields = app.almanac().strategy.guide().buckets;
    // A full Parked is fine; only the fields you work in can be overcrowded.
    let rests = |p: &Plant| p.plot.as_deref().is_some_and(|plot| fields.iter().any(|b| b.rests && b.slug == plot));
    let active: Vec<Plant> = plants.iter().filter(|p| !rests(p)).cloned().collect();
    let resting = plants.len() - active.len();
    let mulch_suggestions = health::mulch_suggestions(&active);
    let capacity = health::capacity(&active);
    Ok(GardenView { plants, nudges, mulch, capacity, mulch_suggestions, fields, resting })
}

#[tauri::command]
async fn ask_garden(app: S<'_>, question: String) -> Result<Answer> {
    gardener::ask(&app, &question).await
}

#[tauri::command]
fn workflows(app: S) -> Result<workflows::Workflows> {
    workflows::workflows(&app)
}

#[tauri::command]
async fn write_report(app: S<'_>, kind: String, scope: workflows::Scope) -> Result<Seed> {
    workflows::report(&app, &kind, scope).await
}

#[tauri::command]
async fn note_tool(app: S<'_>, seed_id: String, tool: String, focus: Option<String>) -> Result<workflows::ToolResult> {
    workflows::note_tool(&app, &seed_id, &tool, focus.as_deref()).await
}

#[tauri::command]
fn thorns(app: S) -> Result<Vec<threads::Thread>> {
    app.thorns()
}

#[tauri::command]
fn today(app: S) -> Result<Today> {
    app.today()
}

#[tauri::command]
fn farmers(app: S) -> Result<Farmers> {
    app.farmers()
}

#[tauri::command]
fn farmer(app: S, id: String) -> Result<FarmerPage> {
    app.farmer(&id)
}

#[tauri::command]
fn find_farmers(app: S, query: String) -> Result<Vec<FarmerSummary>> {
    app.find_farmers(&query)
}

#[tauri::command]
fn save_farmer(app: S, farmer: farmers::Farmer) -> Result<()> {
    app.save_farmer(farmer)
}

#[tauri::command]
fn merge_farmers(app: S, from: String, into: String) -> Result<()> {
    app.merge_farmers(&from, &into)
}

#[tauri::command]
fn distinct_farmers(app: S, a: String, b: String) -> Result<()> {
    app.distinct_farmers(&a, &b)
}

#[tauri::command]
fn remove_farmer(app: S, id: String) -> Result<()> {
    app.remove_farmer(&id)
}

#[tauri::command]
fn themes(app: S) -> Result<Vec<ThemeSummary>> {
    app.themes()
}

#[tauri::command]
fn theme(app: S, slug: String) -> Result<ThemePage> {
    app.theme(&slug)
}

/// Your own templates, from `_templates/` in the garden.
#[tauri::command]
fn templates(app: S) -> Vec<garden::UserTemplate> {
    app.garden.lock().map(|g| g.templates()).unwrap_or_default()
}

/// Every note-taking strategy, with its tutorial.
#[tauri::command]
fn strategies() -> Vec<strategy::StrategyGuide> {
    strategy::Strategy::ALL.iter().map(|s| s.guide()).collect()
}

/// Starts organizing in the background; watch it with `organize_status`.
#[tauri::command]
fn start_organize(app: S, handle: AppHandle) -> Result<organize::OrganizeJob> {
    let a = app.almanac();
    if !app.organize.begin(a.model(almanac::Task::Organize), a.strategy.guide().name) {
        crate::bail!("Organize is already running.");
    }
    let snapshot = app.organize.snapshot();
    let app = app.inner().clone();
    tauri::async_runtime::spawn(async move {
        let result = gardener::plan_organize(&app).await.map_err(|e| e.to_string());
        let summary = match &result {
            Ok(p) => Some(format!("{} notes into {} topics · {} would move. Open Settings to look it over.", p.groups.iter().map(|g| g.seeds.len()).sum::<usize>() + p.unsorted.len(), p.beds_after, p.moves)),
            Err(_) if app.organize.cancelled() => None,
            Err(e) => Some(format!("It stopped: {e}")),
        };
        let ok = result.is_ok();
        app.organize.finish(result);
        app.emit("organize-progress");
        app.emit("organize-done");
        if let Some(body) = summary {
            let title = if ok { "Your organize plan is ready 🧭" } else { "Organize didn't finish" };
            let _ = handle.notification().builder().title(title).body(body).show();
        }
    });
    Ok(snapshot)
}

/// Labels every plant that needs one, in the background.
#[tauri::command]
fn label_plants(app: S) {
    let app = app.inner().clone();
    tauri::async_runtime::spawn(async move {
        gardener::refresh_labels(&app, 500).await;
    });
}

#[tauri::command]
fn connection_info(app: S, a: String, b: String) -> Result<ConnectionInfo> {
    app.connection_info(&a, &b)
}

#[tauri::command]
fn save_connection(app: S, connection: connections::Connection) -> Result<()> {
    app.save_connection(connection)
}

/// The Vines page: every connection, and what looks missing.
#[tauri::command]
async fn all_vines(app: S<'_>) -> Result<vines::VinesPage> {
    vines::page(&app)
}

#[tauri::command]
fn save_connections(app: S, connections: Vec<connections::Connection>) -> Result<()> {
    app.save_connections(connections)
}

#[tauri::command]
async fn draft_vine(app: S<'_>, a: String, b: String) -> Result<vines::Draft> {
    vines::draft(&app, &a, &b).await
}

/// Talking points for a standup, retro, planning…
#[tauri::command]
async fn talking_points(app: S<'_>, kind: String, scope: workflows::Scope) -> Result<workflows::ToolResult> {
    agile::talking_points(&app, &kind, scope).await
}

#[tauri::command]
fn ideas_list(app: S) -> Result<Vec<ideas::Idea>> {
    ideas::list(&app)
}

#[tauri::command]
async fn ideas_think(app: S<'_>, kind: String, scope: workflows::Scope, about: String, hint: String) -> Result<usize> {
    ideas::think(&app, &kind, scope, &about, &hint).await
}

#[tauri::command]
fn idea_decide(app: S, id: i64, state: String) -> Result<()> {
    ideas::decide(&app, id, &state)
}

#[tauri::command]
async fn idea_plant(app: S<'_>, id: i64) -> Result<Seed> {
    ideas::plant(&app, id).await
}

// Transcribing: see listen.rs.

#[tauri::command]
fn listen_status(app: S) -> Option<listen::Status> {
    listen::status(&app)
}

#[tauri::command]
async fn listen_start(app: S<'_>, id: String) -> Result<()> {
    listen::start(app.inner().clone(), &id)
}

#[tauri::command]
fn listen_stop(app: S) {
    listen::stop(&app)
}

#[tauri::command]
async fn listen_retry(app: S<'_>) -> Result<()> {
    listen::retry(&app).await;
    Ok(())
}

#[tauri::command]
fn listen_discard(app: S) {
    listen::discard(&app)
}

#[tauri::command]
fn listen_decide(app: S, item: u64, state: String) {
    listen::decide(&app, item, &state)
}

/// The note a meeting's outcomes should go in.
#[tauri::command]
async fn listen_note(app: S<'_>, open: Option<String>) -> Result<Seed> {
    listen::note_for(&app, open.as_deref()).await
}

#[tauri::command]
fn listen_outcome(app: S, id: String) -> Result<Option<listen::Outcome>> {
    listen::outcome(&app, &id)
}

#[tauri::command]
fn listen_outcome_done(app: S, id: i64) -> Result<()> {
    listen::outcome_done(&app, id)
}

// Who's who: see directory.rs.

#[tauri::command]
async fn directory_pasted(app: S<'_>, text: String) -> Result<Vec<directory::Row>> {
    directory::pasted(&app, &text).await
}

#[tauri::command]
async fn directory_slack(app: S<'_>) -> Result<Vec<directory::Row>> {
    directory::from_slack(&app).await
}

/// Signs in to Google for the directory if needed, then reads it.
#[tauri::command]
async fn directory_google(app: S<'_>, handle: AppHandle) -> Result<Vec<directory::Row>> {
    use tauri_plugin_opener::OpenerExt;
    if !secrets::has("google_directory_token") {
        roots::google::connect_directory(&app.http, &app.almanac().google_client_id, |url| {
            handle.opener().open_url(url, None::<&str>).map_err(|e| error::Error::msg(format!("Couldn't open your browser: {e}")))
        })
        .await?;
    }
    directory::from_google(&app).await
}

#[tauri::command]
fn directory_apply(app: S, entries: Vec<directory::Entry>) -> Result<usize> {
    let n = directory::apply(&app, entries)?;
    // The people you just brought in are referred to where your notes name them.
    people::refer_to_known(&app)?;
    Ok(n)
}

#[tauri::command]
fn directory_ready() -> std::collections::BTreeMap<String, bool> {
    [("slack", "slack_token"), ("google", "google_directory_token"), ("google_app", "google_client_secret")].into_iter().map(|(k, s)| (k.to_string(), secrets::has(s))).collect()
}

#[tauri::command]
async fn who_to_ask(app: S<'_>, question: String) -> Result<Vec<directory::Asked>> {
    Ok(directory::who_to_ask(&app, &question))
}

#[derive(serde::Serialize)]
struct TitleEntry {
    id: String,
    title: String,
    place: String,
    updated: String,
}

/// Every note's title, newest first, for the quick switcher and [[ links.
#[tauri::command]
fn note_titles(app: S) -> Vec<TitleEntry> {
    let mut v: Vec<TitleEntry> = app
        .live_seeds()
        .into_iter()
        .filter(|s| !s.title.trim().is_empty())
        .map(|s| TitleEntry { place: s.bed.clone().map(|b| b.replace('-', " ")).unwrap_or_else(|| "Unsorted".into()), id: s.id, title: s.title, updated: s.updated })
        .collect();
    v.sort_by(|a, b| b.updated.cmp(&a.updated));
    v
}

#[tauri::command]
fn field_info(app: S, plot: String) -> Result<fields::FieldInfo> {
    fields::field_info(&app, &plot)
}

#[tauri::command]
fn backlinks(app: S, id: String) -> Result<links::Backlinks> {
    app.backlinks(&id)
}

#[tauri::command]
fn link_mention(app: S, from: String, to: String) -> Result<Seed> {
    app.link_mention(&from, &to)
}

#[tauri::command]
async fn open_titled(app: S<'_>, title: String) -> Result<Seed> {
    app.open_titled(&title, None).await
}

#[tauri::command]
async fn daily_note(app: S<'_>) -> Result<Seed> {
    app.daily_note().await
}

#[tauri::command]
async fn ollama_models(app: S<'_>, url: Option<String>) -> Result<Vec<ollama::ModelInfo>> {
    let base = url.filter(|u| !u.trim().is_empty()).unwrap_or_else(|| app.almanac().ollama_url);
    ollama::Ollama::new(app.http.clone(), &base).model_infos().await
}

/// Every Ollama on your network, this Mac's included. Only when you ask.
#[tauri::command]
async fn find_ollama(app: S<'_>) -> Result<Vec<nearby::Found>> {
    Ok(nearby::find(&app.http).await)
}

/// The models an online provider offers this account. `key` tries a key
/// before it's saved; otherwise the Keychain's is used.
#[tauri::command]
async fn cloud_models(app: S<'_>, provider: String, url: Option<String>, key: Option<String>) -> Result<Vec<cloud::CloudModel>> {
    let url = url.unwrap_or_else(|| app.almanac().cloud.compatible_url);
    let Some(c) = cloud::Cloud::for_provider(&provider, &url, key) else { crate::bail!("unknown provider {provider}") };
    c.models(&app.http).await
}

/// Which online providers have a key in the Keychain.
/// The morning brief: yesterday, this week, today's meetings, what's due.
#[tauri::command]
async fn day_brief(app: S<'_>) -> Result<day::DayBrief> {
    let b = day::brief(&app).await?;
    app.index.lock().unwrap_or_else(|p| p.into_inner()).log_prompt("morning", "opened")?;
    Ok(b)
}

/// What you did on a day (today by default), for the wrap-up.
#[tauri::command]
async fn day_review(app: S<'_>, day: Option<String>) -> Result<day::DayReview> {
    let r = day::review(&app, day).await?;
    app.index.lock().unwrap_or_else(|p| p.into_inner()).log_prompt("wrapup", "opened")?;
    Ok(r)
}

#[tauri::command]
async fn save_wrapup(app: S<'_>, day: String, body: String) -> Result<Seed> {
    day::save_wrapup(&app, &day, &body).await
}

#[tauri::command]
fn reschedule_sprout(app: S, seed_id: String, line: usize, date: String) -> Result<Seed> {
    day::reschedule_sprout(&app, &seed_id, line, &date)
}

/// What kind of note this is (1:1, meeting, project, note), which decides what's suggested for it.
#[tauri::command]
fn note_context(app: S, id: String) -> Result<prep::NoteContext> {
    Ok(prep::context(&app, &app.load(&id)?))
}

/// Meetings around now (a week back, a week ahead), to link a note to one.
#[tauri::command]
async fn meetings_around(app: S<'_>, back: Option<i64>, ahead: Option<i64>) -> Result<Vec<model::CalendarEvent>> {
    app.meetings_around(back.unwrap_or(7).clamp(0, 60), ahead.unwrap_or(7).clamp(0, 60)).await
}

/// What your other notes say about who and what you just wrote about.
#[tauri::command]
async fn recall(app: S<'_>, id: String, recent: String, skip: Option<Vec<String>>) -> Result<Vec<recall::RecallCard>> {
    recall::recall(&app, &id, &recent, &skip.unwrap_or_default()).await
}

/// Spelling, grammar and punctuation fixed, for you to review.
#[tauri::command]
async fn converse(app: S<'_>, id: Option<String>, about: Option<convo::About>, question: String) -> Result<convo::Conversation> {
    convo::converse(&app, id.as_deref(), about, &question).await
}

#[tauri::command]
fn conversations(app: S, note: Option<String>) -> Result<Vec<convo::ConversationSummary>> {
    convo::list(&app, note.as_deref())
}

#[tauri::command]
fn conversation(app: S, id: String) -> Result<convo::Conversation> {
    convo::load(&app, &id)
}

#[tauri::command]
fn update_conversation(app: S, id: String, title: Option<String>, pinned: Option<bool>) -> Result<convo::Conversation> {
    convo::update(&app, &id, title, pinned)
}

#[tauri::command]
fn delete_conversation(app: S, id: String) -> Result<()> {
    convo::delete(&app, &id)
}

#[tauri::command]
fn discard_if_empty(app: S, id: String) -> Result<bool> {
    let gone = app.discard_if_empty(&id)?;
    if gone {
        app.emit("garden-changed");
    }
    Ok(gone)
}

#[tauri::command]
fn set_draft(app: S, id: String, draft: bool) -> Result<Seed> {
    let s = app.set_draft(&id, draft)?;
    app.emit("garden-changed");
    Ok(s)
}

#[tauri::command]
async fn suggest_fill(app: S<'_>, id: String, template: String, blanks: Vec<fill::Blank>) -> Result<Vec<fill::Suggestion>> {
    fill::suggest(&app, &id, &template, &blanks).await
}

#[tauri::command]
fn inbox(app: S) -> Result<inbox::Inbox> {
    inbox::inbox(&app)
}

#[tauri::command]
fn dismiss_outcome(app: S, id: i64) -> Result<()> {
    app.index.lock().unwrap_or_else(|p| p.into_inner()).dismiss_outcome(id)
}

/// Says no to a weed (by its key), so it doesn't come back.
#[tauri::command]
fn dismiss_weed(app: S, key: String) -> Result<()> {
    app.index.lock().unwrap_or_else(|p| p.into_inner()).dismiss(&key)
}

#[tauri::command]
fn dismiss_suggested_sprout(app: S, id: String, index: usize) -> Result<Seed> {
    app.dismiss_suggested_sprout(&id, index)
}

#[tauri::command]
async fn clean_up(app: S<'_>, markdown: String, answers: Option<Vec<cleanup::Answer>>) -> Result<cleanup::CleanedUp> {
    cleanup::clean_up(&app, &markdown, &answers.unwrap_or_default()).await
}

#[tauri::command]
async fn tidy_questions(app: S<'_>, markdown: String) -> Result<Vec<cleanup::Ask>> {
    cleanup::questions(&app, &markdown).await
}

/// A new 1:1 note with someone, filled in from your notes about them.
#[tauri::command]
async fn prepare_one_on_one(app: S<'_>, farmer: String) -> Result<Seed> {
    prep::new_one_on_one(&app, &farmer).await
}

/// Everything Bloom does on its own, with each one's schedule.
#[tauri::command]
fn automations(app: S) -> Result<Vec<automations::AutomationView>> {
    automations::list(&app)
}

/// Saves one automation's switch and schedule ("new" adds a report); returns them all.
#[tauri::command]
fn set_automation(app: S, handle: AppHandle, id: String, setting: automations::AutoSetting) -> Result<Vec<automations::AutomationView>> {
    automations::save(&app, &id, setting)?;
    let _ = handle.emit("almanac-changed", ());
    automations::list(&app)
}

#[tauri::command]
fn remove_automation(app: S, id: String) -> Result<Vec<automations::AutomationView>> {
    automations::remove(&app, &id)?;
    automations::list(&app)
}

/// Runs one now; returns what it said (or that it's done).
#[tauri::command]
async fn run_automation(app: S<'_>, id: String) -> Result<String> {
    Ok(match automations::run(&app, &id).await? {
        Some(o) => format!("{} {}", o.title, o.body),
        None => "Done.".into(),
    })
}

/// What the Gardener has learned about when you work.
#[tauri::command]
fn rhythm_info(app: S) -> Result<day::RhythmInfo> {
    day::rhythm_info(&app)
}

/// Everything the recap page ("Your garden so far") adds up.
#[tauri::command]
fn recap_data(app: S) -> Result<recap::RecapData> {
    app.recap_data()
}

#[tauri::command]
fn cloud_keys() -> std::collections::BTreeMap<String, bool> {
    ["anthropic", "openai", "compatible"].into_iter().map(|p| (p.to_string(), secrets::has(&format!("{p}_api_key")))).collect()
}

#[tauri::command]
async fn test_model(app: S<'_>, model: String) -> Result<ollama::SpeedTest> {
    gardener::ollama(&app).speed_test(&model).await
}

#[tauri::command]
fn practice(app: S) -> Result<practice::Practice> {
    practice::practice(&app, 5)
}

#[tauri::command]
fn practice_cards(app: S, seed_id: String) -> Result<Vec<practice::PracticeCard>> {
    practice::cards(&app, &seed_id)
}

#[tauri::command]
fn keep_board(app: S) -> Result<keep::KeepBoard> {
    keep::board(&app)
}

#[tauri::command]
async fn keep_add(app: S<'_>, title: String, body: String, color: Option<String>) -> Result<model::Seed> {
    keep::add(&app, &title, &body, color).await
}

#[tauri::command]
async fn link_preview(app: S<'_>, url: String) -> Result<previews::LinkPreview> {
    previews::preview(&app, &url).await
}

#[tauri::command]
fn keep_set(app: S, id: String, patch: keep::KeepPatch) -> Result<model::Seed> {
    keep::set(&app, &id, patch)
}

#[tauri::command]
fn practice_review(app: S, key: String, result: String) -> Result<String> {
    practice::review(&app, &key, &result)
}

#[tauri::command]
fn organize_status(app: S) -> organize::OrganizeJob {
    app.organize.snapshot()
}

#[tauri::command]
fn cancel_organize(app: S) {
    app.organize.cancel();
}

#[tauri::command]
fn discard_organize(app: S) {
    app.organize.clear();
}

#[tauri::command]
fn apply_organize(app: S, plan: OrganizePlan) -> Result<usize> {
    let n = app.apply_organize(&plan)?;
    app.organize.clear();
    app.emit("organize-progress");
    Ok(n)
}

#[tauri::command]
fn loose_threads(app: S) -> Result<Vec<threads::Thread>> {
    app.loose_threads()
}

#[tauri::command]
fn resolve_thread(app: S, thread: threads::Thread, action: String, text: Option<String>) -> Result<()> {
    app.resolve_thread(&thread, &action, text.as_deref())
}

#[tauri::command]
fn record_active(app: S, id: String, secs: f32) -> Result<()> {
    app.record_active(&id, secs)
}

/// A bed's saved summary ("plot/bed" or "seedbed"), without writing a new one.
#[tauri::command]
fn bed_summary(app: S, key: String) -> Result<BedSummary> {
    let (plants, _, mulch) = app.plants()?;
    let all: Vec<Plant> = plants.into_iter().chain(mulch).collect();
    app.bed_summary(&key, &all)
}

/// Has the Gardener write the summary now (if it changed, or `force`).
#[tauri::command]
async fn summarize_bed(app: S<'_>, key: String, force: bool) -> Result<BedSummary> {
    summary::summarize(&app, &key, force).await
}

#[tauri::command]
fn insights(app: S) -> Result<Insights> {
    app.insights()
}

#[tauri::command]
fn merge_beds(app: S, plot: String, bed: String, into_plot: String, into_bed: String) -> Result<usize> {
    app.merge_beds(&plot, &bed, &into_plot, &into_bed)
}

#[tauri::command]
async fn suggest_routes(app: S<'_>, text: String, from: Option<String>) -> Result<Vec<Route>> {
    gardener::suggest_routes(&app, &text, from.as_deref()).await
}

#[tauri::command]
fn apply_routes(app: S, routes: Vec<Route>, from: String) -> Result<Vec<Seed>> {
    let seeds = app.apply_routes(routes, &from)?;
    app.emit("garden-changed");
    Ok(seeds)
}

/// What matters now, what's set aside, what went quiet.
#[tauri::command]
fn attention(app: S) -> Result<attention::Attention> {
    app.attention()
}

#[tauri::command]
fn whats_next(app: S) -> Result<attention::NextUp> {
    app.whats_next()
}

#[tauri::command]
fn where_left(app: S, target: String) -> Result<attention::WhereLeft> {
    app.where_left(&target)
}

#[tauri::command]
fn set_focus(app: S, target: String, focus: Option<String>, until: Option<String>, why: Option<String>) -> Result<()> {
    app.set_focus(&target, focus.as_deref(), until, why)?;
    app.emit("garden-changed");
    Ok(())
}

#[tauri::command]
fn revive(app: S, target: String) -> Result<attention::WhereLeft> {
    let left = app.revive(&target)?;
    app.emit("garden-changed");
    Ok(left)
}

#[tauri::command]
fn visit_topic(app: S, key: String) -> Result<()> {
    app.index.lock().unwrap_or_else(|p| p.into_inner()).record_activity(&key, index::TOPIC, 1.0)
}

#[tauri::command]
async fn forage_meaning(app: S<'_>, query: String) -> Result<Vec<SearchHit>> {
    Ok(hide_locked(&app, app.search_meaning(&query).await?))
}

#[tauri::command]
fn mulch_seeds(app: S, ids: Vec<String>, mulched: bool) -> Result<()> {
    for id in ids {
        app.set_mulched(&id, mulched)?;
    }
    Ok(())
}

#[tauri::command]
fn graft_seed(app: S, from: String, into: String) -> Result<Seed> {
    app.graft(&from, &into)
}

#[tauri::command]
fn reminder_done(app: S, id: String) -> Result<Seed> {
    let s = app.reminder_done(&id)?;
    app.emit("garden-changed");
    Ok(s)
}

#[tauri::command]
fn reminder_later(app: S, id: String, minutes: i64) -> Result<Seed> {
    let s = app.reminder_later(&id, minutes.clamp(5, 60 * 24 * 30))?;
    app.emit("garden-changed");
    Ok(s)
}

#[tauri::command]
fn snooze_seed(app: S, id: String, days: i64) -> Result<()> {
    app.snooze(&id, days.clamp(1, 90))
}

#[tauri::command]
fn prune_split(app: S, id: String) -> Result<Vec<Seed>> {
    app.prune_split(&id)
}

#[tauri::command]
fn prune_bloomed(app: S, id: String) -> Result<Seed> {
    app.prune_bloomed(&id)
}

#[tauri::command]
async fn current_event(app: S<'_>) -> Result<Option<CalendarEvent>> {
    app.current_event().await
}

#[tauri::command]
async fn upcoming_events(app: S<'_>) -> Result<Vec<CalendarEvent>> {
    app.todays_events().await
}

#[tauri::command]
async fn search_people(app: S<'_>, query: String) -> Result<Vec<Person>> {
    app.people(&query).await
}

#[tauri::command]
async fn jira_issue(app: S<'_>, key: String) -> Result<JiraIssue> {
    app.jira_issue(&key).await
}

#[tauri::command]
async fn confluence_page(app: S<'_>, url: String) -> Result<ConfluencePage> {
    Ok(app.confluence_page(&url).await)
}

#[tauri::command]
fn save_attachment(app: S, name: String, data: String) -> Result<String> {
    use base64::Engine;
    let bytes = base64::engine::general_purpose::STANDARD.decode(data.as_bytes()).map_err(|e| error::Error::msg(format!("Couldn't read that file: {e}")))?;
    app.save_attachment(&name, &bytes)
}

/// A picture's words and what it shows: read once (or `again`), then kept.
#[tauri::command]
async fn see_image(app: S<'_>, path: String, again: Option<bool>) -> Result<images::Seen> {
    images::see(&app, &path, again.unwrap_or(false)).await
}

/// What was read from a picture, if it has been.
#[tauri::command]
fn image_seen(app: S, path: String) -> Option<images::Seen> {
    app.attachment_path(&path).ok()?;
    images::load(&app.almanac().garden_root(), &path)
}

/// Your corrections to what was read from a picture.
#[tauri::command]
fn correct_image(app: S, path: String, text: String, description: String) -> Result<images::Seen> {
    images::correct(&app, &path, &text, &description)
}

#[tauri::command]
fn open_attachment(app: S, handle: AppHandle, path: String) -> Result<()> {
    use tauri_plugin_opener::OpenerExt;
    let p = app.attachment_path(&path)?;
    handle.opener().open_path(p.to_string_lossy(), None::<&str>).map_err(|e| error::Error::msg(format!("Couldn't open it: {e}")))
}

#[tauri::command]
fn garden_root(app: S) -> String {
    app.almanac().garden_root().to_string_lossy().into_owned()
}

/// Lets the window show images from the garden's attachments folder (and nothing else on disk).
fn allow_attachments(handle: &AppHandle, almanac: &Almanac) {
    let dir = almanac.garden_root().join("attachments");
    let _ = std::fs::create_dir_all(&dir);
    let _ = handle.asset_protocol_scope().allow_directory(&dir, true);
}

#[tauri::command]
fn root_status(app: S) -> RootStatus {
    app.root_status()
}

/// Imports an Obsidian vault: a folder, or a git repository to clone.
#[tauri::command]
async fn import_obsidian(app: S<'_>, source: String) -> Result<obsidian::ImportReport> {
    let mut report = app.import_obsidian(&source)?;
    app.emit("garden-changed");
    // The notes are in either way; a scan that fails can be run again from People.
    match people::scan(&app, std::mem::take(&mut report.found), &report.ids).await {
        Ok(s) => report.people = s,
        Err(e) => eprintln!("bloom: looking for people failed: {e}"),
    }
    Ok(report)
}

/// What sharing these notes would give away.
#[tauri::command]
async fn share_plan(app: S<'_>, scope: workflows::Scope) -> Result<share::Plan> {
    share::plan(&app, &scope)
}

#[tauri::command]
async fn share_notes(app: S<'_>, scope: workflows::Scope, include_private: bool, leave_out: Vec<String>, into: String) -> Result<share::Shared> {
    share::make(&app, &scope, include_private, &leave_out, &app::expand_home(&into).as_ref())
}

#[tauri::command]
async fn open_shared(app: S<'_>, from: String, key: Option<String>) -> Result<share::Opened> {
    if obsidian::is_git_url(&from) {
        let dir = obsidian::clone(&from)?;
        return share::open(&app, &dir.path().join("vault"), key.as_deref());
    }
    share::open(&app, &app::expand_home(&from).as_ref(), key.as_deref())
}

#[tauri::command]
async fn set_private(app: S<'_>, id: String, on: bool) -> Result<model::Seed> {
    let s = if on { sensitive::make_private(&app, &id)? } else { app.not_private(&id)? };
    app.emit("garden-changed");
    Ok(s)
}

/// "Anyone may read this one."
#[tauri::command]
async fn clear_sensitive(app: S<'_>, id: String) -> Result<()> {
    sensitive::clear(&app, &id)?;
    app.emit("garden-changed");
    Ok(())
}

/// Why a note looks like it should be private, if it does.
#[tauri::command]
async fn looks_sensitive(app: S<'_>, id: String) -> Result<Option<String>> {
    Ok(sensitive::found(&app).into_iter().find(|(s, _)| s.id == id).map(|(_, w)| w))
}

/// Looks through every note for people, adds them, and refers to them.
#[tauri::command]
async fn scan_people(app: S<'_>) -> Result<people::Scan> {
    people::scan(&app, vec![], &Default::default()).await
}

#[tauri::command]
async fn undo_people_scan(app: S<'_>) -> Result<usize> {
    people::undo(&app)
}

#[tauri::command]
async fn not_a_person(app: S<'_>, id: String) -> Result<()> {
    people::not_a_person(&app, &id)
}

#[tauri::command]
async fn connect_google(app: S<'_>, handle: AppHandle) -> Result<()> {
    use tauri_plugin_opener::OpenerExt;
    let a = app.almanac();
    roots::google::connect(&app.http, &a.google_client_id, &a.google_base_url, |url| {
        handle.opener().open_url(url, None::<&str>).map_err(|e| error::Error::msg(format!("Couldn't open your browser: {e}")))
    })
    .await
}

#[tauri::command]
fn set_secret(name: String, value: String) -> Result<()> {
    secrets::set(&name, &value)
}

#[tauri::command]
fn delete_secret(name: String) -> Result<()> {
    secrets::delete(&name)
}

/// No notes at all, archived ones included: a fresh start.
#[tauri::command]
async fn garden_empty(app: S<'_>) -> Result<bool> {
    Ok(app.garden.lock().unwrap_or_else(|p| p.into_inner()).all().0.is_empty())
}

/// Whether private notes are encrypted in the backup, and what that leaves open.
#[tauri::command]
async fn backup_privacy(app: S<'_>) -> Result<model::BackupPrivacy> {
    let root = app.garden.lock().unwrap_or_else(|p| p.into_inner()).root.clone();
    let (readable, waiting) = sensitive::standing(&app);
    Ok(model::BackupPrivacy { key: secrets::has(BACKUP_KEY), locked: sealed::locked(&root), exposed: sync::exposed(&root).await, readable, waiting, addresses: sensitive::with_addresses(&app) })
}

const BACKUP_KEY: &str = "backup_key";

/// A new key, for you to save. Bloom keeps it only once you say you have,
/// and never shows it again.
#[tauri::command]
fn new_backup_key() -> String {
    sealed::Key::new().to_text()
}

/// The key Bloom made, now that it's been saved.
#[tauri::command]
async fn keep_backup_key(app: S<'_>, key: String) -> Result<()> {
    let _one = app.syncing.lock().await;
    let root = app.garden.lock().unwrap_or_else(|p| p.into_inner()).root.clone();
    secrets::set(BACKUP_KEY, &sealed::use_new(&root, &key)?.to_text())
}

/// The key from another Mac, or the passphrase that backup was made with.
#[tauri::command]
fn use_backup_key(app: S, key: String) -> Result<()> {
    let root = app.garden.lock().unwrap_or_else(|p| p.into_inner()).root.clone();
    secrets::set(BACKUP_KEY, &sealed::typed_key(&root, &key)?.to_text())
}

/// A key from words you chose, instead of one Bloom made.
#[tauri::command]
async fn choose_backup_passphrase(app: S<'_>, phrase: String) -> Result<()> {
    let _one = app.syncing.lock().await;
    let root = app.garden.lock().unwrap_or_else(|p| p.into_inner()).root.clone();
    secrets::set(BACKUP_KEY, &sealed::choose_words(&root, &phrase)?.to_text())
}

/// Starts this Mac from a backup. Says how many notes came, and how many are
/// still locked because they need the recovery key.
#[tauri::command]
async fn restore_backup(app: S<'_>, remote: String, key: Option<String>) -> Result<(usize, usize)> {
    let root = app.garden.lock().unwrap_or_else(|p| p.into_inner()).root.clone();
    {
        let _one = app.syncing.lock().await;
        let has_notes = !app.live_seeds().is_empty();
        // Already fetched, and back with the key: go straight to opening them.
        if !(has_notes && sealed::locked(&root) > 0) && !(sealed::locked(&root) > 0 && key.is_some()) {
            sync::restore(&root, &remote, secrets::get("github_token").as_deref()).await?;
        }
        if let Some(k) = key.filter(|k| !k.trim().is_empty()) {
            let k = sealed::typed_key(&root, &k)?;
            sealed::unlock(&root, &k)?;
            secrets::set(BACKUP_KEY, &k.to_text())?;
            // What came encrypted goes back encrypted.
            let mut a = app.almanac();
            a.encrypt_private = true;
            app.save_almanac(a)?;
        }
    }
    app.reindex()?;
    // Snoozes, suggestions you turned down and the like, from the Macs it was backed up on.
    let _ = choices::sync(&app);
    app.emit("garden-changed");
    Ok((app.live_seeds().len(), sealed::locked(&root)))
}

/// Each claim in an answer or a report, beside the words it rests on.
#[tauri::command]
fn evidence(app: S, conversation: Option<String>, turn: Option<usize>, seed_id: Option<String>) -> Result<Vec<cite::Evidence>> {
    if let (Some(id), Some(at)) = (conversation, turn) {
        let c = convo::load(&app, &id)?;
        let Some(t) = c.turns.get(at) else { return Ok(vec![]) };
        let seeds: Vec<Option<Seed>> = t.sources.iter().map(|s| app.load(&s.id).ok()).collect();
        let refs: Vec<Option<&Seed>> = seeds.iter().map(Option::as_ref).collect();
        return Ok(cite::evidence(&cite::cited_claims(&t.text, &refs)));
    }
    let Some(id) = seed_id else { return Ok(vec![]) };
    let report = app.load(&id)?;
    let seeds = app.live_seeds();
    Ok(cite::evidence(&cite::report_claims(&report.body, &seeds)))
}

#[tauri::command]
fn set_whose(app: S, seed_id: String, todo: String, theirs: bool) -> Result<()> {
    app.set_whose(&seed_id, &todo, theirs)
}

#[tauri::command]
fn settle_versions(app: S, copy: String, keep: String) -> Result<()> {
    app.settle_versions(&copy, &keep)?;
    app.emit("garden-changed");
    Ok(())
}

/// Looks on GitHub for a newer Bloom now.
#[tauri::command]
async fn check_updates(app: S<'_>) -> Result<Option<model::NewVersion>> {
    Ok(updates::look(&app).await)
}

#[tauri::command]
fn gardener_status(app: S) -> GardenerStatus {
    app.status()
}

#[tauri::command]
async fn tend_now(app: S<'_>, id: Option<String>) -> Result<()> {
    gardener::tend(&app, id.as_deref()).await.map(|_| ())
}

#[tauri::command]
async fn harvest(app: S<'_>, days: i64) -> Result<Seed> {
    gardener::harvest(&app, days.clamp(1, 90)).await
}

#[tauri::command]
async fn check_ollama(app: S<'_>) -> Result<OllamaCheck> {
    Ok(gardener::check(&app).await)
}

#[tauri::command]
async fn sync_now(app: S<'_>) -> Result<String> {
    gardener::sync_now(&app).await
}

// ------------------------------------------------------------------ desktop

fn show_main(handle: &AppHandle) {
    if let Some(w) = handle.get_webview_window("main") {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
    }
}

fn quick_capture(handle: &AppHandle) {
    show_main(handle);
    let _ = handle.emit("quick-capture", ());
}

fn register_quick_capture(handle: &AppHandle, shortcut: &str) {
    if shortcut.trim().is_empty() {
        return;
    }
    let result = handle.global_shortcut().on_shortcut(shortcut, |h, _shortcut, event| {
        if event.state == ShortcutState::Pressed {
            quick_capture(h);
        }
    });
    if let Err(e) = result {
        eprintln!("bloom: couldn't register the quick capture shortcut {shortcut}: {e}");
    }
}

/// The Field Guide's topics, for the Help menu: macOS Help search finds menu
/// items, so each topic is one. Keep in step with src/lib/guide.ts (a test checks).
const GUIDE_TOPICS: &[(&str, &str)] = &[
    ("welcome", "What is Bloom Notes?"),
    ("names", "Why is everything named after a garden?"),
    ("lifecycle", "How do notes move through the garden?"),
    ("seed", "What is a seed?"),
    ("seedbed", "What is Unsorted? How do I sort a note into the garden?"),
    ("beds", "What is a topic? What is a field?"),
    ("strategies", "How are my topics organized?"),
    ("sprouts", "How do to-dos work?"),
    ("focus", "How does Bloom decide what to show first?"),
    ("gardener", "What does the Gardener do?"),
    ("garden", "What do the plants in the Garden mean?"),
    ("rest", "What do resting, archiving and reports do?"),
    ("cuttings", "What is a cutting?"),
    ("review", "What are Review and Friction?"),
    ("people", "How do people and tags work?"),
    ("roots", "What are roots and soil?"),
    ("day", "What are the morning brief and the wrap-up?"),
    ("automations", "What does Bloom do on its own?"),
    ("from-gardener", "Where do suggestions and automation results go?"),
    ("vines", "How do I connect notes?"),
    ("ideas", "Can the Gardener suggest ideas?"),
    ("agile", "How do I get ready for standup, retro or planning?"),
    ("transcribe", "Can Bloom transcribe a meeting?"),
    ("forage", "How do I search my notes or ask a question?"),
    ("writing", "How do I format notes? What are the shortcuts?"),
    ("privacy", "Where are my notes stored?"),
];

/// The app menu, with the Field Guide and each of its topics under Help.
fn build_help_menu(handle: &AppHandle) -> tauri::Result<()> {
    use tauri::menu::{MenuItemKind, Submenu, HELP_SUBMENU_ID};
    let menu = Menu::default(handle)?;
    let help = match menu.get(HELP_SUBMENU_ID) {
        Some(MenuItemKind::Submenu(h)) => h,
        _ => {
            let h = Submenu::with_id(handle, HELP_SUBMENU_ID, "Help", true)?;
            menu.append(&h)?;
            h
        }
    };
    help.append(&MenuItem::with_id(handle, "guide:welcome", "Bloom Help", true, None::<&str>)?)?;
    help.append(&MenuItem::with_id(handle, "guide:setup", "Set up Bloom…", true, None::<&str>)?)?;
    help.append(&PredefinedMenuItem::separator(handle)?)?;
    for (id, question) in GUIDE_TOPICS.iter().skip(1) {
        help.append(&MenuItem::with_id(handle, format!("guide:{id}"), *question, true, None::<&str>)?)?;
    }
    handle.set_menu(menu)?;
    handle.on_menu_event(|h, e| {
        if let Some(topic) = e.id.as_ref().strip_prefix("guide:") {
            show_main(h);
            let _ = h.emit("open-guide", topic);
        }
    });
    Ok(())
}

fn build_tray(handle: &AppHandle) -> tauri::Result<()> {
    let new_seed = MenuItem::with_id(handle, "new", "New note", true, None::<&str>)?;
    let open = MenuItem::with_id(handle, "open", "Open Bloom Notes", true, None::<&str>)?;
    let morning = MenuItem::with_id(handle, "morning", "☀️ Start my day", true, None::<&str>)?;
    let wrapup = MenuItem::with_id(handle, "wrapup", "🌇 Wrap up my day", true, None::<&str>)?;
    let listen = MenuItem::with_id(handle, "listen", "🎙 Transcribe a meeting / stop", true, None::<&str>)?;
    let tend = MenuItem::with_id(handle, "tend", "Tidy my notes now", true, None::<&str>)?;
    let sync = MenuItem::with_id(handle, "sync", "Back up now", true, None::<&str>)?;
    let quit = MenuItem::with_id(handle, "quit", "Quit", true, None::<&str>)?;
    let sep = PredefinedMenuItem::separator(handle)?;
    let menu = Menu::with_items(handle, &[&new_seed, &open, &sep, &morning, &wrapup, &listen, &sep, &tend, &sync, &sep, &quit])?;
    TrayIconBuilder::with_id("bloom")
        .icon(handle.default_window_icon().cloned().expect("app icon"))
        .tooltip("Bloom Notes")
        .menu(&menu)
        .on_menu_event(|h, e| {
            let app = h.state::<Arc<App>>().inner().clone();
            match e.id.as_ref() {
                "new" => quick_capture(h),
                "open" => show_main(h),
                "morning" | "wrapup" => {
                    show_main(h);
                    let _ = h.emit("rhythm-prompt", serde_json::json!({ "kind": e.id.as_ref(), "now": true }));
                }
                "listen" => {
                    if listen::status(&app).is_some() {
                        listen::stop(&app);
                    } else {
                        show_main(h);
                        let _ = h.emit("listen-prompt", serde_json::json!({ "start": true }));
                    }
                }
                "tend" => {
                    tauri::async_runtime::spawn(async move {
                        let _ = gardener::tend(&app, None).await;
                        sensitive::look(&app, false).await;
                    });
                }
                "sync" => {
                    tauri::async_runtime::spawn(async move {
                        let _ = gardener::sync_now(&app).await;
                    });
                }
                "quit" => {
                    let _ = h.save_window_state(StateFlags::all());
                    h.exit(0)
                }
                _ => {}
            }
        })
        .build(handle)?;
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
/// `bloom-notes --mcp`: serve the garden to AI assistants over stdio, no window.
pub fn run_mcp() {
    if let Err(e) = mcp::run_stdio() {
        eprintln!("bloom-notes mcp: {e}");
        std::process::exit(1);
    }
}

#[tauri::command]
fn mcp_command() -> String {
    std::env::current_exe().map(|p| p.to_string_lossy().into_owned()).unwrap_or_else(|_| "/Applications/Bloom Notes.app/Contents/MacOS/bloom-notes".into())
}

pub fn run() {
    tauri::Builder::default()
        // Reopens the window at the size, place and screen it was last on
        // (saved as it closes).
        .plugin(tauri_plugin_window_state::Builder::new().build())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .setup(|tauri_app| {
            let almanac = Almanac::load().unwrap_or_default();
            let index = index::Index::open(&almanac::data_dir().join("index.sqlite3"))?;
            let app = Arc::new(App::new(almanac.clone(), index)?);
            let _ = app.handle.set(tauri_app.handle().clone());
            allow_attachments(tauri_app.handle(), &almanac);
            app.organize.restore();
            let untangled = app.untangle_titles();
            if untangled > 0 {
                eprintln!("bloom: told apart {untangled} notes that shared a title");
            }
            // Once: 1:1s move into their own bed, apart from your projects.
            match app.gather_one_on_ones() {
                Ok(n) if n > 0 => eprintln!("bloom: moved {n} 1:1 notes into the 1:1s bed"),
                Err(e) => eprintln!("bloom: couldn't gather 1:1s: {e}"),
                _ => {}
            }
            // New seeds nobody wrote in (Bloom quit with one open) aren't kept.
            match app.discard_all_empty() {
                Ok(n) if n > 0 => eprintln!("bloom: let go of {n} empty notes"),
                Err(e) => eprintln!("bloom: couldn't clear empty notes: {e}"),
                _ => {}
            }
            // Once: drop stored suggestions that don't meet today's checks.
            match app.recheck_suggestions() {
                Ok(n) if n > 0 => eprintln!("bloom: cleared weak suggestions from {n} notes"),
                Err(e) => eprintln!("bloom: couldn't recheck suggestions: {e}"),
                _ => {}
            }
            // Every half minute: is the Gardener there? When it comes back, it
            // picks up what waited.
            let watched = app.clone();
            tauri::async_runtime::spawn(async move {
                loop {
                    if gardener::watch(&watched).await {
                        let _ = gardener::tend(&watched, None).await;
                        gardener::refresh_summaries(&watched, 3).await;
                    }
                    gardener::embed_missing(&watched, 20).await;
                    sensitive::look(&watched, false).await;
                    tokio::time::sleep(std::time::Duration::from_secs(30)).await;
                }
            });
            // Notices calls, if transcribing is on, and offers to take the notes.
            let (listener, caller) = (app.clone(), tauri_app.handle().clone());
            tauri::async_runtime::spawn(listen::watch(listener, move |p, starting| {
                let away = !caller.get_webview_window("main").and_then(|w| w.is_focused().ok()).unwrap_or(false);
                if away {
                    let on = p["app"].as_str().unwrap_or("An app");
                    let (title, body) = if starting {
                        ("🎙 Transcribing this call", format!("{on} is using your microphone. Open Bloom to see it, or to stop."))
                    } else {
                        ("🎙 Transcribe this call?", format!("{on} is using your microphone. Open Bloom to start."))
                    };
                    let _ = caller.notification().builder().title(title).body(body).show();
                }
                let _ = caller.emit("listen-prompt", p);
            }));
            tauri_app.manage(app.clone());

            build_tray(tauri_app.handle())?;
            build_help_menu(tauri_app.handle())?;
            register_quick_capture(tauri_app.handle(), &almanac.quick_capture_shortcut);

            let notifier = tauri_app.handle().clone();
            let opener = tauri_app.handle().clone();
            tauri::async_runtime::spawn(updates::run(app.clone()));
            tauri::async_runtime::spawn(gardener::run_schedule(
                app,
                move |title, body| {
                    let _ = notifier.notification().builder().title(title).body(body).show();
                },
                // A prompt for the page: it opens the brief or wrap-up when you come back.
                move |prompt| {
                    let _ = opener.emit("rhythm-prompt", prompt);
                },
            ));
            Ok(())
        })
        .on_window_event(|window, event| {
            // Closing the window keeps Bloom running in the menu bar, so the
            // Gardener and backups keep going. Quit from the tray menu.
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                if window.label() == "main" {
                    api.prevent_close();
                    // Remember where it was, for the next launch.
                    let _ = window.app_handle().save_window_state(StateFlags::all());
                    let _ = window.hide();
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            get_almanac,
            save_almanac,
            garden_tree,
            load_seed,
            create_seed,
            save_seed,
            compost_seed,
            restore_seed,
            move_seed,
            list_beds,
            new_topic,
            topic_areas,
            forage,
            vines_for,
            list_sprouts,
            toggle_sprout,
            accept_suggested_sprout,
            garden_view,
            mulch_seeds,
            attention,
            whats_next,
            where_left,
            set_focus,
            revive,
            visit_topic,
            forage_meaning,
            graft_seed,
            record_active,
            strategies,
            thorns,
            today,
            ask_garden,
            mcp_command,
            save_attachment,
            see_image,
            image_seen,
            correct_image,
            open_attachment,
            garden_root,
            workflows,
            write_report,
            note_tool,
            farmers,
            farmer,
            find_farmers,
            save_farmer,
            merge_farmers,
            distinct_farmers,
            remove_farmer,
            themes,
            theme,
            start_organize,
            organize_status,
            label_plants,
            practice,
            ollama_models,
            find_ollama,
            cloud_models,
            cloud_keys,
            recap_data,
            day_brief,
            day_review,
            save_wrapup,
            reschedule_sprout,
            rhythm_info,
            automations,
            note_context,
            prepare_one_on_one,
            recall,
            converse,
            inbox,
            dismiss_outcome,
            dismiss_weed,
            dismiss_suggested_sprout,
            discard_if_empty,
            set_draft,
            suggest_fill,
            conversations,
            conversation,
            update_conversation,
            delete_conversation,
            clean_up,
            tidy_questions,
            meetings_around,
            set_automation,
            remove_automation,
            run_automation,
            backlinks,
            field_info,
            note_titles,
            link_mention,
            open_titled,
            daily_note,
            test_model,
            practice_cards,
            practice_review,
            keep_board,
            keep_add,
            keep_set,
            templates,
            link_preview,
            import_obsidian,
            scan_people,
            share_plan,
            share_notes,
            open_shared,
            set_private,
            looks_sensitive,
            clear_sensitive,
            undo_people_scan,
            not_a_person,
            connection_info,
            save_connection,
            save_connections,
            all_vines,
            draft_vine,
            talking_points,
            ideas_list,
            ideas_think,
            idea_decide,
            idea_plant,
            listen_status,
            listen_start,
            listen_stop,
            listen_retry,
            listen_discard,
            listen_decide,
            listen_note,
            listen_outcome,
            listen_outcome_done,
            directory_pasted,
            directory_slack,
            directory_google,
            directory_apply,
            directory_ready,
            who_to_ask,
            cancel_organize,
            discard_organize,
            apply_organize,
            loose_threads,
            resolve_thread,
            bed_summary,
            summarize_bed,
            insights,
            merge_beds,
            suggest_routes,
            apply_routes,
            snooze_seed,
            reminder_done,
            reminder_later,
            prune_split,
            prune_bloomed,
            current_event,
            upcoming_events,
            search_people,
            jira_issue,
            confluence_page,
            root_status,
            connect_google,
            set_secret,
            delete_secret,
            gardener_status,
            backup_privacy,
            garden_empty,
            unlock_private,
            lock_private,
            check_updates,
            new_backup_key,
            keep_backup_key,
            use_backup_key,
            choose_backup_passphrase,
            restore_backup,
            evidence,
            settle_versions,
            set_whose,
            tend_now,
            harvest,
            check_ollama,
            sync_now,
        ])
        .build(tauri::generate_context!())
        .expect("error while building Bloom Notes")
        .run(|handle, event| {
            // macOS: clicking the Dock icon brings the window back.
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Reopen { .. } = event {
                show_main(handle);
            }
            let _ = (handle, event);
        });
}
