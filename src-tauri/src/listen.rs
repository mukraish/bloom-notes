//! 🎙 Transcribing: a meeting becomes outcomes while it happens.
//!
//! A small helper (listen/main.swift) turns speech into text on this Mac, or
//! through a speech service you picked. The words live only in this process's
//! memory: every minute or so the Gardener reads the new ones, notes what was
//! agreed, decided or asked, and those words are dropped. Audio and
//! transcripts are never written to disk. Outcomes are suggestions until you
//! add them to the note.

use crate::app::{now, App};
use crate::error::Result;
use crate::model::{Seed, TITLE_YOURS};
use crate::quality::{covered, same_todo, words};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::process::Stdio;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tokio::io::{AsyncBufReadExt, BufReader, Lines};
use tokio::process::{Child, ChildStdin, ChildStdout, Command};

/// Read once this many new words have built up (a few sentences)…
const ENOUGH_WORDS: usize = 35;
/// …and this long has passed since the last read: to-dos and points show up
/// while the meeting is still going.
const BETWEEN_READS: Duration = Duration::from_secs(20);
/// At most this many words per reading, so a small model keeps up.
const PER_READ: usize = 900;
/// Longer than any meeting: it was forgotten.
const LONGEST: Duration = Duration::from_secs(4 * 3600);
/// How long a call must have let go of the microphone before it's over.
const CALL_OVER: Duration = Duration::from_secs(15);

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Item {
    pub id: u64,
    /// "todo", "decision", "question" or "point".
    pub kind: String,
    pub text: String,
    /// For a to-do: "me", someone's name, or "" when it isn't clear.
    pub who: String,
    pub due: Option<String>,
    /// "new", "added" (in the note) or "dismissed".
    pub state: String,
}

struct Line {
    me: bool,
    text: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
#[serde(rename_all = "lowercase")]
enum State {
    Starting,
    On,
    /// The microphone is off; the Gardener is reading the rest.
    Finishing,
    /// It couldn't (it's offline): the unread words wait in memory.
    Waiting,
}

struct Session {
    key: u64,
    seed_id: String,
    title: String,
    started: Instant,
    started_at: String,
    minutes: u64,
    state: State,
    message: String,
    call: bool,
    during_call: bool,
    /// Said, and not read yet. Dropped once read.
    unread: Vec<Line>,
    partial: HashMap<String, String>,
    words: usize,
    items: Vec<Item>,
    /// What each stretch of the meeting covered, a sentence or two each: in
    /// memory only, for the summary at the end.
    gists: Vec<String>,
    next: u64,
    read_at: Instant,
    /// Dropping it closes the helper's stdin, which stops it.
    stdin: Option<ChildStdin>,
}

/// What the page shows.
#[derive(Debug, Clone, Serialize)]
pub struct Status {
    seed_id: String,
    title: String,
    started: String,
    state: State,
    message: String,
    /// Hearing the other side of a call too.
    call: bool,
    words: usize,
    /// The last few words, so you can see it's working.
    last: String,
    items: Vec<Item>,
    /// What the meeting has covered so far, a line per stretch.
    so_far: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Outcome {
    #[serde(default)]
    pub id: i64,
    pub seed_id: String,
    pub title: String,
    pub at: String,
    pub minutes: u64,
    /// Whether "me" and "others" could be told apart.
    pub told_apart: bool,
    pub summary: String,
    pub items: Vec<Item>,
}

#[derive(Default)]
pub struct Desk {
    session: Mutex<Option<Session>>,
    /// Apps using the microphone now.
    apps: Mutex<Vec<String>>,
    /// One reading at a time.
    reading: tokio::sync::Mutex<()>,
}

fn lock<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|p| p.into_inner())
}

/// Runs `f` on the session, if it's still the one `key` names.
fn with<T>(app: &App, key: u64, f: impl FnOnce(&mut Session) -> T) -> Option<T> {
    lock(&app.listen.session).as_mut().filter(|s| s.key == key).map(f)
}

fn changed(app: &App) {
    app.emit("listen-changed");
}

pub fn status(app: &App) -> Option<Status> {
    lock(&app.listen.session).as_ref().map(|s| {
        let mut last = s.unread.iter().rev().take(2).map(|l| l.text.as_str()).collect::<Vec<_>>();
        last.reverse();
        let heard = format!("{} {}", last.join(" "), s.partial.values().cloned().collect::<Vec<_>>().join(" "));
        let tail: Vec<&str> = heard.split_whitespace().collect();
        Status {
            seed_id: s.seed_id.clone(),
            title: s.title.clone(),
            started: s.started_at.clone(),
            state: s.state,
            message: s.message.clone(),
            call: s.call,
            words: s.words,
            last: tail[tail.len().saturating_sub(14)..].join(" "),
            items: s.items.iter().filter(|i| i.state != "dismissed").cloned().collect(),
            so_far: s.gists.clone(),
        }
    })
}

fn helper(args: &[&str]) -> Result<(Child, ChildStdin, Lines<BufReader<ChildStdout>>)> {
    let here = std::env::current_exe()?.with_file_name("bloom-listen");
    let path = std::env::var_os("BLOOM_LISTEN").map(std::path::PathBuf::from).unwrap_or(here);
    if !path.exists() {
        crate::bail!("Transcribing isn't part of this build of Bloom (it needs a Mac).");
    }
    let mut child = Command::new(path).args(args).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null()).kill_on_drop(true).spawn()?;
    let stdin = child.stdin.take().expect("piped");
    let lines = BufReader::new(child.stdout.take().expect("piped")).lines();
    Ok((child, stdin, lines))
}

/// Starts listening for a note.
pub fn start(app: Arc<App>, seed_id: &str) -> Result<()> {
    let a = app.almanac();
    if !a.listen.on {
        crate::bail!("Transcribing is off. Turn it on in Settings first.");
    }
    let mut args = vec!["listen"];
    if !a.listen.call_audio {
        args.push("--no-call");
    }
    if a.listen.service != "local" {
        args.push("--chunks");
    }
    run(app, seed_id, &args)
}

fn run(app: Arc<App>, seed_id: &str, args: &[&str]) -> Result<()> {
    let seed = app.load(seed_id)?;
    let key = {
        let mut slot = lock(&app.listen.session);
        if let Some(s) = slot.as_ref() {
            crate::bail!("Already transcribing “{}”. Stop that first.", s.title);
        }
        let (child, stdin, lines) = helper(args)?;
        let key = rand::random::<u64>();
        *slot = Some(Session {
            key,
            seed_id: seed.id.clone(),
            title: if seed.title.trim().is_empty() { "Untitled note".into() } else { seed.title.clone() },
            started: Instant::now(),
            started_at: now(),
            minutes: 0,
            state: State::Starting,
            message: String::new(),
            call: false,
            during_call: !lock(&app.listen.apps).is_empty(),
            unread: vec![],
            partial: HashMap::new(),
            words: 0,
            items: vec![],
            gists: vec![],
            next: 1,
            read_at: Instant::now(),
            stdin: Some(stdin),
        });
        tauri::async_runtime::spawn(hear(app.clone(), key, child, lines));
        key
    };
    let _ = key;
    changed(&app);
    Ok(())
}

/// Takes the helper's lines until it ends, then finishes up.
async fn hear(app: Arc<App>, key: u64, mut child: Child, mut lines: Lines<BufReader<ChildStdout>>) {
    // A speech service answers more slowly than people talk: pieces queue, in order.
    let (send, mut pieces) = tokio::sync::mpsc::unbounded_channel::<(bool, Vec<u8>)>();
    let worker = {
        let app = app.clone();
        tauri::async_runtime::spawn(async move {
            while let Some((me, wav)) = pieces.recv().await {
                let a = app.almanac();
                let Some(c) = crate::cloud::Cloud::for_provider(&a.listen.service, &a.cloud.compatible_url, None) else { continue };
                let mut got = c.transcribe(&app.http, &a.listen.model, wav.clone()).await;
                if got.is_err() {
                    tokio::time::sleep(Duration::from_secs(2)).await;
                    got = c.transcribe(&app.http, &a.listen.model, wav).await;
                }
                with(&app, key, |s| match got {
                    Ok(t) => {
                        s.message.clear();
                        s.said(me, &t);
                    }
                    Err(e) => s.message = format!("Some words were missed. {e}"),
                });
                changed(&app);
            }
        })
    };
    let mut tick = tokio::time::interval(Duration::from_secs(5));
    let mut shown = Instant::now();
    loop {
        tokio::select! {
            line = lines.next_line() => {
                let Ok(Some(line)) = line else { break };
                let Ok(v) = serde_json::from_str::<serde_json::Value>(&line) else { continue };
                let text = v["text"].as_str().unwrap_or("").to_string();
                let message = v["message"].as_str().unwrap_or("").to_string();
                let me = v["who"] == "you";
                let quiet = with(&app, key, |s| match v["type"].as_str().unwrap_or("") {
                    "ready" => { s.state = State::On; s.call = v["call"] == true; s.started = Instant::now(); false }
                    "preparing" => { s.message = "Getting macOS's speech model ready. This happens once.".into(); false }
                    "text" if v["final"] == true => { s.message.clear(); s.said(me, &text); false }
                    "text" => { s.partial.insert(v["who"].as_str().unwrap_or("").into(), text); true }
                    "warning" | "error" => { s.message = message; false }
                    _ => true,
                });
                if let Some(wav) = v["wav"].as_str() {
                    use base64::Engine;
                    if let Ok(b) = base64::engine::general_purpose::STANDARD.decode(wav) { let _ = send.send((me, b)); }
                }
                // Words as they form come many times a second.
                if quiet == Some(false) || shown.elapsed() > Duration::from_millis(700) {
                    shown = Instant::now();
                    changed(&app);
                }
            }
            _ = tick.tick() => {
                let due = with(&app, key, |s| {
                    if s.started.elapsed() > LONGEST { s.stdin = None; }
                    s.state == State::On && s.read_at.elapsed() > BETWEEN_READS && s.waiting() >= ENOUGH_WORDS
                });
                match due {
                    None => break, // discarded
                    Some(true) => {
                        let _ = with(&app, key, |s| s.read_at = Instant::now());
                        let app = app.clone();
                        tauri::async_runtime::spawn(async move { if let Err(e) = read(&app, key).await { eprintln!("bloom: reading the meeting: {e}"); } });
                    }
                    _ => {}
                }
            }
        }
    }
    let _ = tokio::time::timeout(Duration::from_secs(3), child.wait()).await;
    drop(child);
    drop(send);
    let _ = worker.await;
    // It never started (no permission, no microphone): say why, keep nothing.
    let failed = with(&app, key, |s| {
        let never = s.state == State::Starting && s.words == 0;
        s.minutes = s.started.elapsed().as_secs().div_ceil(60);
        s.stdin = None;
        never.then(|| if s.message.is_empty() { "Transcribing couldn't start.".to_string() } else { s.message.clone() })
    });
    match failed {
        Some(Some(why)) => {
            *lock(&app.listen.session) = None;
            if let Some(h) = app.handle.get() {
                use tauri::Emitter;
                let _ = h.emit("listen-failed", why);
            }
            changed(&app);
        }
        Some(None) => finish(&app, key).await,
        None => {}
    }
}

impl Session {
    fn waiting(&self) -> usize {
        self.unread.iter().map(|l| l.text.split_whitespace().count()).sum()
    }

    /// Adds what was said. On speakers, your microphone hears the others too:
    /// the same words from both sides count once, as theirs.
    fn said(&mut self, me: bool, text: &str) {
        self.partial.remove(if me { "you" } else { "others" });
        let text = text.trim();
        if text.is_empty() {
            return;
        }
        let w = words(text);
        if w.len() >= 3 {
            let echo = |l: &Line| l.me != me && covered(&w, &words(&l.text)).min(covered(&words(&l.text), &w)) >= 0.6;
            if me && self.unread.iter().rev().take(6).any(echo) {
                return;
            }
            if !me {
                let from = self.unread.len().saturating_sub(6);
                let keep: Vec<bool> = self.unread.iter().enumerate().map(|(i, l)| i < from || !echo(l)).collect();
                let mut k = keep.into_iter();
                self.unread.retain(|_| k.next().unwrap_or(true));
            }
        }
        self.words += text.split_whitespace().count();
        self.unread.push(Line { me, text: text.into() });
    }
}

/// The Gardener reads up to a chunk of what's unread, then those words are gone.
/// Returns whether there's more.
async fn read(app: &App, key: u64) -> Result<bool> {
    let _one = app.listen.reading.lock().await;
    let Some((n, said, call, seed_id, have)) = with(app, key, |s| {
        let (mut n, mut count) = (0, 0);
        for l in &s.unread {
            if n > 0 && count >= PER_READ {
                break;
            }
            count += l.text.split_whitespace().count();
            n += 1;
        }
        let said: String = s.unread[..n].iter().map(|l| if s.call { format!("{}: {}\n", if l.me { "Me" } else { "Others" }, l.text) } else { format!("{}\n", l.text) }).collect();
        (n, said, s.call, s.seed_id.clone(), s.items.clone())
    }) else {
        return Ok(false);
    };
    if n == 0 {
        return Ok(false);
    }
    let note = app.load(&seed_id).unwrap_or_default();
    let (found, gist) = extract(app, &said, call, &note, &have).await?;
    let more = with(app, key, |s| {
        // Only now are they read. `said` goes when this returns.
        s.unread.drain(..n.min(s.unread.len()));
        if !gist.is_empty() {
            s.gists.push(gist);
        }
        for mut i in found {
            i.id = s.next;
            s.next += 1;
            s.items.push(i);
        }
        !s.unread.is_empty()
    });
    changed(app);
    Ok(more.unwrap_or(false))
}

/// The outcomes in a stretch of the meeting, and what it covered in a sentence or two.
async fn extract(app: &App, said: &str, call: bool, note: &Seed, have: &[Item]) -> Result<(Vec<Item>, String)> {
    if words(said).len() < 4 {
        return Ok((vec![], String::new()));
    }
    let today = chrono::Local::now();
    let who_rule = if call {
        "`who`: \"me\" if the line saying it starts with Me; otherwise the name of the person who will do it if it was said, or \"\" if not."
    } else {
        "`who`: the name of the person who will do it if it was said, \"me\" only if it's clearly the note's author, or \"\" if it isn't clear."
    };
    let days: String = (0..14).map(|n| (today + chrono::Duration::days(n)).format("%a %Y-%m-%d").to_string()).collect::<Vec<_>>().join(", ");
    let known: String = have.iter().map(|i| format!("- {}\n", i.text)).collect();
    let prompt = format!(
        "Today is {}. Part of a meeting (\"{}\"), as a speech recognizer heard it, so expect small mistakes:\n<<<\n{said}>>>\n\n{}\
         It may be any kind of meeting: a team meeting, a 1:1, an update, a planning session or a call.\n\
         `gist`: what this part covered, in one or two plain sentences under 40 words (\"\" if it was only small talk).\n\
         `items`: what matters afterwards:\n\
         - `point`: something shared worth remembering: an update, a fact, a number or date, a plan, a concern, feedback or context. Up to 6.\n\
         - `todo`: something a person said they, or someone else, will do. Start with a verb.\n\
         - `decision`: a choice that was actually made (\"we decided\", \"let's go with\", \"we'll ship without it\"). Someone saying they'll do or look into something is a `todo`; wanting or hoping for something is a `point`.\n\
         - `question`: something left open that needs an answer.\n\
         {who_rule}\n`due`: YYYY-MM-DD if a date or day was said for it, else \"\". Look it up, don't work it out: {days}.\n\
         `text`: under 18 words, plain, with the specific names and numbers said. A to-do starts with its verb, without who does it. Small talk and greetings give nothing.",
        today.format("%Y-%m-%d (%A)"),
        note.title,
        if known.is_empty() { String::new() } else { format!("Already noted, so don't repeat:\n{known}\n") },
    );
    let schema = serde_json::json!({ "type": "object", "required": ["gist", "items"], "properties": { "gist": { "type": "string" }, "items": { "type": "array", "maxItems": 14, "items": {
        "type": "object", "required": ["kind", "text", "who", "due"],
        "properties": { "kind": { "type": "string", "enum": ["todo", "decision", "question", "point"] }, "text": { "type": "string" }, "who": { "type": "string" }, "due": { "type": "string" } }
    } } } });
    let a = app.almanac();
    let v = crate::gardener::ollama(app).chat_json(a.model(crate::almanac::Task::Writing), "You take the notes of a meeting: what it covered, what was shared, and what was agreed, decided or left open. Never invent anything that wasn't said.", &prompt, schema).await?;
    let heard = words(said);
    let facts = crate::summary::figures(&format!("{said} {}", note.title));
    let boxes: Vec<String> = note.body.lines().filter(|l| l.contains("[ ]") || l.contains("[x]")).map(crate::text::plain_inline).collect();
    let mut out: Vec<Item> = vec![];
    for x in v["items"].as_array().into_iter().flatten() {
        let get = |k: &str| x[k].as_str().unwrap_or("").trim().to_string();
        let kind = get("kind");
        let text = if kind == "todo" { bare(&get("text")) } else { get("text") };
        let w = words(&text);
        // It must be made of what was said, and be new.
        if w.len() < 2 || covered(&w, &heard) < 0.55 || !crate::summary::grounded(&text, &facts) {
            continue;
        }
        if have.iter().chain(&out).any(|i| same_todo(&i.text, &text)) || (kind == "todo" && boxes.iter().any(|b| same_todo(b, &text))) {
            continue;
        }
        let mut who = if kind == "todo" { get("who") } else { String::new() };
        if ["i", "me", "myself"].contains(&who.to_lowercase().as_str()) {
            who = "me".into();
        } else if ["others", "someone", "unknown", "we", "team", "everyone", "none", "n/a"].contains(&who.to_lowercase().as_str()) || covered(&words(&who), &heard) < 0.5 {
            who.clear();
        }
        // Only a to-do is due: a date on anything else is part of what it says.
        let due = chrono::NaiveDate::parse_from_str(&get("due"), "%Y-%m-%d").ok().filter(|_| kind == "todo").filter(|d| *d >= today.date_naive() && *d <= today.date_naive() + chrono::Duration::days(400)).map(|d| d.to_string());
        out.push(Item { id: 0, kind, text, who, due, state: "new".into() });
    }
    // The gist has to be about what was said, too.
    let gist = v["gist"].as_str().unwrap_or("").trim().to_string();
    let gist = if words(&gist).len() >= 4 && covered(&words(&gist), &heard) >= 0.35 && crate::summary::grounded(&gist, &facts) { gist } else { String::new() };
    Ok((out, gist))
}

/// "Raj will resize the warehouse" → "Resize the warehouse": who is kept apart.
fn bare(s: &str) -> String {
    static WHO: std::sync::LazyLock<regex::Regex> = std::sync::LazyLock::new(|| regex::Regex::new(r"^(?:[A-Z][\w'’.-]*(?: [A-Z][\w'’.-]*)?|[Tt]he speaker|[Ss]omeone) (?:will|is going to|are going to|needs? to|agreed to|said (?:he|she|they|I) (?:will|would)) ").expect("doer"));
    let t = WHO.replace(s.trim(), "");
    let mut c = t.chars();
    c.next().map(|f| f.to_uppercase().collect::<String>() + c.as_str()).unwrap_or_default()
}

/// The meeting is over: read the rest, sum it up, keep only the outcomes.
async fn finish(app: &App, key: u64) {
    if with(app, key, |s| s.state = State::Finishing).is_none() {
        return;
    }
    changed(app);
    let mut tries = 0;
    loop {
        match read(app, key).await {
            Ok(true) => continue,
            Ok(false) => break,
            Err(e) => {
                tries += 1;
                if tries < 2 {
                    continue;
                }
                let _ = with(app, key, |s| {
                    s.state = State::Waiting;
                    s.message = format!("The Gardener couldn't read the last part ({e}). It's waiting in memory: try again, or throw it away. Quitting Bloom throws it away.");
                });
                changed(app);
                return;
            }
        }
    }
    let Some((items, gists, minutes, call, seed_id, title, heard)) = with(app, key, |s| (s.items.clone(), std::mem::take(&mut s.gists), s.minutes, s.call, s.seed_id.clone(), s.title.clone(), s.words)) else { return };
    let items: Vec<Item> = items.into_iter().filter(|i| i.state != "dismissed").collect();
    let summary = sum_up(app, &title, &items, &gists).await;
    let o = Outcome { id: 0, seed_id: seed_id.clone(), title: title.clone(), at: now(), minutes, told_apart: call, summary, items };
    let many = |k: &str| o.items.iter().filter(|i| i.kind == k).count();
    let line = if o.items.is_empty() && o.summary.is_empty() {
        format!("{minutes} min, {heard} words heard. Nothing the Gardener could note.")
    } else {
        format!("A summary, {} key points, {} to-dos, {} decisions and {} open questions to look over. The words themselves are gone.", many("point"), many("todo"), many("decision"), many("question"))
    };
    {
        let ix = app.index.lock().unwrap_or_else(|p| p.into_inner());
        let saved = serde_json::to_string(&o).map_err(crate::error::Error::from).and_then(|j| Ok(ix.db.execute("INSERT INTO meeting_outcomes (seed_id, json, at) VALUES (?1, ?2, ?3)", rusqlite::params![seed_id, j, o.at])?));
        if let Err(e) = saved {
            drop(ix);
            let _ = with(app, key, |s| {
                s.state = State::Waiting;
                s.message = format!("Couldn't save the outcomes: {e}");
            });
            changed(app);
            return;
        }
        let _ = ix.add_outcome(&format!("meeting:{seed_id}"), &format!("🎙 {title}"), &line, Some(&serde_json::json!({ "kind": "seed", "id": seed_id })));
        let _ = ix.log_work("tool", 1.0);
    }
    *lock(&app.listen.session) = None;
    changed(app);
    app.emit("garden-changed");
}

async fn sum_up(app: &App, title: &str, items: &[Item], gists: &[String]) -> String {
    if gists.is_empty() && items.is_empty() {
        return String::new();
    }
    let list: String = items.iter().map(|i| format!("- {}{}: {}\n", i.kind, if i.who.is_empty() { String::new() } else { format!(" ({})", i.who) }, i.text)).collect();
    let covered: String = gists.iter().map(|g| format!("- {g}\n")).collect();
    let prompt = format!(
        "The meeting \"{title}\".\nWhat it covered, part by part:\n{covered}\nWhat came out of it:\n{list}\n\
         Sum it up in two to four plain sentences under 80 words: what it was about, the main things shared, and anything decided or agreed. \
         Say who decided or agreed only if it's clear above; don't call two people \"the team\". Only use what's above."
    );
    let schema = serde_json::json!({ "type": "object", "properties": { "summary": { "type": "string" } }, "required": ["summary"] });
    let a = app.almanac();
    let facts = crate::summary::figures(&format!("{covered}{list}"));
    let o = crate::gardener::ollama(app);
    for _ in 0..2 {
        let got = o.chat_json(a.model(crate::almanac::Task::Writing), "You sum up meetings plainly. Never invent anything.", &prompt, schema.clone()).await;
        let s = got.ok().and_then(|v| v["summary"].as_str().map(|s| s.trim().to_string())).unwrap_or_default();
        if !s.is_empty() && crate::summary::grounded(&s, &facts) {
            return s;
        }
    }
    fallback_summary(gists, items)
}

/// A summary without the model: what each part covered (already checked
/// against what was said), or else the first few key points.
fn fallback_summary(gists: &[String], items: &[Item]) -> String {
    let end = |t: &str| if t.ends_with(['.', '!', '?']) { t.to_string() } else { format!("{t}.") };
    if !gists.is_empty() {
        return gists.iter().take(4).map(|g| end(g.trim())).collect::<Vec<_>>().join(" ");
    }
    let points: Vec<String> = items.iter().filter(|i| i.kind == "point").take(3).map(|i| end(i.text.trim())).collect();
    if points.is_empty() { String::new() } else { format!("Covered: {}", points.join(" ")) }
}

pub fn stop(app: &App) {
    if let Some(s) = lock(&app.listen.session).as_mut() {
        s.stdin = None;
        if s.state != State::Waiting {
            s.state = State::Finishing;
        }
    }
    changed(app);
}

/// Tries again to read what was waiting.
pub async fn retry(app: &App) {
    let key = lock(&app.listen.session).as_ref().filter(|s| s.state == State::Waiting).map(|s| s.key);
    if let Some(k) = key {
        finish(app, k).await;
    }
}

/// Stops and keeps nothing.
pub fn discard(app: &App) {
    *lock(&app.listen.session) = None;
    changed(app);
}

/// A live suggestion: "added" or "dismissed".
pub fn decide(app: &App, item: u64, state: &str) {
    if let Some(i) = lock(&app.listen.session).as_mut().and_then(|s| s.items.iter_mut().find(|i| i.id == item)) {
        i.state = state.into();
    }
    changed(app);
}

/// The outcomes still waiting on a note.
pub fn outcome(app: &App, seed_id: &str) -> Result<Option<Outcome>> {
    let ix = app.index.lock().unwrap_or_else(|p| p.into_inner());
    let mut q = ix.db.prepare("SELECT id, json FROM meeting_outcomes WHERE seed_id = ?1 AND done = 0 ORDER BY id DESC LIMIT 1")?;
    let row = q.query_map([seed_id], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?)))?.next().transpose()?;
    Ok(row.and_then(|(id, j)| serde_json::from_str::<Outcome>(&j).ok().map(|o| Outcome { id, ..o })))
}

pub fn outcome_done(app: &App, id: i64) -> Result<()> {
    let ix = app.index.lock().unwrap_or_else(|p| p.into_inner());
    ix.db.execute("UPDATE meeting_outcomes SET done = 1 WHERE id = ?1", [id])?;
    Ok(())
}

/// The note a meeting should go in: the open one if it's for a meeting (or
/// you're writing in it), else the calendar's current meeting, else a new one.
pub async fn note_for(app: &App, open: Option<&str>) -> Result<Seed> {
    if let Some(s) = open.and_then(|id| app.load(id).ok()) {
        let writing = chrono::DateTime::parse_from_rfc3339(&s.updated).is_ok_and(|t| (chrono::Utc::now() - t.with_timezone(&chrono::Utc)).num_minutes() < 30);
        if writing || crate::prep::context(app, &s).kind != "note" {
            return Ok(s);
        }
    }
    if let Some(e) = app.current_event().await.ok().flatten() {
        if let Some(s) = app.live_seeds().into_iter().find(|s| s.soil.event.as_ref().is_some_and(|x| x.id == e.id)) {
            return Ok(s);
        }
        return app.create(false, Some(e), None).await;
    }
    let s = app.create(false, None, None).await?;
    app.update(&s.id, |s| {
        s.title = format!("Meeting · {}", chrono::Local::now().format("%b %-d, %-I:%M %p"));
        s.title_from = Some(TITLE_YOURS.into());
        s.markers = vec!["meeting".into()];
        Ok(())
    })
}

fn app_name(bundle: &str) -> &str {
    const NAMES: &[(&str, &str)] = &[
        ("us.zoom", "Zoom"),
        ("com.microsoft.teams", "Teams"),
        ("com.tinyspeck", "Slack"),
        ("com.cisco.webex", "Webex"),
        ("Cisco-Systems", "Webex"),
        ("com.apple.FaceTime", "FaceTime"),
        ("com.apple.avconferenced", "FaceTime"),
        ("com.google.Chrome", "Chrome"),
        ("com.microsoft.edgemac", "Edge"),
        ("company.thebrowser", "Arc"),
        ("org.mozilla", "Firefox"),
        ("com.apple.WebKit", "Safari"),
        ("com.apple.Safari", "Safari"),
        ("com.hnc.Discord", "Discord"),
        ("org.whispersystems", "Signal"),
        ("net.whatsapp", "WhatsApp"),
    ];
    NAMES.iter().find(|(k, _)| bundle.starts_with(k)).map_or("Another app", |(_, n)| n)
}

/// For as long as Bloom runs: notices calls (which app has the microphone, never
/// what's said), offers to transcribe, and stops when the call does.
pub async fn watch(app: Arc<App>, prompt: impl Fn(serde_json::Value, bool)) {
    loop {
        // Even if it never offers, it still has to notice when a call you are transcribing ends.
        let wanted = |a: &crate::almanac::Almanac| a.listen.on && (a.listen.prompt != "never" || lock(&app.listen.session).is_some());
        if !wanted(&app.almanac()) {
            lock(&app.listen.apps).clear();
            tokio::time::sleep(Duration::from_secs(5)).await;
            continue;
        }
        let Ok((_child, _stdin, mut lines)) = helper(&["watch"]) else {
            tokio::time::sleep(Duration::from_secs(300)).await;
            continue;
        };
        let mut tick = tokio::time::interval(Duration::from_secs(1));
        let (mut since, mut offered) = (Instant::now(), false);
        loop {
            tokio::select! {
                line = lines.next_line() => {
                    let Ok(Some(line)) = line else { tokio::time::sleep(Duration::from_secs(60)).await; break };
                    let Ok(v) = serde_json::from_str::<serde_json::Value>(&line) else { continue };
                    if v["type"] != "mic" { continue }
                    let on: Vec<String> = v["apps"].as_array().into_iter().flatten().filter_map(|x| x.as_str()).map(|b| app_name(b).to_string()).collect();
                    let mut apps = lock(&app.listen.apps);
                    if apps.is_empty() != on.is_empty() { since = Instant::now(); }
                    if !on.is_empty() {
                        if let Some(s) = lock(&app.listen.session).as_mut() { s.during_call = true; }
                    }
                    *apps = on;
                }
                _ = tick.tick() => {
                    let a = app.almanac();
                    if !wanted(&a) { break }
                    let apps = lock(&app.listen.apps).clone();
                    let busy = lock(&app.listen.session).as_ref().map(|s| s.during_call && matches!(s.state, State::On | State::Starting));
                    if apps.is_empty() {
                        if since.elapsed() > CALL_OVER {
                            offered = false;
                            if busy == Some(true) { stop(&app); }
                        }
                    } else if !offered && a.listen.prompt != "never" && busy.is_none() && since.elapsed() > Duration::from_secs(4) {
                        offered = true;
                        let always = a.listen.prompt == "always";
                        prompt(serde_json::json!({ "app": apps[0], "start": always }), always);
                    } else if busy.is_some() {
                        offered = true; // you stopped it yourself: don't ask again this call
                    }
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn session(call: bool) -> Session {
        Session { key: 1, seed_id: String::new(), title: String::new(), started: Instant::now(), started_at: String::new(), minutes: 0, state: State::On, message: String::new(), call, during_call: false, unread: vec![], partial: HashMap::new(), words: 0, items: vec![], gists: vec![], next: 1, read_at: Instant::now(), stdin: None }
    }

    #[test]
    fn speakers_heard_twice_count_once_as_theirs() {
        let mut s = session(true);
        s.said(false, "I can send the Astronomer numbers on Monday");
        s.said(true, "I can send the astronomer numbers Monday");
        assert_eq!(s.unread.len(), 1);
        s.said(true, "Great, I'll update the budget");
        s.said(true, "We should freeze deploys over the holidays");
        s.said(false, "We should freeze deploys over the holidays.");
        let who: Vec<bool> = s.unread.iter().map(|l| l.me).collect();
        assert_eq!(who, [false, true, false]);
    }

    #[test]
    fn a_meeting_always_gets_a_summary() {
        let item = |kind: &str, text: &str| Item { id: 0, kind: kind.into(), text: text.into(), who: String::new(), due: None, state: "new".into() };
        assert_eq!(fallback_summary(&["Migration status and costs".into(), "New hires in January.".into()], &[]), "Migration status and costs. New hires in January.");
        assert_eq!(fallback_summary(&[], &[item("todo", "Write notes"), item("point", "Churn fell to 2%")]), "Covered: Churn fell to 2%.");
        assert_eq!(fallback_summary(&[], &[]), "");
    }

    #[test]
    fn todos_start_with_the_verb() {
        assert_eq!(bare("Raj will resize the transform warehouse."), "Resize the transform warehouse.");
        assert_eq!(bare("Speaker will send Dana the forecast"), "Send Dana the forecast");
        assert_eq!(bare("Send Dana the forecast"), "Send Dana the forecast");
    }

    #[test]
    fn apps_have_names() {
        assert_eq!(app_name("us.zoom.xos"), "Zoom");
        assert_eq!(app_name("com.google.Chrome.helper"), "Chrome");
        assert_eq!(app_name("x.y"), "Another app");
    }

    /// The whole path with the real model, from an audio file (no microphone):
    /// `BLOOM_LISTEN=<helper> BLOOM_TRY_AUDIO=<file> cargo test try_listen -- --ignored --nocapture`
    #[test]
    #[ignore]
    fn try_listen() {
        let Ok(audio) = std::env::var("BLOOM_TRY_AUDIO") else { return };
        let dir = tempfile::tempdir().unwrap();
        let mut almanac = crate::almanac::Almanac { garden_path: dir.path().join("g").to_string_lossy().into(), chat_model: std::env::var("BLOOM_TRY_MODEL").unwrap_or("qwen3.5:9b".into()), ..Default::default() };
        if let Ok(url) = std::env::var("BLOOM_TRY_OLLAMA") {
            almanac.ollama_url = url;
        }
        almanac.listen.on = true;
        let app = Arc::new(App::new(almanac, crate::index::Index::open(&dir.path().join("i.sqlite3")).unwrap()).unwrap());
        tauri::async_runtime::block_on(async {
            let s = app.create(false, None, None).await.unwrap();
            // BLOOM_TRY_REALTIME: heard as fast as in a meeting, to see what shows up while it's going.
            let realtime = std::env::var("BLOOM_TRY_REALTIME").is_ok();
            let mut args = vec!["file", audio.as_str(), "--locale", "en_US"];
            if realtime {
                args.push("--realtime");
            }
            run(app.clone(), &s.id, &args).unwrap();
            let start = Instant::now();
            let mut shown = 0;
            for _ in 0..600 {
                tokio::time::sleep(Duration::from_millis(500)).await;
                match status(&app) {
                    None => break,
                    Some(st) if st.state == State::Waiting => panic!("{}", st.message),
                    Some(st) => {
                        for i in st.items.iter().skip(shown) {
                            println!("{:>3}s {:?}: {} {}", start.elapsed().as_secs(), st.state, i.kind, i.text);
                        }
                        shown = st.items.len();
                    }
                }
            }
            let o = outcome(&app, &s.id).unwrap().expect("outcomes");
            println!("{}", serde_json::to_string_pretty(&o).unwrap());
            // Nothing that was said is left on disk: only the outcomes.
            for f in std::fs::read_dir(dir.path()).unwrap().flatten().filter(|f| f.path().is_file()) {
                let raw = String::from_utf8_lossy(&std::fs::read(f.path()).unwrap()).to_lowercase();
                assert!(!raw.contains("coffee machine"), "the transcript was saved in {:?}", f.path());
            }
        });
    }
}
