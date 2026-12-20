//! Import an Obsidian vault: a folder on this computer, or a git repository
//! (cloned with your own git sign-in, then thrown away).
//!
//! Each Markdown note becomes a seed in the seedbed, where the Gardener sorts
//! it into beds like anything else you write. What carries over:
//! - the title (frontmatter `title`, else the file name)
//! - `[[links]]` as they are (Bloom reads the same syntax)
//! - tags, from frontmatter and inline `#tags`, as markers
//! - `![[picture.png]]` embeds: the picture is copied into `attachments/`
//! - created / updated dates, from frontmatter or the file
//!
//! Importing the same vault again skips notes already brought in.

use crate::error::{Error, Result};
use regex::Regex;
use serde::Serialize;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::LazyLock;

/// Past this many notes, stop: a vault that big wants a word first.
pub const MAX_NOTES: usize = 5000;
const PICTURES: &[&str] = &["png", "jpg", "jpeg", "gif", "webp", "svg", "bmp", "pdf"];
pub const MARKER: &str = "obsidian";

#[derive(Debug, Clone, Serialize, Default)]
pub struct ImportReport {
    pub source: String,
    pub imported: usize,
    pub skipped: usize,
    pub attachments: usize,
    pub folders: Vec<String>,
    /// Who was found in the notes, once they're in.
    pub people: crate::people::Scan,
    #[serde(skip)]
    pub found: Vec<crate::people::Found>,
    #[serde(skip)]
    pub ids: std::collections::HashSet<String>,
}

/// A note, ready to plant.
#[derive(Debug, Clone, PartialEq)]
pub struct Note {
    pub title: String,
    pub body: String,
    pub markers: Vec<String>,
    pub created: Option<String>,
    /// Pictures the note embeds, by the name Obsidian uses for them.
    pub embeds: Vec<String>,
}

/// Is this a git address rather than a folder?
pub fn is_git_url(s: &str) -> bool {
    let s = s.trim();
    (s.starts_with("https://") || s.starts_with("http://") || s.starts_with("ssh://") || s.starts_with("git@")) && !s.contains(char::is_whitespace)
}

static EMBED: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"!\[\[([^\[\]\n|#]+)(?:#[^\[\]\n|]*)?(?:\|([^\[\]\n]*))?\]\]").unwrap());
static TAG: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?:^|[\s(])#([A-Za-z][\w/-]*)").unwrap());
static COMMENT: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?s)%%.*?%%").unwrap());
static FENCE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?s)```.*?```|`[^`\n]*`").unwrap());

fn marker(tag: &str) -> String {
    tag.trim_start_matches('#').to_lowercase().replace('/', "-")
}

fn yaml_list(v: &serde_yaml::Value) -> Vec<String> {
    match v {
        serde_yaml::Value::Sequence(s) => s.iter().filter_map(|x| x.as_str().map(str::to_string)).collect(),
        serde_yaml::Value::String(s) => s.split([',', ' ']).filter(|t| !t.is_empty()).map(str::to_string).collect(),
        _ => vec![],
    }
}

/// Turns one Obsidian note into what Bloom keeps. `name` is the file's stem.
pub fn convert(name: &str, text: &str) -> Note {
    let text = text.replace("\r\n", "\n");
    let (front, body) = match text.strip_prefix("---\n").and_then(|rest| rest.split_once("\n---")) {
        Some((fm, rest)) => (serde_yaml::from_str::<serde_yaml::Value>(fm).unwrap_or_default(), rest.trim_start_matches(['-']).trim_start_matches('\n').to_string()),
        None => (serde_yaml::Value::Null, text.clone()),
    };
    let title = front.get("title").and_then(|t| t.as_str()).map(str::trim).filter(|t| !t.is_empty()).unwrap_or(name).to_string();
    let created = ["created", "date", "created_at"].iter().find_map(|k| {
        let v = front.get(*k)?;
        let s = v.as_str().map(str::to_string).or_else(|| serde_yaml::to_string(v).ok())?;
        to_rfc3339(s.trim())
    });
    let mut markers: Vec<String> = front.get("tags").map(yaml_list).unwrap_or_default().iter().map(|t| marker(t)).collect();
    let body = COMMENT.replace_all(&body, "").to_string();
    // Inline #tags, but not inside code or headings.
    let prose = FENCE.replace_all(&body, "");
    // (A heading's "# " never matches: a tag starts with a letter.)
    for line in prose.lines() {
        for c in TAG.captures_iter(line) {
            markers.push(marker(&c[1]));
        }
    }
    let mut seen = std::collections::HashSet::new();
    markers.retain(|m| !m.is_empty() && seen.insert(m.clone()));
    if !markers.iter().any(|m| m == MARKER) {
        markers.push(MARKER.into());
    }
    let mut embeds = vec![];
    let body = EMBED
        .replace_all(&body, |c: &regex::Captures| {
            let target = c[1].trim();
            let ext = target.rsplit_once('.').map(|(_, e)| e.to_lowercase()).unwrap_or_default();
            if PICTURES.contains(&ext.as_str()) {
                embeds.push(target.to_string());
                format!("![{}]({{{{embed:{}}}}})", c.get(2).map(|m| m.as_str()).filter(|a| !a.chars().all(|ch| ch.is_ascii_digit() || ch == 'x')).unwrap_or(""), target)
            } else {
                // An embedded note becomes a link to it.
                format!("[[{target}]]")
            }
        })
        .to_string();
    // Who was there is worth keeping where you can read it.
    let with: Vec<String> = PRESENT.iter().filter_map(|k| front.get(*k)).flat_map(names).filter(|n| !body.contains(n.as_str())).collect();
    let body = if with.is_empty() { body } else { format!("With: {}\n\n{}", with.join(", "), body.trim()) };
    Note { title, body: body.trim().to_string(), markers, created, embeds }
}

/// Front matter that lists who was there.
const PRESENT: &[&str] = &["attendees", "participants", "people", "with"];

fn names(v: &serde_yaml::Value) -> Vec<String> {
    let all: Vec<String> = match v {
        serde_yaml::Value::Sequence(s) => s.iter().filter_map(|x| x.as_str().map(str::to_string)).collect(),
        serde_yaml::Value::String(s) => s.split([',', ';']).map(str::to_string).collect(),
        _ => vec![],
    };
    all.iter().filter_map(|n| crate::people::tidy(n)).collect()
}

fn front(text: &str) -> serde_yaml::Value {
    let text = text.replace("\r\n", "\n");
    text.strip_prefix("---\n").and_then(|rest| rest.split_once("\n---")).and_then(|(fm, _)| serde_yaml::from_str(fm).ok()).unwrap_or_default()
}

/// The people a vault note is about: a note in a People folder (or tagged
/// #person), and anyone its front matter lists.
pub fn people_in(folder: &str, title: &str, text: &str) -> Vec<crate::people::Found> {
    use crate::people::Found;
    let fm = front(text);
    let mut out: Vec<Found> = PRESENT.iter().filter_map(|k| fm.get(*k)).flat_map(names).map(|name| Found { name, ..Default::default() }).collect();
    let kind = |v: &str| matches!(v.to_lowercase().trim_start_matches('#'), "person" | "people" | "contact" | "contacts" | "colleague" | "colleagues" | "coworkers");
    let tagged = fm.get("tags").map(yaml_list).unwrap_or_default().iter().any(|t| kind(t)) || fm.get("type").and_then(|t| t.as_str()).is_some_and(kind);
    if let Some(name) = crate::people::tidy(title).filter(|_| kind(folder) || tagged) {
        let get = |keys: &[&str]| keys.iter().find_map(|k| fm.get(*k)?.as_str().map(|s| s.trim().trim_start_matches("[[").trim_end_matches("]]").to_string())).filter(|s| !s.is_empty());
        out.push(Found {
            name,
            email: get(&["email", "mail"]).filter(|e| e.contains('@')),
            role: get(&["role", "title", "job", "position"]).filter(|r| r != title),
            company: get(&["company", "organization", "org"]),
            department: get(&["department", "team"]),
            aliases: fm.get("aliases").map(names).unwrap_or_default(),
        });
    }
    out
}

fn to_rfc3339(s: &str) -> Option<String> {
    let s = s.trim_matches(['"', '\'']);
    if let Ok(d) = chrono::DateTime::parse_from_rfc3339(s) {
        return Some(d.to_rfc3339());
    }
    for f in ["%Y-%m-%d %H:%M:%S", "%Y-%m-%dT%H:%M:%S", "%Y-%m-%d %H:%M", "%Y-%m-%dT%H:%M"] {
        if let Ok(d) = chrono::NaiveDateTime::parse_from_str(s, f) {
            return d.and_local_timezone(chrono::Local).single().map(|d| d.to_rfc3339());
        }
    }
    chrono::NaiveDate::parse_from_str(s.get(..10)?, "%Y-%m-%d").ok()?.and_hms_opt(9, 0, 0)?.and_local_timezone(chrono::Local).single().map(|d| d.to_rfc3339())
}

/// The vault's notes and pictures, skipping Obsidian's own folders (and any
/// hidden one, like .git and .trash).
pub fn walk(root: &Path) -> Result<(Vec<PathBuf>, HashMap<String, PathBuf>)> {
    let mut notes = vec![];
    let mut files = HashMap::new();
    let mut stack = vec![root.to_path_buf()];
    while let Some(dir) = stack.pop() {
        for e in std::fs::read_dir(&dir)?.flatten() {
            let name = e.file_name().to_string_lossy().to_string();
            if name.starts_with('.') {
                continue;
            }
            let path = e.path();
            let Ok(kind) = e.file_type() else { continue };
            if kind.is_symlink() {
                continue;
            }
            if kind.is_dir() {
                stack.push(path);
            } else if name.to_lowercase().ends_with(".md") {
                notes.push(path);
                if notes.len() > MAX_NOTES {
                    crate::bail!("That vault has over {MAX_NOTES} notes. Import a folder of it instead.");
                }
            } else {
                files.entry(name).or_insert(path);
            }
        }
    }
    notes.sort();
    Ok((notes, files))
}

/// Clones a vault's repository into a fresh temporary folder (deleted when
/// the returned guard is dropped). Uses your own git sign-in.
pub fn clone(url: &str) -> Result<tempfile::TempDir> {
    if !is_git_url(url) {
        crate::bail!("That doesn't look like a git address.");
    }
    let dir = tempfile::Builder::new().prefix("bloom-obsidian-").tempdir()?;
    let out = std::process::Command::new("git")
        .env("GIT_TERMINAL_PROMPT", "0")
        .args(["clone", "--depth", "1", "--quiet", "--", url.trim()])
        .arg(dir.path().join("vault"))
        .output()
        .map_err(|e| Error::msg(format!("Couldn't run git ({e}). On a Mac, install it with: xcode-select --install")))?;
    if !out.status.success() {
        crate::bail!("Couldn't clone that repository: {}", String::from_utf8_lossy(&out.stderr).trim());
    }
    Ok(dir)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn brings_over_what_matters() {
        let text = "---\ntags: [work/platform, Snowflake]\ncreated: 2025-03-04\naliases: [cost]\n---\n# Cost plan\n\nSee [[FY27 budget|the budget]] and #ops/oncall.\n\n![[chart.png|300]]\n![[Weekly review]]\n%% private %%\n```\n#not-a-tag\n```\n";
        let n = convert("Cost plan", text);
        assert_eq!(n.title, "Cost plan");
        assert_eq!(n.markers, vec!["work-platform", "snowflake", "ops-oncall", "obsidian"]);
        assert!(n.created.as_deref().unwrap().starts_with("2025-03-04T09:00:00"));
        assert!(n.body.contains("[[FY27 budget|the budget]]"));
        assert!(n.body.contains("![]({{embed:chart.png}})"), "{}", n.body);
        assert!(n.body.contains("[[Weekly review]]") && !n.body.contains("![[Weekly"));
        assert!(!n.body.contains("private") && n.body.contains("#not-a-tag"));
        assert_eq!(n.embeds, vec!["chart.png"]);
    }

    #[test]
    fn plain_notes_and_titles_from_frontmatter() {
        assert_eq!(convert("x", "just text").title, "x");
        assert_eq!(convert("x", "---\ntitle: Real name\n---\nbody").title, "Real name");
        assert_eq!(convert("x", "---\ntitle: Real name\n---\nbody").body, "body");
    }

    #[test]
    fn finds_who_a_vault_is_about() {
        let p = people_in("People", "Sam Lee", "---\nrole: PM\nemail: sam@x.com\naliases: [Sammy]\n---\nLikes tea");
        assert_eq!((p[0].name.as_str(), p[0].role.as_deref(), p[0].email.as_deref(), p[0].aliases.len()), ("Sam Lee", Some("PM"), Some("sam@x.com"), 1));
        let m = "---\nattendees:\n  - \"[[Sam Lee]]\"\n  - Priya Shah\n---\nCutover";
        assert_eq!(people_in("Meetings", "Cutover sync", m).iter().map(|f| f.name.as_str()).collect::<Vec<_>>(), ["Sam Lee", "Priya Shah"]);
        assert_eq!(convert("Cutover sync", m).body, "With: Sam Lee, Priya Shah\n\nCutover");
        assert!(people_in("Projects", "Sam Lee", "x").is_empty() && people_in("People", "Org chart notes", "x").is_empty());
    }

    #[test]
    fn knows_a_repo_from_a_folder() {
        assert!(is_git_url("git@github.com:me/vault.git"));
        assert!(is_git_url("https://github.com/me/vault"));
        assert!(!is_git_url("/Users/me/Vault"));
        assert!(!is_git_url("https://x.com/a b"));
    }

    #[test]
    fn walks_a_vault() {
        let dir = tempfile::tempdir().unwrap();
        let r = dir.path();
        std::fs::create_dir_all(r.join(".obsidian")).unwrap();
        std::fs::create_dir_all(r.join("Projects/assets")).unwrap();
        std::fs::write(r.join(".obsidian/app.md"), "x").unwrap();
        std::fs::write(r.join("Projects/A.md"), "a").unwrap();
        std::fs::write(r.join("B.md"), "b").unwrap();
        std::fs::write(r.join("Projects/assets/chart.png"), [0u8; 4]).unwrap();
        let (notes, files) = walk(r).unwrap();
        assert_eq!(notes.len(), 2);
        assert!(files.contains_key("chart.png"));
    }
}
