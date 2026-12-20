//! The Garden: seeds as Markdown files with YAML frontmatter, laid out so the
//! GitHub repo is pleasant to browse on its own.
//!
//! ```text
//! BloomGarden/
//!   README.md
//!   seedbed/                         seeds not sorted yet
//!   plots/<plot>/<bed>/_bed.md       what the bed is about
//!   plots/<plot>/<bed>/<seed>.md
//!   harvests/<seed>.md               the Gardener's summaries
//!   compost/<seed>.md                archived seeds
//! ```

use crate::error::Result;
use crate::model::{BedMeta, Seed};
use crate::text::slugify;
use std::fs;
use std::path::{Path, PathBuf};

pub const HARVEST_PLOT: &str = "harvests";
/// Every 1:1 lives in one bed, apart from your strategy's fields: they're
/// conversations, not projects, so organizing and the farm leave them be.
pub const ONE_ON_ONE_PLOT: &str = "one-on-ones";
pub const ONE_ON_ONE_BED: &str = "one-on-ones";

pub struct Garden {
    pub root: PathBuf,
}

const README: &str = "# 🌼 Bloom Garden\n\nNotes kept by [Bloom Notes](https://github.com/mukraish/bloom-notes).\n\n- `seedbed/`: seeds not sorted yet\n- `plots/<plot>/<bed>/`: organized seeds; `_bed.md` says what a bed is about\n- `harvests/`: summaries written by the Gardener\n- `compost/`: archived seeds\n\nEvery seed is plain Markdown. The YAML frontmatter holds its soil (meeting, people, tickets) and how it was organized.\n";

impl Garden {
    pub fn open(root: PathBuf) -> Result<Garden> {
        for dir in ["seedbed", "plots", "harvests", "compost"] {
            fs::create_dir_all(root.join(dir))?;
        }
        let readme = root.join("README.md");
        if !readme.exists() {
            fs::write(readme, README)?;
        }
        Ok(Garden { root })
    }

    /// Where a seed belongs, given its current bed/plot/composted state.
    pub fn home_for(&self, seed: &Seed) -> PathBuf {
        let dir = if seed.composted {
            PathBuf::from("compost")
        } else if seed.plot.as_deref() == Some(HARVEST_PLOT) {
            PathBuf::from("harvests")
        } else if let (Some(plot), Some(bed)) = (&seed.plot, &seed.bed) {
            PathBuf::from("plots").join(safe_segment(plot)).join(safe_segment(bed))
        } else {
            PathBuf::from("seedbed")
        };
        dir.join(file_name(seed))
    }

    /// Writes the seed to where it belongs and removes the old file if it moved.
    /// Updates `seed.path`.
    pub fn write(&self, seed: &mut Seed) -> Result<()> {
        let rel = self.home_for(seed);
        let abs = self.root.join(&rel);
        if let Some(parent) = abs.parent() {
            fs::create_dir_all(parent)?;
        }
        let tmp = abs.with_extension("md.tmp");
        fs::write(&tmp, render(seed)?)?;
        fs::rename(&tmp, &abs)?;

        let new_rel = to_slash(&rel);
        if !seed.path.is_empty() && seed.path != new_rel {
            let old = self.root.join(&seed.path);
            if old.exists() {
                fs::remove_file(&old)?;
                self.prune_empty_dirs(old.parent());
            }
        }
        seed.path = new_rel;
        Ok(())
    }

    pub fn read(&self, rel: &str) -> Result<Seed> {
        let text = fs::read_to_string(self.root.join(rel))?;
        let mut seed = parse(&text)?;
        seed.path = rel.to_string();
        Ok(seed)
    }

    /// Every seed in the garden. Unreadable files are skipped and reported.
    pub fn all(&self) -> (Vec<Seed>, Vec<String>) {
        let mut seeds = Vec::new();
        let mut problems = Vec::new();
        let mut stack = vec![self.root.clone()];
        while let Some(dir) = stack.pop() {
            let Ok(entries) = fs::read_dir(&dir) else { continue };
            for entry in entries.flatten() {
                let path = entry.path();
                let name = entry.file_name().to_string_lossy().to_string();
                if name.starts_with('.') {
                    continue;
                }
                if path.is_dir() {
                    // _templates and other _folders hold Bloom's own files, not seeds
                    if !name.starts_with('_') {
                        stack.push(path);
                    }
                } else if name.ends_with(".md") && !name.starts_with('_') && name != "README.md" {
                    let rel = to_slash(path.strip_prefix(&self.root).unwrap_or(&path));
                    match self.read(&rel) {
                        Ok(seed) => seeds.push(seed),
                        Err(e) => problems.push(format!("{rel}: {e}")),
                    }
                }
            }
        }
        (seeds, problems)
    }

    pub fn bed_meta(&self, plot: &str, bed: &str) -> Option<BedMeta> {
        let text = fs::read_to_string(self.bed_meta_path(plot, bed)).ok()?;
        let (front, _) = split_frontmatter(&text)?;
        serde_yaml::from_str(front).ok()
    }

    pub fn write_bed_meta(&self, plot: &str, bed: &str, meta: &BedMeta) -> Result<()> {
        let path = self.bed_meta_path(plot, bed);
        fs::create_dir_all(path.parent().unwrap())?;
        let mut text = format!("---\n{}---\n\n# {}\n", serde_yaml::to_string(meta)?, meta.title);
        if let Some(d) = &meta.description {
            text.push_str(&format!("\n{d}\n"));
        }
        fs::write(path, text)?;
        Ok(())
    }

    fn bed_meta_path(&self, plot: &str, bed: &str) -> PathBuf {
        self.root.join("plots").join(safe_segment(plot)).join(safe_segment(bed)).join("_bed.md")
    }

    /// Removes now-empty bed/plot folders (but never the top-level ones).
    fn prune_empty_dirs(&self, mut dir: Option<&Path>) {
        let plots = self.root.join("plots");
        while let Some(d) = dir {
            if !d.starts_with(&plots) || d == plots {
                break;
            }
            let only_meta = fs::read_dir(d)
                .map(|it| it.flatten().all(|e| e.file_name() == "_bed.md"))
                .unwrap_or(false);
            let has_meta = d.join("_bed.md").exists();
            // Keep beds that still have their description; only drop truly empty dirs.
            if !only_meta || has_meta || fs::remove_dir(d).is_err() {
                break;
            }
            dir = d.parent();
        }
    }
}

/// `2026-12-17-1on1-with-sarah-01jf3k.md`: date, title, and part of the id.
fn file_name(seed: &Seed) -> String {
    let date = seed.created.get(..10).unwrap_or("undated");
    let slug = slugify(&seed.title);
    let slug = if slug.is_empty() { "seed".to_string() } else { slug };
    let short: String = seed.id.chars().rev().take(6).collect::<Vec<_>>().into_iter().rev().collect();
    format!("{date}-{slug}-{}.md", short.to_lowercase())
}

/// Keeps a plot or bed name to one safe path segment.
fn safe_segment(s: &str) -> String {
    let slug = slugify(s);
    if slug.is_empty() {
        "unnamed".into()
    } else {
        slug
    }
}

fn to_slash(p: &Path) -> String {
    p.components().map(|c| c.as_os_str().to_string_lossy()).collect::<Vec<_>>().join("/")
}

// ------------------------------------------------------------------ format

#[derive(serde::Serialize)]
struct FrontMatter<'a> {
    id: &'a str,
    title: &'a str,
    #[serde(skip_serializing_if = "Option::is_none")]
    title_from: &'a Option<String>,
    created: &'a str,
    updated: &'a str,
    #[serde(skip_serializing_if = "Option::is_none")]
    plot: &'a Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    bed: &'a Option<String>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    markers: &'a Vec<String>,
    #[serde(skip_serializing_if = "is_empty_soil")]
    soil: &'a crate::model::Soil,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    vines: &'a Vec<String>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    suggested_sprouts: &'a Vec<crate::model::SuggestedSprout>,
    #[serde(skip_serializing_if = "Option::is_none")]
    tended: &'a Option<String>,
    #[serde(skip_serializing_if = "is_false")]
    composted: &'a bool,
    #[serde(skip_serializing_if = "is_false")]
    mulched: &'a bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    focus: &'a Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    focus_until: &'a Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    focus_why: &'a Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    focus_since: &'a Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    priority: &'a Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    remind: &'a Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    remind_every: &'a Option<String>,
    #[serde(skip_serializing_if = "is_false")]
    practice: &'a bool,
    #[serde(skip_serializing_if = "is_false")]
    kept: &'a bool,
    #[serde(skip_serializing_if = "is_false")]
    private: &'a bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    color: &'a Option<String>,
    #[serde(skip_serializing_if = "is_false")]
    pinned: &'a bool,
}

fn is_empty_soil(s: &&crate::model::Soil) -> bool {
    **s == crate::model::Soil::default()
}
fn is_false(b: &&bool) -> bool {
    !**b
}

pub fn render(seed: &Seed) -> Result<String> {
    let front = FrontMatter {
        id: &seed.id,
        title: &seed.title,
        title_from: &seed.title_from,
        created: &seed.created,
        updated: &seed.updated,
        plot: &seed.plot,
        bed: &seed.bed,
        markers: &seed.markers,
        soil: &seed.soil,
        vines: &seed.vines,
        suggested_sprouts: &seed.suggested_sprouts,
        tended: &seed.tended,
        composted: &seed.composted,
        mulched: &seed.mulched,
        focus: &seed.focus,
        focus_until: &seed.focus_until,
        focus_why: &seed.focus_why,
        focus_since: &seed.focus_since,
        priority: &seed.priority,
        remind: &seed.remind,
        remind_every: &seed.remind_every,
        practice: &seed.practice,
        kept: &seed.kept,
        private: &seed.private,
        color: &seed.color,
        pinned: &seed.pinned,
    };
    let yaml = serde_yaml::to_string(&front)?;
    let body = seed.body.trim_end();
    Ok(if body.is_empty() { format!("---\n{yaml}---\n") } else { format!("---\n{yaml}---\n\n{body}\n") })
}

/// A template of your own: `_templates/*.md` in the garden, with a `name`
/// and `icon` in its frontmatter and the starting text as its body.
#[derive(Debug, Clone, serde::Serialize)]
pub struct UserTemplate {
    pub name: String,
    pub icon: String,
    pub body: String,
}

impl Garden {
    pub fn templates(&self) -> Vec<UserTemplate> {
        #[derive(serde::Deserialize, Default)]
        struct Front {
            name: Option<String>,
            icon: Option<String>,
            order: Option<i64>,
        }
        let Ok(entries) = fs::read_dir(self.root.join("_templates")) else { return vec![] };
        let mut out: Vec<(i64, UserTemplate)> = vec![];
        for e in entries.flatten() {
            let name = e.file_name().to_string_lossy().to_string();
            if !name.ends_with(".md") || name.starts_with('.') {
                continue;
            }
            let Ok(text) = fs::read_to_string(e.path()) else { continue };
            let (front, body) = match text.strip_prefix("---\n").and_then(|r| r.split_once("\n---")) {
                Some((f, b)) => (serde_yaml::from_str::<Front>(f).unwrap_or_default(), b.trim_start_matches('\n').trim_start().to_string()),
                None => (Front::default(), text.clone()),
            };
            let fallback = crate::text::titleize(&name.trim_end_matches(".md").replace('-', " "));
            out.push((front.order.unwrap_or(100), UserTemplate { name: front.name.unwrap_or(fallback), icon: front.icon.unwrap_or_else(|| "📄".into()), body }));
        }
        out.sort_by(|a, b| a.0.cmp(&b.0).then(a.1.name.cmp(&b.1.name)));
        out.into_iter().map(|(_, t)| t).collect()
    }
}

pub fn parse(text: &str) -> Result<Seed> {
    let text = text.strip_prefix('\u{feff}').unwrap_or(text);
    let Some((front, body)) = split_frontmatter(text) else {
        crate::bail!("missing frontmatter");
    };
    let mut seed: Seed = serde_yaml::from_str(front)?;
    seed.body = body.strip_prefix('\n').unwrap_or(body).to_string();
    Ok(seed)
}

fn split_frontmatter(text: &str) -> Option<(&str, &str)> {
    let rest = text.strip_prefix("---\n").or_else(|| text.strip_prefix("---\r\n"))?;
    let end = rest.find("\n---\n").map(|i| (i, 5)).or_else(|| {
        rest.ends_with("\n---").then(|| (rest.len() - 4, 4))
    })?;
    let front = &rest[..end.0 + 1];
    let body = &rest[(end.0 + end.1).min(rest.len())..];
    Some((front, body))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::{CalendarEvent, Person, Soil};

    fn seed() -> Seed {
        Seed {
            id: "01JF3K9ZQ8ABCDEF".into(),
            title: "1:1 with Sarah".into(),
            created: "2026-12-17T14:30:00-05:00".into(),
            updated: "2026-12-17T14:45:00-05:00".into(),
            soil: Soil {
                event: Some(CalendarEvent {
                    id: "e1".into(),
                    title: "Sarah / Me".into(),
                    start: "2026-12-17T14:30:00-05:00".into(),
                    end: "2026-12-17T15:00:00-05:00".into(),
                    attendees: vec![Person { name: "Sarah Chen".into(), email: Some("sarah@example.com".into()), source: None }],
                    is_one_on_one: true,
                    ..Default::default()
                }),
                jira: vec!["PLAT-1".into()],
                ..Default::default()
            },
            body: "## Notes\n\n- [ ] follow up\n".into(),
            ..Default::default()
        }
    }

    /// `BLOOM_CHECK=<folder> cargo test checks_a_garden_folder -- --ignored`
    /// reads every seed, bed and template in a garden and fails on any problem.
    #[test]
    #[ignore]
    fn checks_a_garden_folder() {
        let Ok(dir) = std::env::var("BLOOM_CHECK") else { return };
        let g = Garden { root: dir.into() };
        let (seeds, problems) = g.all();
        assert!(problems.is_empty(), "{problems:#?}");
        for s in &seeds {
            if let (Some(p), Some(b)) = (&s.plot, &s.bed) {
                assert!(g.bed_meta(p, b).is_some(), "no _bed.md for {p}/{b}");
            }
        }
        let roster: crate::farmers::Roster = toml::from_str(&std::fs::read_to_string(g.root.join("_farmers.toml")).unwrap()).unwrap();
        println!("{} seeds, {} beds' notes, {} templates, {} people", seeds.len(), seeds.iter().filter(|s| s.bed.is_some()).count(), g.templates().len(), roster.farmers.len());
    }

    #[test]
    fn reads_your_templates_and_skips_underscore_folders() {
        let dir = std::env::temp_dir().join(format!("bloom-tpl-{}", std::process::id()));
        std::fs::create_dir_all(dir.join("_templates")).unwrap();
        std::fs::write(dir.join("_templates/incident.md"), "---\nname: Incident\nicon: \"🔥\"\norder: 1\n---\n\n**Impact:** \n").unwrap();
        std::fs::write(dir.join("_templates/cost-review.md"), "**Spend:** ").unwrap();
        let g = Garden { root: dir.clone() };
        let t = g.templates();
        assert_eq!(t[0].name, "Incident");
        assert_eq!(t[0].icon, "🔥");
        assert_eq!(t[0].body, "**Impact:** \n");
        assert_eq!(t[1].name, "Cost review");
        assert!(g.all().0.is_empty(), "templates aren't seeds");
        std::fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn keeps_what_the_keep_board_sets() {
        let seed = Seed { id: "k".into(), title: "Sayings".into(), kept: true, pinned: true, color: Some("yellow".into()), body: "- two-way door".into(), ..Default::default() };
        let back = parse(&render(&seed).unwrap()).unwrap();
        assert!(back.kept && back.pinned);
        assert_eq!(back.color.as_deref(), Some("yellow"));
    }

    #[test]
    fn round_trips_a_seed_file() {
        let s = seed();
        let text = render(&s).unwrap();
        assert!(text.starts_with("---\nid: 01JF3K9ZQ8ABCDEF\n"));
        assert!(text.ends_with("---\n\n## Notes\n\n- [ ] follow up\n"));
        let back = parse(&text).unwrap();
        assert_eq!(back, s);
    }

    #[test]
    fn moves_files_when_planted_in_a_bed() {
        let dir = tempfile::tempdir().unwrap();
        let g = Garden::open(dir.path().to_path_buf()).unwrap();
        let mut s = seed();
        g.write(&mut s).unwrap();
        assert_eq!(s.path, "seedbed/2026-12-17-1-1-with-sarah-abcdef.md");

        s.plot = Some("one-on-ones".into());
        s.bed = Some("sarah-chen".into());
        g.write(&mut s).unwrap();
        assert_eq!(s.path, "plots/one-on-ones/sarah-chen/2026-12-17-1-1-with-sarah-abcdef.md");
        assert!(!dir.path().join("seedbed/2026-12-17-1-1-with-sarah-abcdef.md").exists());

        s.composted = true;
        g.write(&mut s).unwrap();
        assert!(s.path.starts_with("compost/"));
        assert!(!dir.path().join("plots/one-on-ones/sarah-chen").exists(), "empty bed folder pruned");

        let (all, problems) = g.all();
        assert_eq!(all.len(), 1);
        assert!(problems.is_empty());
        assert_eq!(all[0].path, s.path);
    }

    #[test]
    fn handles_empty_bodies() {
        let mut s = seed();
        s.body = String::new();
        let back = parse(&render(&s).unwrap()).unwrap();
        assert_eq!(back.body, "");
    }
}
