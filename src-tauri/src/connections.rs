//! What you've said about how notes connect: the roots between plants.
//! The Gardener finds related notes by meaning; you can say why two are
//! connected ("depends on", "same decision"…), connect two it missed, or
//! cut a root that's wrong. Kept beside your notes in `_connections.toml`,
//! so it travels with the garden.

use crate::error::{Error, Result};
use serde::{Deserialize, Serialize};
use std::path::Path;

const FILE: &str = "_connections.toml";

/// The kinds of connection to choose from (free text is allowed too).
pub const KINDS: &[&str] = &["related", "depends on", "blocks", "part of", "follows up", "same decision", "contradicts", "same people", "source for"];

#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq)]
pub struct Connection {
    /// From and to: for "depends on", `a` depends on `b`.
    pub a: String,
    pub b: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub kind: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub why: String,
    /// What changes downstream if one of them does ("if the cutover slips, the March pipeline does too").
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub effects: String,
    /// You made it (not found by the Gardener).
    #[serde(default)]
    pub manual: bool,
    /// You cut it: the Gardener's suggestion was wrong.
    #[serde(default)]
    pub hidden: bool,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub updated: String,
}

impl Connection {
    /// A vine, not a guess: you made it, or said something about it.
    pub fn real(&self) -> bool {
        !self.hidden && (self.manual || !self.kind.is_empty() || !self.why.is_empty() || !self.effects.is_empty())
    }

    pub fn joins(&self, x: &str, y: &str) -> bool {
        (self.a == x && self.b == y) || (self.a == y && self.b == x)
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct Connections {
    #[serde(default)]
    pub connection: Vec<Connection>,
}

impl Connections {
    pub fn load(root: &Path) -> Connections {
        std::fs::read_to_string(root.join(FILE)).ok().and_then(|t| toml::from_str(&t).ok()).unwrap_or_default()
    }

    pub fn save(&self, root: &Path) -> Result<()> {
        let body = toml::to_string_pretty(self).map_err(|e| Error::msg(e.to_string()))?;
        std::fs::write(root.join(FILE), format!("# How your notes connect, and why. Bloom Notes keeps this up to date; editing by hand is fine.\n\n{body}"))?;
        Ok(())
    }

    pub fn get(&self, x: &str, y: &str) -> Option<&Connection> {
        self.connection.iter().find(|c| c.joins(x, y))
    }

    /// Adds or replaces the connection between the same two notes.
    pub fn put(&mut self, mut c: Connection) {
        c.updated = crate::app::now();
        c.kind = c.kind.trim().to_string();
        c.why = c.why.trim().to_string();
        c.effects = c.effects.trim().to_string();
        self.connection.retain(|x| !x.joins(&c.a, &c.b));
        // Nothing to remember about a Gardener root you didn't change.
        if c.hidden || c.real() {
            self.connection.push(c);
        }
    }

    /// Forgets notes that no longer exist.
    pub fn prune(&mut self, exists: impl Fn(&str) -> bool) -> bool {
        let before = self.connection.len();
        self.connection.retain(|c| exists(&c.a) && exists(&c.b));
        before != self.connection.len()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn remembers_why_notes_connect() {
        let dir = tempfile::tempdir().unwrap();
        let mut c = Connections::default();
        c.put(Connection { a: "1".into(), b: "2".into(), kind: "depends on".into(), why: "needs the new token svc".into(), ..Default::default() });
        // Saying it again replaces it, whichever way round.
        c.put(Connection { a: "2".into(), b: "1".into(), kind: "blocks".into(), ..Default::default() });
        // An untouched Gardener root isn't stored.
        c.put(Connection { a: "3".into(), b: "4".into(), ..Default::default() });
        c.save(dir.path()).unwrap();
        let back = Connections::load(dir.path());
        assert_eq!(back.connection.len(), 1);
        assert_eq!(back.get("1", "2").unwrap().kind, "blocks");
        let mut back = back;
        assert!(back.prune(|id| id != "2"));
        assert!(back.connection.is_empty());
    }
}
