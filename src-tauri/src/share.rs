//! A copy of your notes to hand to someone else: notes anyone may read are
//! plain Markdown, and private ones, if you include them, are encrypted with a
//! key made for that one copy. Whoever has the folder but not the key can see
//! how many locked notes there are, and nothing else about them.
//!
//! The copy never holds what you keep about people, your conversations with
//! the Gardener, or the key to your own backup.

use crate::app::App;
use crate::error::Result;
use crate::model::{Seed, Soil};
use crate::workflows::Scope;
use crate::sealed::{self, Key};
use regex::Regex;
use serde::Serialize;
use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::LazyLock;

/// Tells Bloom what the folder is.
const ABOUT: &str = "READ ME FIRST.md";

#[derive(Debug, Clone, Serialize)]
pub struct Looks {
    pub id: String,
    pub title: String,
    pub why: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct Plan {
    pub open: Vec<(String, String)>,
    /// Encrypted if you include them, left out if you don't.
    pub private: Vec<(String, String)>,
    /// Would be readable, and look like they shouldn't be.
    pub sensitive: Vec<Looks>,
}

#[derive(Debug, Clone, Serialize)]
pub struct Shared {
    pub path: String,
    pub open: usize,
    pub locked: usize,
    /// Shown once, kept nowhere.
    pub key: Option<String>,
}

#[derive(Debug, Clone, Serialize, Default)]
pub struct Opened {
    pub added: usize,
    pub already: usize,
    /// Locked files: notes, and the pictures in them.
    pub locked: usize,
}

fn title(s: &Seed) -> String {
    if s.title.trim().is_empty() { "Untitled".into() } else { s.title.clone() }
}

/// The notes in a scope, split into readable and private. Drafts go nowhere.
fn pick(app: &App, scope: &Scope) -> Result<(Vec<Seed>, Vec<Seed>)> {
    let root = app.almanac().garden_root();
    let hidden: HashSet<String> = sealed::private_paths(&root, None).into_iter().collect();
    let ids: Option<HashSet<String>> = match scope {
        Scope::All => None,
        Scope::Bed(k) => Some(app.seeds_in(k)?.into_iter().map(|s| s.id).collect()),
        Scope::Theme(t) => Some(app.theme(t)?.seeds.into_iter().map(|s| s.id).collect()),
        Scope::Farmer(f) => Some(app.farmer(f)?.seeds.into_iter().map(|s| s.id).collect()),
    };
    let all = app.live_seeds().into_iter().filter(|s| ids.as_ref().is_none_or(|ids| ids.contains(&s.id)) && !s.composted && !crate::app::is_draft(s) && !s.body.trim().is_empty());
    Ok(all.partition(|s| App::shareable(s) && !hidden.contains(&s.path)))
}

pub fn plan(app: &App, scope: &Scope) -> Result<Plan> {
    let (open, private) = pick(app, scope)?;
    let looks = crate::sensitive::found(app);
    let names = |v: &[Seed]| v.iter().map(|s| (s.id.clone(), title(s))).collect();
    Ok(Plan {
        sensitive: open.iter().filter_map(|s| looks.iter().find(|(l, _)| l.id == s.id)).map(|(s, why)| Looks { id: s.id.clone(), title: title(s), why: why.clone() }).collect(),
        open: names(&open),
        private: names(&private),
    })
}

static CHIP: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\[(@[^\]]+)\]\(person:[^)]*\)").expect("chip"));
static LINK: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\[\[([^\[\]\n|#]+)([^\[\]\n]*)\]\]").expect("link"));
static FILES: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\]\(<?(attachments/[^)>\s]+)>?").expect("files"));

/// The note as someone else gets it: what it says, without what Bloom knows
/// around it (addresses, meeting details, suggestions, links to other notes).
/// Names of private notes are taken out of readable ones.
fn clean(s: &Seed, included: &HashSet<&str>, secret: &[String]) -> Seed {
    let body = CHIP.replace_all(&s.body, "$1");
    let body = LINK.replace_all(&body, |c: &regex::Captures| if secret.iter().any(|t| crate::links::same(t, &c[1])) { "(a private note)".to_string() } else { c[0].to_string() }).into_owned();
    Seed {
        id: s.id.clone(),
        title: s.title.clone(),
        title_from: s.title_from.clone(),
        created: s.created.clone(),
        updated: s.updated.clone(),
        plot: s.plot.clone(),
        bed: s.bed.clone(),
        markers: s.markers.clone(),
        vines: s.vines.iter().filter(|v| included.contains(v.as_str())).cloned().collect(),
        private: s.private,
        soil: Soil::default(),
        body,
        ..Default::default()
    }
}

fn files_in(body: &str) -> Vec<String> {
    FILES.captures_iter(body).map(|c| c[1].replace("%20", " ")).filter(|f| !f.split('/').any(|p| p == ".." || p.is_empty())).collect()
}

/// Makes the copy in a new folder inside `into`.
pub fn make(app: &App, scope: &Scope, include_private: bool, leave_out: &[String], into: &Path) -> Result<Shared> {
    let (open, private) = pick(app, scope)?;
    let open: Vec<Seed> = open.into_iter().filter(|s| !leave_out.contains(&s.id)).collect();
    let locked = if include_private { private.as_slice() } else { &[] };
    if open.is_empty() && locked.is_empty() {
        crate::bail!("There's nothing to share there.");
    }
    if !into.is_dir() {
        crate::bail!("That folder isn't there: {}", into.display());
    }
    // Inside the garden it would be read as more notes, and backed up.
    let root = app.almanac().garden_root();
    if std::fs::canonicalize(into)?.starts_with(std::fs::canonicalize(&root)?) {
        crate::bail!("Pick a folder outside your notes.");
    }
    let stem = format!("Bloom notes {}", chrono::Local::now().format("%Y-%m-%d"));
    let to = std::iter::once(stem.clone()).chain((2..).map(|n| format!("{stem} ({n})"))).map(|n| into.join(n)).find(|p| !p.exists()).expect("a free name");
    let made = write(app, &root, &to, &open, locked);
    if made.is_err() {
        // Ours, and only half there.
        let _ = std::fs::remove_dir_all(&to);
    }
    made
}

fn write(app: &App, root: &Path, to: &Path, open: &[Seed], locked: &[Seed]) -> Result<Shared> {
    std::fs::create_dir_all(to)?;
    // Every private note's name, not just those in this scope, and any left out.
    let secret: Vec<String> = app.live_seeds().iter().filter(|s| !open.iter().any(|o| o.id == s.id) && !s.title.trim().is_empty()).map(|s| s.title.clone()).collect();
    let readable: HashSet<&str> = open.iter().map(|s| s.id.as_str()).collect();
    let everything: HashSet<&str> = open.iter().chain(locked).map(|s| s.id.as_str()).collect();
    let copy = crate::garden::Garden { root: to.to_path_buf() };
    for s in open {
        copy.write(&mut clean(s, &readable, &secret))?;
        for f in files_in(&s.body) {
            if let Ok(bytes) = std::fs::read(root.join(&f)) {
                std::fs::create_dir_all(to.join("attachments"))?;
                std::fs::write(to.join(&f), bytes)?;
            }
        }
    }
    let mut key = None;
    if !locked.is_empty() {
        let k = Key::new();
        let mut files = HashSet::new();
        for s in locked {
            let mut c = clean(s, &everything, &[]);
            // A 1:1 is private without being marked; whoever opens it should have it marked.
            c.private = true;
            let rel = copy.home_for(&c).to_string_lossy().into_owned();
            sealed::put_in(to, &k, &rel, crate::garden::render(&c)?.as_bytes())?;
            files.extend(files_in(&s.body));
        }
        for f in files {
            if let Ok(bytes) = std::fs::read(root.join(&f)) {
                sealed::put_in(to, &k, &f, &bytes)?;
            }
        }
        key = Some(k.to_text());
    }
    let more = if locked.is_empty() { String::new() } else { format!("\n\n{} more are locked, in `{}`. To read them, ask whoever sent this for the key, then in Bloom choose Settings → Backup & privacy → Open notes someone shared.", locked.len(), sealed::DIR) };
    std::fs::write(to.join(ABOUT), format!("# Shared notes\n\nThese {} notes are plain Markdown: any text editor opens them.{more}\n", open.len()))?;
    Ok(Shared { path: to.to_string_lossy().into_owned(), open: open.len(), locked: locked.len(), key })
}

/// Adds notes someone shared to yours. Without the key you get the readable
/// ones; come back with it for the rest. Ones you already have are left alone.
pub fn open(app: &App, from: &Path, key: Option<&str>) -> Result<Opened> {
    // A copy made for you, or a whole backup repository you were given.
    let repo = from.join(".git").exists();
    if !repo && !from.join(ABOUT).is_file() {
        crate::bail!("That isn't a folder of shared Bloom notes. Pick the one with “{ABOUT}” in it.");
    }
    let mut files: Vec<(String, Vec<u8>)> = vec![];
    let mut dirs: Vec<PathBuf> = vec![from.to_path_buf()];
    while let Some(d) = dirs.pop() {
        for e in std::fs::read_dir(&d)?.flatten() {
            let (p, kind) = (e.path(), e.file_type()?);
            // Links could point anywhere on this Mac.
            if kind.is_symlink() || e.file_name().to_string_lossy().starts_with(['_', '.']) {
                continue;
            }
            if kind.is_dir() {
                // What they threw away isn't for you.
                if e.file_name() != "compost" {
                    dirs.push(p);
                }
            } else if let Ok(rel) = p.strip_prefix(from) {
                if rel != Path::new(ABOUT) {
                    files.push((rel.to_string_lossy().into_owned(), std::fs::read(&p)?));
                }
            }
        }
    }
    let mut out = Opened::default();
    match key.map(str::trim).filter(|k| !k.is_empty()) {
        Some(k) => {
            let k = sealed::typed_key(from, k).map_err(|_| crate::error::Error::msg("That key doesn't open these notes. Each shared copy has its own."))?;
            files.extend(sealed::all_in(from, &k)?);
        }
        None => out.locked = sealed::count_in(from),
    }
    let root = app.almanac().garden_root();
    for (rel, bytes) in files {
        if let Some(name) = rel.strip_prefix("attachments/").filter(|n| !n.contains('/') && !n.starts_with('.')) {
            let to = root.join("attachments").join(name);
            if !to.exists() {
                std::fs::create_dir_all(root.join("attachments"))?;
                std::fs::write(to, bytes)?;
            }
            continue;
        }
        if rel.starts_with("compost/") || rel.split('/').any(|p| p.starts_with('_')) {
            continue;
        }
        let Some(s) = rel.ends_with(".md").then(|| String::from_utf8(bytes).ok()).flatten().and_then(|t| crate::garden::parse(&t).ok()) else { continue };
        if s.id.is_empty() || s.id.len() > 40 || !s.id.chars().all(|c| c.is_ascii_alphanumeric()) {
            continue;
        }
        // Into Unsorted: their topics aren't yours.
        let s = Seed { plot: None, bed: None, path: String::new(), soil: Soil { people: crate::text::people(&s.body), jira: crate::text::jira_keys(&s.body), ..Default::default() }, ..s };
        if app.add_shared(s)? { out.added += 1 } else { out.already += 1 }
    }
    app.emit("garden-changed");
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::almanac::Almanac;
    use crate::index::Index;

    fn garden(dir: &Path) -> App {
        App::new(Almanac { garden_path: dir.to_string_lossy().into(), ollama_url: "http://127.0.0.1:9".into(), ..Default::default() }, Index::in_memory().unwrap()).unwrap()
    }

    fn all_bytes(dir: &Path) -> String {
        let mut out = String::new();
        for e in std::fs::read_dir(dir).unwrap().flatten() {
            out += &format!("{}\n", e.file_name().to_string_lossy());
            // Encrypted text is random: a short word can turn up in it by chance.
            if e.file_name().to_string_lossy().ends_with(".sealed") {
                continue;
            }
            out += &if e.path().is_dir() { all_bytes(&e.path()) } else { String::from_utf8_lossy(&std::fs::read(e.path()).unwrap()).into_owned() };
        }
        out
    }

    #[test]
    fn a_copy_gives_away_nothing_private_without_its_key() {
        let t = tempfile::tempdir().unwrap();
        let (mine, theirs, out) = (t.path().join("mine"), t.path().join("theirs"), t.path().join("out"));
        std::fs::create_dir_all(&out).unwrap();
        let app = garden(&mine);
        let pic = app.save_attachment("payslip.png", b"PAYSLIP").unwrap();
        let add = |id: &str, title: &str, body: &str, private: bool| {
            let mut s = Seed { id: id.into(), title: title.into(), title_from: Some("you".into()), created: "2026-12-01T10:00:00Z".into(), updated: "2026-12-01T10:00:00Z".into(), body: body.into(), private, ..Default::default() };
            s.vines = vec!["SECRETID1".into()];
            app.add_shared(s).unwrap();
        };
        add("O1", "Cutover plan", "Ask [@Sam](person:sam@secret.example). See [[Dana pay]] and [[Rollback]].", false);
        add("O2", "Rollback", "Steps.", false);
        add("O3", "Router", "Password: Tulip-4417", false);
        add("SECRETID1", "Dana pay", &format!("Dana earns 185000.\n![p]({pic})"), true);
        add("SECRETID2", "1:1 with Dana Lee", "Thinking of leaving.", false);
        std::fs::write(mine.join(crate::farmers::FILE), "# SECRETPEOPLE").unwrap();

        let p = plan(&app, &Scope::All).unwrap();
        assert_eq!((p.open.len(), p.private.len(), p.sensitive.len()), (3, 2, 1), "{p:?}");
        assert!(make(&app, &Scope::All, true, &[], &mine).is_err(), "never inside the garden");
        let made = make(&app, &Scope::All, true, &["O3".into()], &out).unwrap();
        assert_eq!((made.open, made.locked), (2, 2));
        let seen = all_bytes(Path::new(&made.path));
        for secret in ["Dana", "dana", "185000", "PAYSLIP", "payslip", "leaving", "secret.example", "SECRETPEOPLE", "Tulip", "Router", "SECRETID1", made.key.as_deref().unwrap()] {
            assert!(!seen.contains(secret), "{secret} shows in:\n{seen}");
        }
        assert!(seen.contains("Ask @Sam. See (a private note) and [[Rollback]]."), "{seen}");

        // Someone else, first without the key, then with a wrong one, then with it.
        let other = garden(&theirs);
        let from = Path::new(&made.path);
        let first = open(&other, from, None).unwrap();
        assert_eq!((first.added, first.locked), (2, 3));
        assert!(open(&other, from, Some(&Key::new().to_text())).is_err());
        let then = open(&other, from, made.key.as_deref()).unwrap();
        assert_eq!((then.added, then.already, then.locked), (2, 2, 0));
        let s = other.load("SECRETID1").unwrap();
        assert!(s.private && s.body.contains("Dana earns 185000.") && other.load("SECRETID2").unwrap().private);
        assert_eq!(std::fs::read(theirs.join(&pic)).unwrap(), b"PAYSLIP");

        // Left out altogether unless asked for, and then there's no key.
        let plain = make(&app, &Scope::All, false, &[], &out).unwrap();
        assert!(plain.key.is_none() && plain.locked == 0 && !Path::new(&plain.path).join(sealed::DIR).exists());
    }
}
