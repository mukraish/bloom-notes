//! Bloom Notes desktop app.

mod almanac;
mod app;
mod error;
mod garden;
mod gardener;
mod health;
mod index;
mod model;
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
}

#[tauri::command]
fn garden_view(app: S) -> Result<GardenView> {
    let (plants, nudges) = app.plants()?;
    Ok(GardenView { plants, nudges })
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
fn root_status(app: S) -> RootStatus {
    app.root_status()
}

#[tauri::command]
async fn connect_google(app: S<'_>, handle: AppHandle) -> Result<()> {
    use tauri_plugin_opener::OpenerExt;
    let client_id = app.almanac().google_client_id;
    roots::google::connect(&app.http, &client_id, |url| {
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
