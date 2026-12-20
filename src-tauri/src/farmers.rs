//! Farmers: the people in your garden. Only people you mention in notes or
//! meet with (in a meeting you took notes for) are kept, never a whole
//! directory. Each farmer ties together the names and handles one person goes
//! by in different systems (Slack `@John`, Jira `John.Doe`, an email), so
//! every mention resolves to the same person.
//!
//! Stored in the garden as `_farmers.toml`, so it travels with your notes.

use crate::error::Result;
use crate::model::{Person, Seed};
use crate::text;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap, HashSet};
use std::path::Path;
use std::sync::LazyLock;

pub const FILE: &str = "_farmers.toml";

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct Farmer {
    pub id: String,
    /// The normalized name everything resolves to.
    pub name: String,
    /// Other names this person goes by ("Johnny", "J. Doe").
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub aliases: Vec<String>,
    /// System -> handle: email, slack, jira, github…
    #[serde(skip_serializing_if = "BTreeMap::is_empty")]
    pub handles: BTreeMap<String, String>,
    /// Job title.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub role: Option<String>,
    /// Who they work for, if not your company.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub company: Option<String>,
    /// Department or team.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub department: Option<String>,
    /// Who they report to, by name.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub manager: Option<String>,
    /// What they're responsible for.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub duties: Option<String>,
    /// Products, features or systems they work on.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub products: Vec<String>,
    /// What to go to them for.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub ask_about: Vec<String>,
    /// Where, or their time zone.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub location: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub notes: Option<String>,
    /// You report to them: a 1:1 with them is prepared from your side.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub my_manager: bool,
    /// Added by hand (vs. found in your notes).
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub pinned: bool,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct Roster {
    #[serde(default, rename = "farmer")]
    pub farmers: Vec<Farmer>,
    /// Pairs you said are different people: never suggest merging them.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub distinct: Vec<[String; 2]>,
    /// Names you removed: they aren't added back when mentioned again.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub ignored: Vec<String>,
}

/// How a person shows up in one note.
#[derive(Debug, Clone, PartialEq)]
pub struct Mention {
    pub name: String,
    pub email: Option<String>,
    pub from_meeting: bool,
}

static PLAIN_MENTION: LazyLock<regex::Regex> =
    LazyLock::new(|| regex::Regex::new(r"(?:^|[\s(,;])@([A-Za-z][\w.\-]*(?: [A-Z][\w\-]+)?)").unwrap());

/// "John.Doe", "@john_doe", "John  Doe" -> "john doe".
pub fn norm(s: &str) -> String {
    let s = s.trim().trim_start_matches('@');
    let s = s.strip_suffix("'s").or_else(|| s.strip_suffix("’s")).unwrap_or(s);
    s.chars()
        .map(|c| if c == '.' || c == '_' || c == '-' { ' ' } else { c.to_ascii_lowercase() })
        .collect::<String>()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}

/// Every person a seed mentions or met with.
pub fn mentions(seed: &Seed) -> Vec<Mention> {
    let mut out: Vec<Mention> = vec![];
    for p in text::people(&seed.body) {
        out.push(Mention { name: p.name, email: p.email, from_meeting: false });
    }
    // Chips are already counted; look for plain "@Sam" in what's left.
    let without_chips = text::strip_chips(&seed.body);
    for c in PLAIN_MENTION.captures_iter(&without_chips) {
        let raw = c[1].trim_end_matches(['.', ',', ':', ';']).to_string();
        let raw = raw.strip_suffix("'s").or_else(|| raw.strip_suffix("’s")).map(str::to_string).unwrap_or(raw);
        if raw.contains('@') || raw.len() < 2 {
            continue;
        }
        out.push(Mention { name: raw, email: None, from_meeting: false });
    }
    if let Some(e) = &seed.soil.event {
        for a in &e.attendees {
            out.push(Mention { name: a.name.clone(), email: a.email.clone(), from_meeting: true });
        }
    }
    let mut seen = HashSet::new();
    out.retain(|m| seen.insert((norm(&m.name), m.email.clone().map(|e| e.to_lowercase()))));
    out
}

impl Roster {
    pub fn load(root: &Path) -> Roster {
        std::fs::read_to_string(root.join(FILE)).ok().and_then(|t| toml::from_str(&t).ok()).unwrap_or_default()
    }

    pub fn save(&self, root: &Path) -> Result<()> {
        let header = "# Bloom Notes: the people in your garden. Edit freely; Bloom keeps it tidy.\n\n";
        std::fs::write(root.join(FILE), format!("{header}{}", toml::to_string_pretty(self).map_err(|e| crate::error::Error::msg(e.to_string()))?))?;
        Ok(())
    }

    /// The farmer a name, handle or email belongs to.
    pub fn resolve(&self, name: &str, email: Option<&str>) -> Option<usize> {
        if let Some(e) = email.map(str::to_lowercase) {
            if let Some(i) = self.farmers.iter().position(|f| f.handles.values().any(|h| h.to_lowercase() == e)) {
                return Some(i);
            }
        }
        let n = norm(name);
        if n.is_empty() {
            return None;
        }
        self.farmers.iter().position(|f| {
            norm(&f.name) == n || f.aliases.iter().any(|a| norm(a) == n) || f.handles.iter().any(|(sys, h)| sys != "email" && norm(h) == n)
        })
    }

    /// Adds anyone mentioned who isn't known yet. Returns how many were added.
    pub fn learn(&mut self, found: &[Mention]) -> usize {
        let mut added = 0;
        for m in found {
            match self.resolve(&m.name, m.email.as_deref()) {
                Some(i) => {
                    // Remember an email we hadn't seen for them.
                    if let Some(e) = &m.email {
                        self.farmers[i].handles.entry("email".into()).or_insert_with(|| e.clone());
                    }
                }
                None => {
                    let name = display_name(&m.name);
                    if name.is_empty() || self.ignored.contains(&norm(&name)) {
                        continue;
                    }
                    let mut handles = BTreeMap::new();
                    if let Some(e) = &m.email {
                        handles.insert("email".to_string(), e.clone());
                    }
                    let mut id = text::slugify(&name);
                    let mut n = 2;
                    while self.farmers.iter().any(|f| f.id == id) {
                        id = format!("{}-{n}", text::slugify(&name));
                        n += 1;
                    }
                    self.farmers.push(Farmer { id, name, handles, ..Default::default() });
                    added += 1;
                }
            }
        }
        added
    }

    /// Folds `from` into `into`: its names become aliases, its handles join.
    pub fn merge(&mut self, from: &str, into: &str) -> Result<()> {
        let fi = self.farmers.iter().position(|f| f.id == from).ok_or_else(|| crate::error::Error::msg("That person is gone."))?;
        let src = self.farmers.remove(fi);
        let ti = self.farmers.iter().position(|f| f.id == into).ok_or_else(|| crate::error::Error::msg("That person is gone."))?;
        let t = &mut self.farmers[ti];
        for a in std::iter::once(src.name).chain(src.aliases) {
            if norm(&a) != norm(&t.name) && !t.aliases.iter().any(|x| norm(x) == norm(&a)) {
                t.aliases.push(a);
            }
        }
        for (sys, h) in src.handles {
            match t.handles.get(&sys) {
                None => {
                    t.handles.insert(sys, h);
                }
                Some(existing) if existing.to_lowercase() != h.to_lowercase() => {
                    t.aliases.push(h);
                }
                _ => {}
            }
        }
        t.pinned |= src.pinned;
        let fill = |a: &mut Option<String>, b: Option<String>| {
            if a.is_none() {
                *a = b;
            }
        };
        fill(&mut t.role, src.role);
        fill(&mut t.company, src.company);
        fill(&mut t.department, src.department);
        fill(&mut t.manager, src.manager);
        fill(&mut t.duties, src.duties);
        fill(&mut t.location, src.location);
        for (mine, theirs) in [(&mut t.products, src.products), (&mut t.ask_about, src.ask_about)] {
            for x in theirs {
                if !mine.iter().any(|m| m.to_lowercase() == x.to_lowercase()) {
                    mine.push(x);
                }
            }
        }
        if t.notes.is_none() {
            t.notes = src.notes;
        }
        Ok(())
    }

    /// People who are probably the same person under different names.
    pub fn duplicates(&self) -> Vec<(String, String, String)> {
        let mut out = vec![];
        let no = |a: &str, b: &str| self.distinct.iter().any(|[x, y]| (x == a && y == b) || (x == b && y == a));
        for (i, a) in self.farmers.iter().enumerate() {
            for b in &self.farmers[i + 1..] {
                if no(&a.id, &b.id) {
                    continue;
                }
                if let Some(why) = same_person(a, b) {
                    // Suggest folding the shorter name into the fuller one.
                    let (from, into) = if words(&a.name) < words(&b.name) { (a, b) } else { (b, a) };
                    out.push((from.id.clone(), into.id.clone(), why));
                }
            }
        }
        out
    }
}

fn words(s: &str) -> usize {
    norm(s).split(' ').filter(|w| !w.is_empty()).count()
}

/// "john.doe" -> "John Doe"; "Sarah Chen" stays.
pub fn display_name(raw: &str) -> String {
    let raw = raw.trim().trim_start_matches('@');
    if raw.contains(' ') && raw.chars().any(char::is_uppercase) {
        return raw.to_string();
    }
    norm(raw)
        .split(' ')
        .filter(|w| !w.is_empty())
        .map(|w| {
            let mut c = w.chars();
            c.next().map(|f| f.to_uppercase().collect::<String>() + c.as_str()).unwrap_or_default()
        })
        .collect::<Vec<_>>()
        .join(" ")
}

/// Why two farmers look like one person, if they do.
fn same_person(a: &Farmer, b: &Farmer) -> Option<String> {
    let names = |f: &Farmer| -> Vec<String> { std::iter::once(f.name.clone()).chain(f.aliases.clone()).chain(f.handles.iter().filter(|(s, _)| *s != "email").map(|(_, h)| h.clone())).map(|n| norm(&n)).collect() };
    let email_local = |f: &Farmer| f.handles.get("email").and_then(|e| e.split('@').next()).map(norm);
    let (an, bn) = (names(a), names(b));
    // Same email local part as the other's name: "john.doe@x" and "John Doe".
    if let Some(l) = email_local(a) {
        if bn.contains(&l) {
            return Some(format!("{}'s email matches the name “{}”", a.name, b.name));
        }
    }
    if let Some(l) = email_local(b) {
        if an.contains(&l) {
            return Some(format!("{}'s email matches the name “{}”", b.name, a.name));
        }
    }
    for x in &an {
        for y in &bn {
            let (xs, ys): (Vec<&str>, Vec<&str>) = (x.split(' ').collect(), y.split(' ').collect());
            if xs.is_empty() || ys.is_empty() || xs[0] != ys[0] {
                continue;
            }
            // "Sam" and "Sam Lee": one is just the other's first name.
            if (xs.len() == 1) != (ys.len() == 1) {
                return Some(format!("“{}” could be short for “{}”", if xs.len() == 1 { x } else { y }, if xs.len() == 1 { y } else { x }));
            }
            // "John D" and "John Doe": same first name, matching last initial.
            if xs.len() >= 2 && ys.len() >= 2 && xs[1].chars().next() == ys[1].chars().next() && (xs[1].len() == 1 || ys[1].len() == 1) {
                return Some(format!("“{x}” and “{y}” share a first name and last initial"));
            }
        }
    }
    None
}

/// What a seed says about who's in it, counting `[[Sam Lee]]` when that's someone you know.
pub fn refs(roster: &Roster, seed: &Seed) -> Vec<Mention> {
    let mut out = mentions(seed);
    out.extend(crate::links::wikilinks(&seed.body).into_iter().filter(|t| roster.resolve(t, None).is_some()).map(|name| Mention { name, email: None, from_meeting: false }));
    out
}

/// Which farmers each seed mentions: seed id -> farmer ids.
pub fn who_is_where(roster: &Roster, seeds: &[Seed]) -> HashMap<String, Vec<(String, bool)>> {
    let mut out: HashMap<String, Vec<(String, bool)>> = HashMap::new();
    for s in seeds {
        for m in refs(roster, s) {
            if let Some(i) = roster.resolve(&m.name, m.email.as_deref()) {
                let v = out.entry(s.id.clone()).or_default();
                let id = roster.farmers[i].id.clone();
                match v.iter_mut().find(|(f, _)| *f == id) {
                    Some(e) => e.1 &= m.from_meeting,
                    None => v.push((id, m.from_meeting)),
                }
            }
        }
    }
    out
}

/// A farmer as a Person, for @-mention menus.
pub fn as_person(f: &Farmer) -> Person {
    Person { name: f.name.clone(), email: f.handles.get("email").cloned(), source: Some("farmer".into()) }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::{CalendarEvent, Soil};

    #[test]
    fn ties_one_person_together_across_systems() {
        let seed = Seed {
            id: "s".into(),
            body: "- [@Sarah Chen](person:sarah@x.com) owns it\n- ask @Sam re: rollout, and @john.doe's PR\n- email me@x.com".into(),
            soil: Soil { event: Some(CalendarEvent { attendees: vec![Person { name: "Sam Lee".into(), email: Some("sam.lee@x.com".into()), source: None }], ..Default::default() }), ..Default::default() },
            ..Default::default()
        };
        let found = mentions(&seed);
        assert_eq!(found.iter().map(|m| m.name.as_str()).collect::<Vec<_>>(), vec!["Sarah Chen", "Sam", "john.doe", "Sam Lee"]);

        let mut r = Roster::default();
        assert_eq!(r.learn(&found), 4);
        assert_eq!(r.farmers[2].name, "John Doe", "handles become readable names");
        // Sam and Sam Lee look like one person; merge them.
        let dupes = r.duplicates();
        assert_eq!((dupes[0].0.as_str(), dupes[0].1.as_str()), ("sam", "sam-lee"));
        r.merge("sam", "sam-lee").unwrap();
        // Slack calls him "@slee": tie that handle to him too.
        r.farmers.iter_mut().find(|f| f.id == "sam-lee").unwrap().handles.insert("slack".into(), "slee".into());
        assert_eq!(r.resolve("Sam", None), r.resolve("slee", None));
        assert_eq!(r.resolve("x", Some("SAM.LEE@x.com")), r.resolve("Sam Lee", None));
        assert_eq!(r.resolve("John.Doe", None), r.resolve("john doe", None));
        // Learning again adds no one.
        assert_eq!(r.learn(&found), 0);
        // Told they're different: no more suggestion.
        r.learn(&[Mention { name: "Sarah".into(), email: None, from_meeting: false }]);
        assert_eq!(r.duplicates().len(), 1);
        r.distinct.push(["sarah".into(), "sarah-chen".into()]);
        assert!(r.duplicates().is_empty());

        let text = toml::to_string_pretty(&r).unwrap();
        let back: Roster = toml::from_str(&text).unwrap();
        assert_eq!(back.farmers, r.farmers);
    }
}
