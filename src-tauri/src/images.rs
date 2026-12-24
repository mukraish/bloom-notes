//! **Pictures in notes, read.** Every picture's words are read with the
//! Mac's own text recognition: on this Mac, offline, whatever model you use.
//! When the model can see pictures, it also says in a line or two what the
//! picture shows. Both are kept beside the picture
//! (`attachments/<file>.seen.json`), never written into your note, and search
//! finds a note by them. A picture in a private note is described only by a
//! model on this Mac.

use crate::app::App;
use crate::error::Result;
use base64::Engine;
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::sync::{LazyLock, RwLock};

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
pub struct Seen {
    /// The words in the picture, as written.
    pub text: String,
    /// What the picture shows, in a sentence or two; empty when no model could say.
    pub description: String,
    /// Why there's no description, when there isn't one.
    #[serde(default)]
    pub why_not: String,
    /// The model that described it.
    #[serde(default)]
    pub model: String,
    pub read_at: String,
    /// You changed the words or the description: reading it again asks first.
    #[serde(default)]
    pub edited: bool,
}

/// Where the garden is, for search to find a picture's words.
static ROOT: RwLock<Option<PathBuf>> = RwLock::new(None);

pub fn set_root(root: &Path) {
    *ROOT.write().unwrap_or_else(|p| p.into_inner()) = Some(root.to_path_buf());
}

const PICTURES: &[&str] = &["png", "jpg", "jpeg", "gif", "webp", "heic", "heif", "tif", "tiff", "bmp"];

pub fn is_picture(rel: &str) -> bool {
    rel.rsplit_once('.').is_some_and(|(_, e)| PICTURES.contains(&e.to_lowercase().as_str()))
}

fn mime(rel: &str) -> &'static str {
    match rel.rsplit_once('.').map(|(_, e)| e.to_lowercase()).as_deref() {
        Some("jpg" | "jpeg") => "image/jpeg",
        Some("gif") => "image/gif",
        Some("webp") => "image/webp",
        Some("heic" | "heif") => "image/heic",
        Some("tif" | "tiff") => "image/tiff",
        Some("bmp") => "image/bmp",
        _ => "image/png",
    }
}

fn sidecar(root: &Path, rel: &str) -> PathBuf {
    root.join(format!("{rel}.seen.json"))
}

pub fn load(root: &Path, rel: &str) -> Option<Seen> {
    serde_json::from_str(&std::fs::read_to_string(sidecar(root, rel)).ok()?).ok()
}

pub fn save(root: &Path, rel: &str, seen: &Seen) -> Result<()> {
    std::fs::write(sidecar(root, rel), serde_json::to_string_pretty(seen)?)?;
    Ok(())
}

/// The pictures a note shows: `![…](attachments/…png)`.
pub fn pictures_in(body: &str) -> Vec<String> {
    static PIC: LazyLock<regex::Regex> = LazyLock::new(|| regex::Regex::new(r"!\[[^\]]*\]\((attachments/[^)\s]+)\)").unwrap());
    let mut out: Vec<String> = vec![];
    for c in PIC.captures_iter(body) {
        let rel = c[1].to_string();
        if is_picture(&rel) && !out.contains(&rel) {
            out.push(rel);
        }
    }
    out
}

/// What a note's pictures say and show, for search.
pub fn words_in(body: &str) -> String {
    let pics = pictures_in(body);
    if pics.is_empty() {
        return String::new();
    }
    let Some(root) = ROOT.read().unwrap_or_else(|p| p.into_inner()).clone() else { return String::new() };
    pics.iter()
        .filter_map(|rel| load(&root, rel))
        .map(|s| format!("{}\n{}", s.description, s.text).trim().to_string())
        .filter(|s| !s.is_empty())
        .collect::<Vec<_>>()
        .join("\n")
}

/// One picture at a time: they share the model, and a note opened twice
/// shouldn't read the same picture twice.
static READING: LazyLock<tokio::sync::Mutex<()>> = LazyLock::new(|| tokio::sync::Mutex::new(()));

const SYSTEM: &str = "You describe pictures that someone put in their notes, so they can find them again by searching. \
    Say only what you can see. Never guess names, numbers or words you can't read.";

const ASK: &str = "What is this picture? Say what kind of picture it is (a whiteboard, a slide, a chart, a diagram, a screenshot \
    of an app or an email, a photo of a document, a photo) and what it shows, in one to three short sentences. Name the people, \
    products, places and numbers you can read. Don't copy out all the text in it. Start with the thing itself, like \
    \"Slide listing…\" or \"Photo of…\", never \"This is\" or \"The image shows\".";

/// Reads a picture: its words always, a description when a model can see it.
/// Kept, so this happens once; `again` reads it afresh.
pub async fn see(app: &App, rel: &str, again: bool) -> Result<Seen> {
    let path = app.attachment_path(rel)?;
    if !is_picture(rel) {
        crate::bail!("That isn't a picture.");
    }
    let root = app.almanac().garden_root();
    let _one = READING.lock().await;
    if let Some(s) = load(&root, rel).filter(|_| !again) {
        return Ok(s);
    }
    let file = path.clone();
    let text = tokio::task::spawn_blocking(move || read_text(&file)).await.map_err(|e| crate::error::Error::msg(e.to_string()))??;
    let (description, model, why_not) = match describe(app, rel, &path).await {
        Ok((d, m)) => (d, m, String::new()),
        Err(why) => (String::new(), String::new(), why),
    };
    let seen = Seen { text, description, why_not, model, read_at: crate::app::now(), edited: false };
    save(&root, rel, &seen)?;
    app.reindex_showing(rel)?;
    Ok(seen)
}

/// Your own words for a picture, kept over what was read.
pub fn correct(app: &App, rel: &str, text: &str, description: &str) -> Result<Seen> {
    app.attachment_path(rel)?;
    let root = app.almanac().garden_root();
    let mut seen = load(&root, rel).unwrap_or_else(|| Seen { read_at: crate::app::now(), ..Default::default() });
    seen.text = text.trim().to_string();
    seen.description = description.trim().to_string();
    seen.edited = true;
    save(&root, rel, &seen)?;
    app.reindex_showing(rel)?;
    Ok(seen)
}

/// What the model says the picture shows, or why it can't.
async fn describe(app: &App, rel: &str, path: &Path) -> std::result::Result<(String, String), String> {
    let a = app.almanac();
    let model = a.model(crate::almanac::Task::Writing).to_string();
    // An online model sees the picture only if every note showing it may be read.
    if a.online() {
        let mut showing = app.notes_showing(rel);
        // Just pasted: the note may not be saved yet.
        for _ in 0..5 {
            if !showing.is_empty() {
                break;
            }
            tokio::time::sleep(std::time::Duration::from_millis(800)).await;
            showing = app.notes_showing(rel);
        }
        if showing.is_empty() || !showing.iter().all(|s| app.may_read(s)) {
            return Err("It's in a private note, so its words were read here on your Mac and it wasn't sent to an online AI to describe.".into());
        }
    }
    let o = crate::gardener::ollama(app);
    if !o.can_see(&model).await {
        return Err(format!("{model} can't look at pictures, so only the words in it were read. A model with vision, like qwen3.5, can describe it too."));
    }
    let bytes = std::fs::read(path).map_err(|e| e.to_string())?;
    if bytes.len() > 15 * 1024 * 1024 {
        return Err("It's too big to describe (over 15 MB); its words were read.".into());
    }
    let data = base64::engine::general_purpose::STANDARD.encode(&bytes);
    let said = o.see(&model, SYSTEM, ASK, mime(rel), &data).await.map_err(|e| format!("Couldn't describe it: {e}"))?;
    Ok((plainly(&said), model))
}

/// "This is a photo of a board…" says "Photo of a board…".
fn plainly(said: &str) -> String {
    static LEAD: LazyLock<regex::Regex> =
        LazyLock::new(|| regex::Regex::new(r"(?i)^(this is|this image (is|shows)|the image (is|shows)|the picture (is|shows)|this picture (is|shows)|here is|it is|it's)\s+").unwrap());
    let t = said.trim();
    let rest = LEAD.replace(t, "");
    if rest.len() == t.len() {
        return t.to_string();
    }
    let mut c = rest.chars();
    c.next().map(|f| f.to_uppercase().collect::<String>() + c.as_str()).unwrap_or_default()
}

/// The words in a picture, top to bottom, read by macOS (the Vision framework).
#[cfg(target_os = "macos")]
pub fn read_text(path: &Path) -> Result<String> {
    use objc2::rc::{autoreleasepool, Allocated, Retained};
    use objc2::runtime::{AnyClass, AnyObject, Bool};
    use objc2::msg_send;
    use objc2_foundation::{NSArray, NSDictionary, NSError, NSString, NSURL};

    #[link(name = "Vision", kind = "framework")]
    extern "C" {}

    autoreleasepool(|_| {
        let (Some(handler_class), Some(request_class)) = (AnyClass::get(c"VNImageRequestHandler"), AnyClass::get(c"VNRecognizeTextRequest")) else {
            crate::bail!("This Mac can't read text in pictures.");
        };
        // SAFETY: the selectors and argument types are those of Apple's
        // Vision API (VNImageRequestHandler, VNRecognizeTextRequest).
        unsafe {
            let url = NSURL::fileURLWithPath(&NSString::from_str(&path.to_string_lossy()));
            let options = NSDictionary::<NSString, AnyObject>::new();
            let handler: Allocated<AnyObject> = msg_send![handler_class, alloc];
            let handler: Retained<AnyObject> = msg_send![handler, initWithURL: &*url, options: &*options];
            let request: Allocated<AnyObject> = msg_send![request_class, alloc];
            let request: Retained<AnyObject> = msg_send![request, init];
            // Accurate, not fast; with language correction.
            let _: () = msg_send![&*request, setRecognitionLevel: 0isize];
            let _: () = msg_send![&*request, setUsesLanguageCorrection: Bool::YES];
            let requests = NSArray::from_retained_slice(std::slice::from_ref(&request));
            let done: std::result::Result<(), Retained<NSError>> = msg_send![&*handler, performRequests: &*requests, error: _];
            if let Err(e) = done {
                crate::bail!("Couldn't read the picture: {}", e.localizedDescription());
            }
            let results: Option<Retained<NSArray<AnyObject>>> = msg_send![&*request, results];
            let mut lines = vec![];
            for seen in results.iter().flat_map(|r| r.iter()) {
                let best: Retained<NSArray<AnyObject>> = msg_send![&*seen, topCandidates: 1usize];
                if let Some(c) = best.firstObject() {
                    let s: Retained<NSString> = msg_send![&*c, string];
                    let s = s.to_string();
                    if !s.trim().is_empty() {
                        lines.push(s.trim().to_string());
                    }
                }
            }
            Ok(lines.join("\n"))
        }
    })
}

#[cfg(not(target_os = "macos"))]
pub fn read_text(_path: &Path) -> Result<String> {
    Ok(String::new())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_description_starts_with_what_it_shows() {
        assert_eq!(plainly("This is a photo of an electronic component."), "A photo of an electronic component.");
        assert_eq!(plainly("The image shows a whiteboard."), "A whiteboard.");
        assert_eq!(plainly("Slide listing Q1 goals."), "Slide listing Q1 goals.");
    }

    #[test]
    fn finds_the_pictures_a_note_shows() {
        let body = "Whiteboard:\n![board](attachments/2026-12-23-board-abc123.png)\n[📎 budget.xlsx](attachments/b.xlsx)\n![again](attachments/2026-12-23-board-abc123.png) ![web](https://x.com/a.png)";
        assert_eq!(pictures_in(body), vec!["attachments/2026-12-23-board-abc123.png"]);
        assert!(is_picture("attachments/a.JPG") && !is_picture("attachments/a.pdf"));
    }

    #[test]
    fn a_pictures_words_are_kept_beside_it_and_searchable() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(dir.path().join("attachments")).unwrap();
        let rel = "attachments/board.png";
        save(dir.path(), rel, &Seen { text: "Q1 GovCloud\nQ2 Omni".into(), description: "A whiteboard roadmap.".into(), read_at: "now".into(), ..Default::default() }).unwrap();
        assert_eq!(load(dir.path(), rel).unwrap().text, "Q1 GovCloud\nQ2 Omni");
        set_root(dir.path());
        let words = words_in("Plan:\n![board](attachments/board.png)");
        assert!(words.contains("whiteboard roadmap") && words.contains("Q2 Omni"), "{words}");
        assert_eq!(words_in("no pictures here"), "");
    }

    /// The Mac's text recognition on a real picture: BLOOM_TRY_PICTURE=path.
    #[test]
    #[ignore]
    fn try_reading_a_picture() {
        let Ok(p) = std::env::var("BLOOM_TRY_PICTURE") else { return };
        println!("{}", read_text(Path::new(&p)).unwrap());
    }
}
