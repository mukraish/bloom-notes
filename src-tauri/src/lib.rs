//! Bloom Notes desktop app.

mod almanac;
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
mod mcp;
mod threads;
mod health;
mod index;
mod model;
mod fields;
mod links;
mod ollama;
mod persona;
mod roots;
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
fn save_almanac(app: S, handle: AppHandle, almanac: Almanac) -> Result<Almanac> {
    let old_shortcut = app.almanac().quick_capture_shortcut;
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
    app.visit(&id)
}

#[tauri::command]
async fn create_seed(app: S<'_>, attach_context: bool, event: Option<CalendarEvent>, bed: Option<BedRef>) -> Result<Seed> {
    app.create(attach_context, event, bed).await
}

#[tauri::command]
fn save_seed(app: S, seed: Seed) -> Result<Seed> {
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

#[tauri::command]
fn list_beds(app: S) -> Result<Vec<BedRef>> {
    app.beds()
}

#[tauri::command]
fn forage(app: S, query: String) -> Result<Vec<SearchHit>> {
    app.search(&query)
}

#[tauri::command]
fn vines_for(app: S, id: String) -> Result<Vec<Vine>> {
    app.vines(&id)
}

#[tauri::command]
fn list_sprouts(app: S, include_done: bool) -> Result<Vec<Sprout>> {
    app.sprouts(include_done)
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
}

#[tauri::command]
fn garden_view(app: S) -> Result<GardenView> {
    let (plants, nudges, mulch) = app.farm()?;
    let mulch_suggestions = health::mulch_suggestions(&plants);
    let capacity = health::capacity(&plants);
    Ok(GardenView { plants, nudges, mulch, capacity, mulch_suggestions })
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
            Ok(p) => Some(format!("{} notes into {} beds · {} would move. Open the Almanac to look it over.", p.groups.iter().map(|g| g.seeds.len()).sum::<usize>() + p.unsorted.len(), p.beds_after, p.moves)),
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
        .map(|s| TitleEntry { place: s.bed.clone().map(|b| b.replace('-', " ")).unwrap_or_else(|| "Seedbed".into()), id: s.id, title: s.title, updated: s.updated })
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
    gardener::summarize(&app, &key, force).await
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
fn get_scratchpad(app: S) -> Result<String> {
    app.scratchpad()
}

#[tauri::command]
fn save_scratchpad(app: S, text: String) -> Result<()> {
    app.save_scratchpad(&text)
}

#[tauri::command]
async fn suggest_routes(app: S<'_>, text: String) -> Result<Vec<Route>> {
    gardener::suggest_routes(&app, &text).await
}

#[tauri::command]
fn apply_routes(app: S, routes: Vec<Route>) -> Result<Vec<Seed>> {
    let seeds = app.apply_routes(routes)?;
    app.emit("garden-changed");
    Ok(seeds)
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

fn build_tray(handle: &AppHandle) -> tauri::Result<()> {
    let new_seed = MenuItem::with_id(handle, "new", "New seed", true, None::<&str>)?;
    let open = MenuItem::with_id(handle, "open", "Open Bloom Notes", true, None::<&str>)?;
    let tend = MenuItem::with_id(handle, "tend", "Tend the garden now", true, None::<&str>)?;
    let sync = MenuItem::with_id(handle, "sync", "Back up now", true, None::<&str>)?;
    let quit = MenuItem::with_id(handle, "quit", "Quit", true, None::<&str>)?;
    let sep = PredefinedMenuItem::separator(handle)?;
    let menu = Menu::with_items(handle, &[&new_seed, &open, &sep, &tend, &sync, &sep, &quit])?;
    TrayIconBuilder::with_id("bloom")
        .icon(handle.default_window_icon().cloned().expect("app icon"))
        .tooltip("Bloom Notes")
        .menu(&menu)
        .on_menu_event(|h, e| {
            let app = h.state::<Arc<App>>().inner().clone();
            match e.id.as_ref() {
                "new" => quick_capture(h),
                "open" => show_main(h),
                "tend" => {
                    tauri::async_runtime::spawn(async move {
                        let _ = gardener::tend(&app, None).await;
                    });
                }
                "sync" => {
                    tauri::async_runtime::spawn(async move {
                        let _ = gardener::sync_now(&app).await;
                    });
                }
                "quit" => h.exit(0),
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
            tauri_app.manage(app.clone());

            build_tray(tauri_app.handle())?;
            register_quick_capture(tauri_app.handle(), &almanac.quick_capture_shortcut);

            let notifier = tauri_app.handle().clone();
            tauri::async_runtime::spawn(gardener::run_schedule(app, move |title, body| {
                let _ = notifier.notification().builder().title(title).body(body).show();
            }));
            Ok(())
        })
        .on_window_event(|window, event| {
            // Closing the window keeps Bloom running in the menu bar, so the
            // Gardener and backups keep going. Quit from the tray menu.
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                if window.label() == "main" {
                    api.prevent_close();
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
            forage,
            vines_for,
            list_sprouts,
            toggle_sprout,
            accept_suggested_sprout,
            garden_view,
            mulch_seeds,
            graft_seed,
            record_active,
            strategies,
            thorns,
            today,
            ask_garden,
            mcp_command,
            save_attachment,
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
            connection_info,
            save_connection,
            cancel_organize,
            discard_organize,
            apply_organize,
            loose_threads,
            resolve_thread,
            bed_summary,
            summarize_bed,
            insights,
            merge_beds,
            get_scratchpad,
            save_scratchpad,
            suggest_routes,
            apply_routes,
            snooze_seed,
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
