//! What you decided that isn't written in a note: suggestions you turned down
//! ("It's fine" included), nudges you snoozed, loose threads you dealt with,
//! practice schedules, and which notes were already checked for anything
//! sensitive. It's kept in the garden too, so the backup has it and your other
//! Macs follow.
//!
//! Each Mac writes only its own file, `_choices/<mac>.json`, so two never
//! clash. From the others it takes what changed since it last looked, so
//! taking something back on one Mac takes it back on the others as well (from
//! the second time it sees that Mac's file: the first time, all it can tell
//! is what's there).

use crate::app::App;
use crate::error::Result;
use serde_json::Value;
use std::collections::BTreeMap;
use std::path::Path;

pub const DIR: &str = "_choices";
/// This Mac's name for its file.
const ME: &str = "choices-me";
/// Another Mac's file as it was last time, to see what changed.
const SAW: &str = "choices-saw:";
/// The notes already checked for anything sensitive (see `sensitive`).
const CHECKED: &str = "checked";

type Choices = BTreeMap<String, BTreeMap<String, Value>>;

fn me(app: &App) -> Result<String> {
    let ix = app.index.lock().unwrap_or_else(|p| p.into_inner());
    if let Some(id) = ix.views(ME)?.and_then(|j| serde_json::from_str::<String>(&j).ok()) {
        return Ok(id);
    }
    let id = ulid::Ulid::generate().to_string().to_lowercase();
    ix.put_views(ME, &serde_json::to_string(&id)?)?;
    Ok(id)
}

fn here(app: &App) -> Result<Choices> {
    let ix = app.index.lock().unwrap_or_else(|p| p.into_inner());
    let mut c = ix.choices()?;
    let checked: BTreeMap<String, Value> = ix.views(crate::sensitive::SEEN)?.and_then(|j| serde_json::from_str(&j).ok()).unwrap_or_default();
    c.insert(CHECKED.into(), checked);
    Ok(c)
}

fn set(app: &App, kind: &str, key: &str, v: Option<&Value>) -> Result<()> {
    let ix = app.index.lock().unwrap_or_else(|p| p.into_inner());
    if kind != CHECKED {
        return ix.set_choice(kind, key, v);
    }
    let mut checked: BTreeMap<String, Value> = ix.views(crate::sensitive::SEEN)?.and_then(|j| serde_json::from_str(&j).ok()).unwrap_or_default();
    match v {
        Some(v) => checked.insert(key.to_string(), v.clone()),
        None => checked.remove(key),
    };
    ix.put_views(crate::sensitive::SEEN, &serde_json::to_string(&checked)?)
}

/// What's different from `was` to `now`: (kind, key, the new value or none).
fn changes<'a>(was: &'a Choices, now: &'a Choices) -> Vec<(&'a str, &'a str, Option<&'a Value>)> {
    static EMPTY: BTreeMap<String, Value> = BTreeMap::new();
    let mut out = vec![];
    for kind in was.keys().chain(now.keys()).collect::<std::collections::BTreeSet<_>>() {
        let (w, n) = (was.get(kind).unwrap_or(&EMPTY), now.get(kind).unwrap_or(&EMPTY));
        out.extend(n.iter().filter(|(k, v)| w.get(*k) != Some(*v)).map(|(k, v)| (kind.as_str(), k.as_str(), Some(v))));
        out.extend(w.keys().filter(|k| !n.contains_key(*k)).map(|k| (kind.as_str(), k.as_str(), None)));
    }
    out
}

/// Takes in what the other Macs decided, then writes this Mac's file. Returns
/// how many choices came from elsewhere.
pub fn sync(app: &App) -> Result<usize> {
    let root = app.almanac().garden_root();
    let mine = me(app)?;
    let mut came = 0;
    for (mac, now) in files(&root).into_iter().filter(|(m, _)| *m != mine) {
        let key = format!("{SAW}{mac}");
        let was: Choices = app.index.lock().unwrap_or_else(|p| p.into_inner()).views(&key)?.and_then(|j| serde_json::from_str(&j).ok()).unwrap_or_default();
        let local = here(app)?;
        for (kind, k, v) in changes(&was, &now) {
            // Already so here: often this Mac's own choice coming back.
            if local.get(kind).and_then(|t| t.get(k)) != v {
                set(app, kind, k, v)?;
                came += 1;
            }
        }
        app.index.lock().unwrap_or_else(|p| p.into_inner()).put_views(&key, &serde_json::to_string(&now)?)?;
    }
    let text = serde_json::to_string_pretty(&here(app)?)? + "\n";
    let file = root.join(DIR).join(format!("{mine}.json"));
    if std::fs::read_to_string(&file).ok().as_deref() != Some(text.as_str()) {
        std::fs::create_dir_all(root.join(DIR))?;
        let tmp = file.with_extension("json.tmp");
        std::fs::write(&tmp, &text)?;
        std::fs::rename(&tmp, &file)?;
    }
    Ok(came)
}

/// Every Mac's file in the garden, by Mac. One that can't be read is skipped.
fn files(root: &Path) -> Vec<(String, Choices)> {
    let Ok(dir) = std::fs::read_dir(root.join(DIR)) else { return vec![] };
    dir.flatten()
        .filter_map(|e| {
            let name = e.file_name().to_string_lossy().into_owned();
            let mac = name.strip_suffix(".json")?.to_string();
            let c: Choices = serde_json::from_str(&std::fs::read_to_string(e.path()).ok()?).ok()?;
            Some((mac, c))
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn app(at: &Path) -> App {
        App::new(crate::almanac::Almanac { garden_path: at.to_string_lossy().into(), ..Default::default() }, crate::index::Index::in_memory().unwrap()).unwrap()
    }

    #[test]
    fn two_macs_follow_each_other() {
        let tmp = tempfile::tempdir().unwrap();
        // Two Macs on one garden folder, as if the backup carried the files.
        let (a, b) = (app(tmp.path()), app(tmp.path()));
        let dismissed = |x: &App| x.index.lock().unwrap().dismissed().unwrap();
        a.index.lock().unwrap().dismiss("weed:dup:1:2").unwrap();
        a.index.lock().unwrap().snooze("n1", 3).unwrap();
        a.index.lock().unwrap().set_review("thread:x", "done", None).unwrap();
        assert_eq!(sync(&a).unwrap(), 0);
        assert_eq!(sync(&b).unwrap(), 3);
        assert!(dismissed(&b).contains("weed:dup:1:2"));
        assert!(b.index.lock().unwrap().snoozed().unwrap().contains("n1"));
        assert_eq!(b.index.lock().unwrap().reviews().unwrap()["thread:x"].0, "done");

        // A looks at B's file once: from then on it can tell what B took back.
        assert_eq!(sync(&a).unwrap(), 0);
        // Taken back on B: A follows, and nothing comes back.
        b.index.lock().unwrap().forget("weed:dup:1:2").unwrap();
        b.index.lock().unwrap().dismiss("private:n2:someone's pay").unwrap();
        sync(&b).unwrap();
        sync(&a).unwrap();
        assert!(!dismissed(&a).contains("weed:dup:1:2") && dismissed(&a).contains("private:n2:someone's pay"));
        assert_eq!(sync(&b).unwrap(), 0, "B already has all of it");
        assert!(!dismissed(&b).contains("weed:dup:1:2"));
        assert_eq!(files(tmp.path()).len(), 2);
    }

    #[test]
    fn what_was_checked_goes_along() {
        let tmp = tempfile::tempdir().unwrap();
        let (a, b) = (app(tmp.path()), app(tmp.path()));
        a.index.lock().unwrap().put_views(crate::sensitive::SEEN, r#"{"n1":["abc",null],"n2":["def","someone's pay"]}"#).unwrap();
        sync(&a).unwrap();
        sync(&b).unwrap();
        let got: Value = serde_json::from_str(&b.index.lock().unwrap().views(crate::sensitive::SEEN).unwrap().unwrap()).unwrap();
        assert_eq!(got["n2"][1], "someone's pay");
        assert_eq!(got["n1"][0], "abc");
    }
}
