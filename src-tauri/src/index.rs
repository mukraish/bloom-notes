//! A SQLite index over the garden for search, sprouts, people and vines.
//! It is a cache: the Markdown files are the truth, and the index is rebuilt
//! from them at startup. Embeddings are kept across rebuilds, keyed by a
//! hash of the content, so they are only recomputed when a seed changes.

use crate::error::Result;
use crate::model::{DayActivity, Person, SearchHit, Seed, Sprout, Usage, Vine};
use crate::text;
use rusqlite::{params, Connection, OptionalExtension};
use std::collections::BTreeMap;
use std::path::Path;

pub struct Index {
    pub(crate) db: Connection,
}

const SCHEMA: &str = r#"
CREATE TABLE IF NOT EXISTS seeds (
  id TEXT PRIMARY KEY, path TEXT NOT NULL, title TEXT NOT NULL,
  plot TEXT, bed TEXT, created TEXT NOT NULL, updated TEXT NOT NULL,
  composted INTEGER NOT NULL, body TEXT NOT NULL, markers TEXT NOT NULL,
  tended TEXT, hash TEXT NOT NULL, private INTEGER NOT NULL DEFAULT 0
);
CREATE VIRTUAL TABLE IF NOT EXISTS seeds_fts USING fts5(id UNINDEXED, title, body, tokenize = 'porter unicode61');
CREATE TABLE IF NOT EXISTS sprouts (
  seed_id TEXT NOT NULL, line INTEGER NOT NULL, text TEXT NOT NULL, done INTEGER NOT NULL, due TEXT,
  PRIMARY KEY (seed_id, line)
);
-- When each sprout bloomed. Kept apart from `sprouts` (rebuilt on every
-- change) so the dates survive; keyed by text, since lines move.
CREATE TABLE IF NOT EXISTS blooms (seed_id TEXT NOT NULL, text TEXT NOT NULL, done_on TEXT NOT NULL, PRIMARY KEY (seed_id, text));
CREATE TABLE IF NOT EXISTS embeddings (id TEXT PRIMARY KEY, hash TEXT NOT NULL, model TEXT NOT NULL, vector BLOB NOT NULL);
CREATE TABLE IF NOT EXISTS people (
  key TEXT PRIMARY KEY, name TEXT NOT NULL, email TEXT, source TEXT, last_seen TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS snoozes (id TEXT PRIMARY KEY, until TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS visits (id TEXT PRIMARY KEY, last_visited TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS jira_cache (key TEXT PRIMARY KEY, json TEXT NOT NULL, fetched INTEGER NOT NULL);
-- Attention, by seed and local day: visits, search appearances, active seconds.
-- Kept across rebuilds: it isn't in the files.
CREATE TABLE IF NOT EXISTS activity (
  id TEXT NOT NULL, kind TEXT NOT NULL, day TEXT NOT NULL, amount REAL NOT NULL,
  PRIMARY KEY (id, kind, day)
);
-- What the Gardener did for you, by local day: notes sorted, answers, tool runs…
-- Kept across rebuilds: it isn't in the files.
CREATE TABLE IF NOT EXISTS gardener_log (day TEXT NOT NULL, kind TEXT NOT NULL, amount REAL NOT NULL, PRIMARY KEY (day, kind));
-- When you write: one row per note per minute you saved it in (local time).
-- Teaches Bloom your rhythm, and what you worked on each day.
CREATE TABLE IF NOT EXISTS writing (id TEXT NOT NULL, day TEXT NOT NULL, minute INTEGER NOT NULL, PRIMARY KEY (id, day, minute));
-- The last day each daily prompt (morning brief, wrap-up) was shown or done.
CREATE TABLE IF NOT EXISTS prompts (kind TEXT PRIMARY KEY, day TEXT NOT NULL);
-- When each automation last ran (local time).
CREATE TABLE IF NOT EXISTS automation_runs (id TEXT PRIMARY KEY, at TEXT NOT NULL);
-- What automations found, kept for From the Gardener until you deal with it.
CREATE TABLE IF NOT EXISTS outcomes (id INTEGER PRIMARY KEY AUTOINCREMENT, automation TEXT NOT NULL, title TEXT NOT NULL, body TEXT NOT NULL, open TEXT, at TEXT NOT NULL, dismissed INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS summary_views (key TEXT PRIMARY KEY, json TEXT NOT NULL);
-- Suggestions you said no to ("weed:dup:a:b"), so they don't come back.
CREATE TABLE IF NOT EXISTS dismissed (key TEXT PRIMARY KEY, at TEXT NOT NULL);
-- Ideas the Gardener had from your notes, and what you made of them.
CREATE TABLE IF NOT EXISTS ideas (id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, title TEXT NOT NULL, why TEXT NOT NULL, step TEXT NOT NULL, sources TEXT NOT NULL, about TEXT NOT NULL, at TEXT NOT NULL, state TEXT NOT NULL DEFAULT 'new', seed_id TEXT);
-- What came out of transcribed meetings (never what was said), until you deal with it.
CREATE TABLE IF NOT EXISTS meeting_outcomes (id INTEGER PRIMARY KEY AUTOINCREMENT, seed_id TEXT NOT NULL, json TEXT NOT NULL, at TEXT NOT NULL, done INTEGER NOT NULL DEFAULT 0);
-- How you answer the Gardener's prompts ("shown", "opened", "done"), so it can
-- move them to when you actually use them, and back off from ones you ignore.
CREATE TABLE IF NOT EXISTS prompt_log (kind TEXT NOT NULL, day TEXT NOT NULL, minute INTEGER NOT NULL, action TEXT NOT NULL, PRIMARY KEY (kind, day, action));
CREATE TABLE IF NOT EXISTS summaries (key TEXT PRIMARY KEY, text TEXT NOT NULL, generated TEXT NOT NULL, hash TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS reviews (key TEXT PRIMARY KEY, status TEXT NOT NULL, until TEXT);
CREATE TABLE IF NOT EXISTS practice (key TEXT PRIMARY KEY, due TEXT NOT NULL, interval INTEGER NOT NULL, streak INTEGER NOT NULL, last TEXT, retired INTEGER NOT NULL DEFAULT 0);
"#;

pub const VISIT: &str = "visit";
pub const SEARCH: &str = "search";
pub const ACTIVE_SECS: &str = "active";
/// Opening a topic's page; its id is "plot/bed".
pub const TOPIC: &str = "topic";

impl Index {
    pub fn open(path: &Path) -> Result<Index> {
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent)?;
        }
        let db = Connection::open(path)?;
        db.pragma_update(None, "journal_mode", "WAL")?;
        db.execute_batch(SCHEMA)?;
        // Added later; the seeds are indexed again at every launch, which fills it in.
        if !db.prepare("SELECT 1 FROM pragma_table_info('seeds') WHERE name = 'private'")?.exists([])? {
            db.execute_batch("ALTER TABLE seeds ADD COLUMN private INTEGER NOT NULL DEFAULT 0")?;
        }
        Ok(Index { db })
    }

    /// A throwaway index (tests, and the MCP server, which reads the files itself).
    pub fn in_memory() -> Result<Index> {
        let db = Connection::open_in_memory()?;
        db.execute_batch(SCHEMA)?;
        Ok(Index { db })
    }

    /// Replaces the seed index with exactly these seeds.
    pub fn rebuild(&mut self, seeds: &[Seed]) -> Result<()> {
        let tx = self.db.transaction()?;
        tx.execute_batch("DELETE FROM seeds; DELETE FROM seeds_fts; DELETE FROM sprouts;")?;
        for s in seeds {
            upsert(&tx, s)?;
        }
        tx.execute("DELETE FROM embeddings WHERE id NOT IN (SELECT id FROM seeds)", [])?;
        tx.commit()?;
        Ok(())
    }

    pub fn upsert(&mut self, seed: &Seed) -> Result<()> {
        let tx = self.db.transaction()?;
        upsert(&tx, seed)?;
        tx.commit()?;
        Ok(())
    }

    /// Every indexed seed (without soil/vines, which only the files hold).
    pub fn seeds(&self) -> Result<Vec<Seed>> {
        let mut stmt = self.db.prepare(
            "SELECT id, path, title, plot, bed, created, updated, composted, body, markers, tended, private FROM seeds ORDER BY updated DESC",
        )?;
        let rows = stmt.query_map([], |r| {
            let markers: String = r.get(9)?;
            Ok(Seed {
                id: r.get(0)?,
                path: r.get(1)?,
                title: r.get(2)?,
                plot: r.get(3)?,
                bed: r.get(4)?,
                created: r.get(5)?,
                updated: r.get(6)?,
                composted: r.get(7)?,
                body: r.get(8)?,
                markers: serde_json::from_str(&markers).unwrap_or_default(),
                tended: r.get(10)?,
                private: r.get(11)?,
                ..Default::default()
            })
        })?;
        Ok(rows.collect::<std::result::Result<_, _>>()?)
    }

    pub fn remove(&mut self, id: &str) -> Result<()> {
        let tx = self.db.transaction()?;
        for sql in ["DELETE FROM seeds WHERE id = ?1", "DELETE FROM seeds_fts WHERE id = ?1", "DELETE FROM sprouts WHERE seed_id = ?1", "DELETE FROM blooms WHERE seed_id = ?1", "DELETE FROM embeddings WHERE id = ?1"] {
            tx.execute(sql, [id])?;
        }
        tx.commit()?;
        Ok(())
    }

    pub fn path_of(&self, id: &str) -> Result<Option<String>> {
        Ok(self.db.query_row("SELECT path FROM seeds WHERE id = ?1", [id], |r| r.get(0)).optional()?)
    }

    pub fn search(&self, query: &str, limit: usize) -> Result<Vec<SearchHit>> {
        self.matching(&fts_query(query), limit)
    }

    /// Notes with any of these words, with how many different ones they have
    /// and how many are in the title.
    pub fn search_any(&self, words: &[String], limit: usize) -> Result<Vec<(SearchHit, usize, usize)>> {
        let each: Vec<String> = words.iter().map(|w| fts_query(w)).filter(|w| !w.is_empty()).collect();
        let hits = self.matching(&each.join(" OR "), limit)?;
        let mut has: std::collections::HashMap<String, (usize, usize)> = Default::default();
        let mut stmt = self.db.prepare("SELECT id FROM seeds_fts WHERE seeds_fts MATCH ?1")?;
        for w in &each {
            for id in stmt.query_map([w], |r| r.get::<_, String>(0))?.flatten() {
                has.entry(id).or_default().0 += 1;
            }
            for id in stmt.query_map([format!("title : ({w})")], |r| r.get::<_, String>(0))?.flatten() {
                has.entry(id).or_default().1 += 1;
            }
        }
        Ok(hits.into_iter().map(|h| { let (n, t) = has.get(&h.id).copied().unwrap_or_default(); (h, n, t) }).collect())
    }

    fn matching(&self, fts: &str, limit: usize) -> Result<Vec<SearchHit>> {
        if fts.is_empty() {
            return Ok(vec![]);
        }
        let mut stmt = self.db.prepare(
            "SELECT s.id, s.title, s.bed, snippet(seeds_fts, 2, '<b>', '</b>', '…', 14), s.updated
             FROM seeds_fts f JOIN seeds s ON s.id = f.id
             WHERE seeds_fts MATCH ?1 AND s.composted = 0
             ORDER BY bm25(seeds_fts, 0.0, 4.0, 1.0) LIMIT ?2",
        )?;
        let rows = stmt.query_map(params![fts, limit as i64], |r| {
            Ok(SearchHit { id: r.get(0)?, title: r.get(1)?, bed: r.get(2)?, snippet: r.get(3)?, updated: r.get(4)? })
        })?;
        Ok(rows.collect::<std::result::Result<_, _>>()?)
    }

    /// Open sprouts, plus done ones when `include_done`: only those that
    /// bloomed on or after `done_since` (YYYY-MM-DD) when that's given.
    pub fn sprouts(&self, include_done: bool, done_since: Option<&str>) -> Result<Vec<Sprout>> {
        let mut stmt = self.db.prepare(
            "SELECT p.seed_id, s.title, s.bed, p.line, p.text, p.done, p.due, b.done_on
             FROM sprouts p JOIN seeds s ON s.id = p.seed_id
             LEFT JOIN blooms b ON b.seed_id = p.seed_id AND b.text = p.text
             WHERE s.composted = 0 AND (s.plot IS NULL OR s.plot != 'harvests')
               AND (p.done = 0 OR (?1 AND (?2 IS NULL OR b.done_on >= ?2)))
             ORDER BY s.updated DESC, p.line",
        )?;
        let rows = stmt.query_map(params![include_done, done_since], |r| {
            Ok(Sprout {
                seed_id: r.get(0)?,
                seed_title: r.get(1)?,
                bed: r.get(2)?,
                line: r.get::<_, i64>(3)? as usize,
                text: r.get(4)?,
                done: r.get(5)?,
                due: r.get(6)?,
                done_on: r.get(7)?,
            })
        })?;
        Ok(rows.collect::<std::result::Result<_, _>>()?)
    }

    /// Every (plot, bed) that has at least one live seed.
    pub fn beds_in_use(&self) -> Result<Vec<(String, String)>> {
        let mut stmt = self.db.prepare(
            "SELECT DISTINCT plot, bed FROM seeds WHERE bed IS NOT NULL AND plot IS NOT NULL AND composted = 0 ORDER BY plot, bed",
        )?;
        let rows = stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?;
        Ok(rows.collect::<std::result::Result<_, _>>()?)
    }

    // ------------------------------------------------------------ embeddings

    pub fn embedding_is_current(&self, id: &str, hash: &str, model: &str) -> Result<bool> {
        Ok(self
            .db
            .query_row("SELECT 1 FROM embeddings WHERE id = ?1 AND hash = ?2 AND model = ?3", params![id, hash, model], |_| Ok(()))
            .optional()?
            .is_some())
    }

    pub fn put_embedding(&self, id: &str, hash: &str, model: &str, v: &[f32]) -> Result<()> {
        let bytes: Vec<u8> = v.iter().flat_map(|f| f.to_le_bytes()).collect();
        self.db.execute(
            "INSERT OR REPLACE INTO embeddings (id, hash, model, vector) VALUES (?1, ?2, ?3, ?4)",
            params![id, hash, model, bytes],
        )?;
        Ok(())
    }

    /// For every seed, the others closely related to it (cosine >= `min_score`), strongest first.
    pub fn related(&self, min_score: f32) -> Result<std::collections::HashMap<String, Vec<(String, f32)>>> {
        let mut stmt = self.db.prepare(
            "SELECT e.id, e.vector FROM embeddings e JOIN seeds s ON s.id = e.id
             WHERE s.composted = 0 AND (s.plot IS NULL OR s.plot != 'harvests')",
        )?;
        let all: Vec<(String, Vec<f32>)> = stmt
            .query_map([], |r| Ok((r.get::<_, String>(0)?, to_vec(&r.get::<_, Vec<u8>>(1)?))))?
            .filter_map(|r| r.ok())
            .collect();
        let mut related: std::collections::HashMap<String, Vec<(String, f32)>> = std::collections::HashMap::new();
        for (i, (a, va)) in all.iter().enumerate() {
            for (b, vb) in &all[i + 1..] {
                // Vectors from different embedding models can't be compared.
                let score = if va.len() == vb.len() { cosine(va, vb) } else { 0.0 };
                if score >= min_score {
                    related.entry(a.clone()).or_default().push((b.clone(), score));
                    related.entry(b.clone()).or_default().push((a.clone(), score));
                }
            }
        }
        for v in related.values_mut() {
            v.sort_by(|x, y| y.1.total_cmp(&x.1));
        }
        Ok(related)
    }

    /// The seeds whose embeddings are closest to this one's (cosine similarity).
    pub fn similar(&self, id: &str, limit: usize, min_score: f32) -> Result<Vec<Vine>> {
        let Some(target) = self.vector(id)? else { return Ok(vec![]) };
        let mut stmt = self.db.prepare(
            "SELECT e.id, e.vector, s.title, s.bed FROM embeddings e JOIN seeds s ON s.id = e.id
             WHERE e.id != ?1 AND s.composted = 0 AND (s.plot IS NULL OR s.plot != 'harvests')",
        )?;
        let mut vines: Vec<Vine> = stmt
            .query_map([id], |r| {
                let v = to_vec(&r.get::<_, Vec<u8>>(1)?);
                Ok(Vine { id: r.get(0)?, title: r.get(2)?, bed: r.get(3)?, score: cosine(&target, &v) })
            })?
            .filter_map(|r| r.ok())
            .filter(|v| v.score >= min_score)
            .collect();
        vines.sort_by(|a, b| b.score.total_cmp(&a.score));
        vines.truncate(limit);
        Ok(vines)
    }

    fn vector(&self, id: &str) -> Result<Option<Vec<f32>>> {
        Ok(self
            .db
            .query_row("SELECT vector FROM embeddings WHERE id = ?1", [id], |r| r.get::<_, Vec<u8>>(0))
            .optional()?
            .map(|b| to_vec(&b)))
    }

    // ------------------------------------------------------------ people

    pub fn remember_people(&self, people: &[Person]) -> Result<()> {
        let now = chrono::Utc::now().to_rfc3339();
        for p in people {
            let key = p.email.clone().unwrap_or_else(|| p.name.to_lowercase());
            if p.name.trim().is_empty() {
                continue;
            }
            self.db.execute(
                "INSERT INTO people (key, name, email, source, last_seen) VALUES (?1, ?2, ?3, ?4, ?5)
                 ON CONFLICT(key) DO UPDATE SET name = excluded.name, last_seen = excluded.last_seen",
                params![key, p.name, p.email, p.source, now],
            )?;
        }
        Ok(())
    }

    pub fn people(&self, query: &str, limit: usize) -> Result<Vec<Person>> {
        let like = format!("%{}%", query.to_lowercase());
        let mut stmt = self.db.prepare(
            "SELECT name, email, source FROM people
             WHERE lower(name) LIKE ?1 OR lower(coalesce(email, '')) LIKE ?1
             ORDER BY last_seen DESC LIMIT ?2",
        )?;
        let rows = stmt.query_map(params![like, limit as i64], |r| {
            Ok(Person { name: r.get(0)?, email: r.get(1)?, source: r.get(2)? })
        })?;
        Ok(rows.collect::<std::result::Result<_, _>>()?)
    }

    // ------------------------------------------------------------ jira cache

    pub fn cached_jira(&self, key: &str, max_age_secs: i64) -> Result<Option<String>> {
        let now = chrono::Utc::now().timestamp();
        Ok(self
            .db
            .query_row("SELECT json FROM jira_cache WHERE key = ?1 AND fetched > ?2", params![key, now - max_age_secs], |r| r.get(0))
            .optional()?)
    }

    pub fn cache_jira(&self, key: &str, json: &str) -> Result<()> {
        self.db.execute(
            "INSERT OR REPLACE INTO jira_cache (key, json, fetched) VALUES (?1, ?2, ?3)",
            params![key, json, chrono::Utc::now().timestamp()],
        )?;
        Ok(())
    }

    // ------------------------------------------------------------ attention

    pub fn record_activity(&self, id: &str, kind: &str, amount: f32) -> Result<()> {
        let day = chrono::Local::now().format("%Y-%m-%d").to_string();
        self.db.execute(
            "INSERT INTO activity (id, kind, day, amount) VALUES (?1, ?2, ?3, ?4)
             ON CONFLICT (id, kind, day) DO UPDATE SET amount = amount + excluded.amount",
            params![id, kind, day, amount],
        )?;
        Ok(())
    }

    /// Attention that fades by half each week: an opening counts one (three a
    /// day at most), as do five minutes spent in it.
    pub fn heat(&self) -> Result<std::collections::HashMap<String, f32>> {
        self.faded(&[VISIT, ACTIVE_SECS])
    }

    /// The same for topic pages you open, by "plot/bed".
    pub fn topic_heat(&self) -> Result<std::collections::HashMap<String, f32>> {
        self.faded(&[TOPIC])
    }

    fn faded(&self, kinds: &[&str]) -> Result<std::collections::HashMap<String, f32>> {
        let today = chrono::Local::now().date_naive();
        let since = (today - chrono::Duration::days(60)).format("%Y-%m-%d").to_string();
        let mut stmt = self.db.prepare("SELECT id, kind, day, amount FROM activity WHERE day >= ?1")?;
        let rows = stmt.query_map([since], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, String>(2)?, r.get::<_, f64>(3)? as f32)))?;
        let mut out: std::collections::HashMap<String, f32> = Default::default();
        for (id, kind, day, amount) in rows.flatten().filter(|r| kinds.contains(&r.1.as_str())) {
            let Ok(d) = chrono::NaiveDate::parse_from_str(&day, "%Y-%m-%d") else { continue };
            let age = (today - d).num_days().max(0) as f32;
            let n = if kind == ACTIVE_SECS { (amount / 300.0).min(6.0) } else { amount.min(3.0) };
            *out.entry(id).or_default() += n * 0.5f32.powf(age / 7.0);
        }
        Ok(out)
    }

    /// Each seed's attention: last 7 days, last 30 days and all time.
    pub fn usage(&self) -> Result<std::collections::HashMap<String, Usage>> {
        let today = chrono::Local::now().date_naive();
        let d7 = (today - chrono::Duration::days(6)).format("%Y-%m-%d").to_string();
        let d30 = (today - chrono::Duration::days(29)).format("%Y-%m-%d").to_string();
        let mut stmt = self.db.prepare(
            "SELECT id, kind,
                    COALESCE(SUM(CASE WHEN day >= ?1 THEN amount END), 0),
                    COALESCE(SUM(CASE WHEN day >= ?2 THEN amount END), 0),
                    SUM(amount), MAX(day)
             FROM activity GROUP BY id, kind",
        )?;
        let rows = stmt.query_map(params![d7, d30], |r| {
            Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, f64>(2)? as f32, r.get::<_, f64>(3)? as f32, r.get::<_, f64>(4)? as f32, r.get::<_, String>(5)?))
        })?;
        let mut out: std::collections::HashMap<String, Usage> = std::collections::HashMap::new();
        for row in rows {
            let (id, kind, week, month, all, last) = row?;
            let u = out.entry(id).or_default();
            match kind.as_str() {
                VISIT => {
                    u.visits_7d = week;
                    u.visits_30d = month;
                    u.visits_all = all;
                }
                SEARCH => {
                    u.searches_7d = week;
                    u.searches_all = all;
                }
                ACTIVE_SECS => {
                    u.active_mins_7d = week / 60.0;
                    u.active_mins_all = all / 60.0;
                }
                _ => {}
            }
            if Some(&last) > u.last_active.as_ref() {
                u.last_active = Some(last);
            }
        }
        Ok(out)
    }

    /// The whole garden's attention, day by day, for the last `days` days.
    pub fn activity_by_day(&self, days: i64) -> Result<Vec<DayActivity>> {
        let today = chrono::Local::now().date_naive();
        let mut out: Vec<DayActivity> = (0..days)
            .rev()
            .map(|i| DayActivity { day: (today - chrono::Duration::days(i)).format("%Y-%m-%d").to_string(), ..Default::default() })
            .collect();
        let mut stmt = self.db.prepare("SELECT day, kind, SUM(amount) FROM activity WHERE day >= ?1 GROUP BY day, kind")?;
        let rows = stmt.query_map([&out[0].day], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, f64>(2)? as f32)))?;
        for row in rows {
            let (day, kind, amount) = row?;
            if let Some(d) = out.iter_mut().find(|d| d.day == day) {
                match kind.as_str() {
                    VISIT => d.visits += amount,
                    SEARCH => d.searches += amount,
                    ACTIVE_SECS => d.active_mins += amount / 60.0,
                    _ => {}
                }
            }
        }
        Ok(out)
    }

    // ------------------------------------------------------------ choices

    /// What you decided that isn't in a note, by kind and key (see `choices`).
    pub fn choices(&self) -> Result<BTreeMap<String, BTreeMap<String, serde_json::Value>>> {
        use serde_json::json;
        let mut out: BTreeMap<String, BTreeMap<String, serde_json::Value>> = BTreeMap::new();
        let mut take = |kind: &str, sql: &str, row: &dyn Fn(&rusqlite::Row) -> rusqlite::Result<(String, serde_json::Value)>| -> Result<()> {
            let mut stmt = self.db.prepare(sql)?;
            let rows = stmt.query_map([], |r| row(r))?;
            out.insert(kind.to_string(), rows.flatten().collect());
            Ok(())
        };
        take("dismissed", "SELECT key, at FROM dismissed", &|r| Ok((r.get(0)?, json!(r.get::<_, String>(1)?))))?;
        take("snoozes", "SELECT id, until FROM snoozes", &|r| Ok((r.get(0)?, json!(r.get::<_, String>(1)?))))?;
        take("reviews", "SELECT key, status, until FROM reviews", &|r| Ok((r.get(0)?, json!([r.get::<_, String>(1)?, r.get::<_, Option<String>>(2)?]))))?;
        take("practice", "SELECT key, due, interval, streak, last, retired FROM practice", &|r| {
            Ok((r.get(0)?, json!([r.get::<_, String>(1)?, r.get::<_, i64>(2)?, r.get::<_, i64>(3)?, r.get::<_, Option<String>>(4)?, r.get::<_, i64>(5)? != 0])))
        })?;
        // One that's over is nothing to pass on.
        let now = chrono::Utc::now().to_rfc3339();
        if let Some(t) = out.get_mut("snoozes") {
            t.retain(|_, v| v.as_str().is_some_and(|u| u > now.as_str()));
        }
        Ok(out)
    }

    /// Sets one choice from another Mac, or takes it away (`None`). Kinds this
    /// version doesn't know are left alone.
    pub fn set_choice(&self, kind: &str, key: &str, v: Option<&serde_json::Value>) -> Result<()> {
        let s = |i: usize| v.and_then(|v| v.get(i)).and_then(|x| x.as_str()).map(str::to_string);
        let n = |i: usize| v.and_then(|v| v.get(i)).and_then(|x| x.as_i64()).unwrap_or(0);
        match (kind, v) {
            ("dismissed", None) => self.db.execute("DELETE FROM dismissed WHERE key = ?1", [key])?,
            ("dismissed", Some(v)) => self.db.execute("INSERT OR REPLACE INTO dismissed (key, at) VALUES (?1, ?2)", params![key, v.as_str().unwrap_or_default()])?,
            ("snoozes", None) => self.db.execute("DELETE FROM snoozes WHERE id = ?1", [key])?,
            ("snoozes", Some(v)) => self.db.execute("INSERT OR REPLACE INTO snoozes (id, until) VALUES (?1, ?2)", params![key, v.as_str().unwrap_or_default()])?,
            ("reviews", None) => self.db.execute("DELETE FROM reviews WHERE key = ?1", [key])?,
            ("reviews", Some(_)) => self.db.execute("INSERT OR REPLACE INTO reviews (key, status, until) VALUES (?1, ?2, ?3)", params![key, s(0).unwrap_or_default(), s(1)])?,
            ("practice", None) => self.db.execute("DELETE FROM practice WHERE key = ?1", [key])?,
            ("practice", Some(v)) => self.db.execute(
                "INSERT OR REPLACE INTO practice (key, due, interval, streak, last, retired) VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
                params![key, s(0).unwrap_or_default(), n(1), n(2), s(3), v.get(4).and_then(|x| x.as_bool()).unwrap_or(false) as i64],
            )?,
            _ => 0,
        };
        Ok(())
    }

    // ------------------------------------------------------------ practice

    /// Each practice card's schedule: key -> (due, interval days, streak, retired).
    pub fn practice_states(&self) -> Result<std::collections::HashMap<String, (String, i64, i64, bool)>> {
        let mut stmt = self.db.prepare("SELECT key, due, interval, streak, retired FROM practice")?;
        let rows = stmt.query_map([], |r| Ok((r.get::<_, String>(0)?, (r.get(1)?, r.get(2)?, r.get(3)?, r.get::<_, i64>(4)? != 0))))?;
        Ok(rows.filter_map(|r| r.ok()).collect())
    }

    pub fn set_practice(&self, key: &str, due: &str, interval: i64, streak: i64, retired: bool) -> Result<()> {
        self.db.execute(
            "INSERT OR REPLACE INTO practice (key, due, interval, streak, last, retired) VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
            params![key, due, interval, streak, chrono::Local::now().format("%Y-%m-%d").to_string(), retired as i64],
        )?;
        Ok(())
    }

    // ------------------------------------------------------------ plant labels

    /// The Gardener's one- or two-word label for each seed (kept in the summaries table).
    pub fn labels(&self) -> Result<std::collections::HashMap<String, String>> {
        let mut stmt = self.db.prepare("SELECT key, text FROM summaries WHERE key LIKE 'label:%'")?;
        let rows = stmt.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))?;
        Ok(rows.filter_map(|r| r.ok()).map(|(k, t)| (k.trim_start_matches("label:").to_string(), t)).collect())
    }

    // ------------------------------------------------------------ bed summaries

    /// A saved summary: (text, generated, hash of what it summarized).
    pub fn summary(&self, key: &str) -> Result<Option<(String, String, String)>> {
        Ok(self
            .db
            .query_row("SELECT text, generated, hash FROM summaries WHERE key = ?1", [key], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
            .optional()?
            // older summaries a small model wrote as JSON read as words
            .map(|(t, g, h): (String, String, String)| (if key.starts_with("label:") { t } else { crate::ollama::prose(&t) }, g, h)))
    }

    /// A summary's versions for each reader, as JSON.
    pub fn views(&self, key: &str) -> Result<Option<String>> {
        Ok(self.db.query_row("SELECT json FROM summary_views WHERE key = ?1", [key], |r| r.get(0)).optional()?)
    }

    pub fn put_views(&self, key: &str, json: &str) -> Result<()> {
        self.db.execute("INSERT OR REPLACE INTO summary_views (key, json) VALUES (?1, ?2)", params![key, json])?;
        Ok(())
    }

    pub fn put_summary(&self, key: &str, text: &str, generated: &str, hash: &str) -> Result<()> {
        self.db.execute("INSERT OR REPLACE INTO summaries (key, text, generated, hash) VALUES (?1, ?2, ?3, ?4)", params![key, text, generated, hash])?;
        self.log_work("summary", 1.0)?;
        Ok(())
    }

    // ------------------------------------------------------------ your rhythm

    /// Notes that you're writing in `id` right now.
    pub fn record_writing(&self, id: &str) -> Result<()> {
        let now = chrono::Local::now();
        let minute = now.format("%H").to_string().parse::<i64>().unwrap_or(0) * 60 + now.format("%M").to_string().parse::<i64>().unwrap_or(0);
        self.db.execute("INSERT OR IGNORE INTO writing (id, day, minute) VALUES (?1, ?2, ?3)", params![id, now.format("%Y-%m-%d").to_string(), minute])?;
        Ok(())
    }

    /// Every (note, local time) you wrote at, since `since` (YYYY-MM-DD).
    pub fn writing_since(&self, since: &str) -> Result<Vec<(String, chrono::NaiveDateTime)>> {
        let mut stmt = self.db.prepare("SELECT id, day, minute FROM writing WHERE day >= ?1")?;
        let rows = stmt.query_map([since], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, i64>(2)?)))?;
        Ok(rows
            .filter_map(|r| r.ok())
            .filter_map(|(id, day, m)| {
                let d = chrono::NaiveDate::parse_from_str(&day, "%Y-%m-%d").ok()?;
                Some((id, d.and_hms_opt((m / 60) as u32, (m % 60) as u32, 0)?))
            })
            .collect())
    }

    pub fn last_run(&self, id: &str) -> Option<String> {
        self.db.query_row("SELECT at FROM automation_runs WHERE id = ?1", [id], |r| r.get(0)).ok()
    }

    pub fn add_outcome(&self, automation: &str, title: &str, body: &str, open: Option<&serde_json::Value>) -> Result<()> {
        let at = chrono::Local::now().to_rfc3339();
        // A newer result from the same automation replaces an unread older one.
        self.db.execute("UPDATE outcomes SET dismissed = 1 WHERE automation = ?1 AND dismissed = 0", [automation])?;
        self.db.execute(
            "INSERT INTO outcomes (automation, title, body, open, at) VALUES (?1, ?2, ?3, ?4, ?5)",
            params![automation, title, body, open.map(|o| o.to_string()), at],
        )?;
        Ok(())
    }

    /// (id, automation, title, body, open, at, dismissed), newest first.
    #[allow(clippy::type_complexity)]
    pub fn outcomes(&self, limit: usize) -> Result<Vec<(i64, String, String, String, Option<String>, String, bool)>> {
        let mut stmt = self.db.prepare("SELECT id, automation, title, body, open, at, dismissed FROM outcomes ORDER BY id DESC LIMIT ?1")?;
        let rows = stmt.query_map([limit as i64], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?, r.get::<_, i64>(6)? != 0)))?;
        Ok(rows.collect::<std::result::Result<_, _>>()?)
    }

    pub fn dismiss_outcome(&self, id: i64) -> Result<()> {
        self.db.execute("UPDATE outcomes SET dismissed = 1 WHERE id = ?1", [id])?;
        Ok(())
    }

    pub fn dismiss(&self, key: &str) -> Result<()> {
        self.db.execute("INSERT OR REPLACE INTO dismissed (key, at) VALUES (?1, ?2)", params![key, chrono::Local::now().to_rfc3339()])?;
        Ok(())
    }

    /// Takes back a remembered answer.
    pub fn forget(&self, key: &str) -> Result<()> {
        self.db.execute("DELETE FROM dismissed WHERE key = ?1", [key])?;
        Ok(())
    }

    pub fn dismissed(&self) -> Result<std::collections::HashSet<String>> {
        let mut stmt = self.db.prepare("SELECT key FROM dismissed")?;
        let rows = stmt.query_map([], |r| r.get::<_, String>(0))?;
        Ok(rows.collect::<std::result::Result<_, _>>()?)
    }

    pub fn set_last_run(&self, id: &str) -> Result<()> {
        let at = chrono::Local::now().format("%Y-%m-%dT%H:%M:%S").to_string();
        self.db.execute("INSERT OR REPLACE INTO automation_runs (id, at) VALUES (?1, ?2)", params![id, at])?;
        Ok(())
    }

    pub fn prompt_day(&self, kind: &str) -> Option<String> {
        self.db.query_row("SELECT day FROM prompts WHERE kind = ?1", [kind], |r| r.get(0)).ok()
    }

    pub fn set_prompt_day(&self, kind: &str, day: &str) -> Result<()> {
        self.db.execute("INSERT OR REPLACE INTO prompts (kind, day) VALUES (?1, ?2)", params![kind, day])?;
        Ok(())
    }

    /// Notes what you did with a prompt today: "shown", "opened" or "done".
    pub fn log_prompt(&self, kind: &str, action: &str) -> Result<()> {
        let now = chrono::Local::now();
        let minute = now.format("%H").to_string().parse::<i64>().unwrap_or(0) * 60 + now.format("%M").to_string().parse::<i64>().unwrap_or(0);
        self.db.execute(
            "INSERT OR IGNORE INTO prompt_log (kind, day, minute, action) VALUES (?1, ?2, ?3, ?4)",
            params![kind, now.format("%Y-%m-%d").to_string(), minute, action],
        )?;
        Ok(())
    }

    /// Each day's (day, minute, action) for a prompt, newest first.
    pub fn prompt_history(&self, kind: &str) -> Result<Vec<(String, u32, String)>> {
        let mut stmt = self.db.prepare("SELECT day, minute, action FROM prompt_log WHERE kind = ?1 ORDER BY day DESC LIMIT 200")?;
        let rows = stmt.query_map([kind], |r| Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)? as u32, r.get::<_, String>(2)?)))?;
        Ok(rows.filter_map(|r| r.ok()).collect())
    }

    // ------------------------------------------------------------ the Gardener's work

    /// Counts a piece of the Gardener's work today ("sorted", "answer", "tool"…).
    pub fn log_work(&self, kind: &str, amount: f32) -> Result<()> {
        if amount <= 0.0 {
            return Ok(());
        }
        let day = chrono::Local::now().format("%Y-%m-%d").to_string();
        self.db.execute(
            "INSERT INTO gardener_log (day, kind, amount) VALUES (?1, ?2, ?3) ON CONFLICT (day, kind) DO UPDATE SET amount = amount + ?3",
            params![day, kind, amount as f64],
        )?;
        Ok(())
    }

    pub fn work_log(&self) -> Result<Vec<crate::recap::WorkEntry>> {
        let mut stmt = self.db.prepare("SELECT day, kind, amount FROM gardener_log ORDER BY day")?;
        let rows = stmt.query_map([], |r| Ok(crate::recap::WorkEntry { day: r.get(0)?, kind: r.get(1)?, amount: r.get::<_, f64>(2)? as f32 }))?;
        Ok(rows.collect::<std::result::Result<_, _>>()?)
    }

    /// Every day with any activity, oldest first.
    pub fn all_activity(&self) -> Result<Vec<crate::recap::RecapDay>> {
        let mut stmt = self.db.prepare(
            "SELECT day, SUM(CASE WHEN kind = ?1 THEN amount ELSE 0 END), SUM(CASE WHEN kind = ?2 THEN amount ELSE 0 END), SUM(CASE WHEN kind = ?3 THEN amount ELSE 0 END) / 60.0
             FROM activity GROUP BY day ORDER BY day",
        )?;
        let rows = stmt.query_map(params![VISIT, SEARCH, ACTIVE_SECS], |r| {
            Ok(crate::recap::RecapDay { day: r.get(0)?, visits: r.get::<_, f64>(1)? as f32, searches: r.get::<_, f64>(2)? as f32, active_mins: r.get::<_, f64>(3)? as f32 })
        })?;
        Ok(rows.collect::<std::result::Result<_, _>>()?)
    }

    /// The day each kept summary was written.
    pub fn summary_days(&self) -> Result<Vec<String>> {
        let mut stmt = self.db.prepare("SELECT generated FROM summaries WHERE key NOT LIKE 'label:%'")?;
        let rows = stmt.query_map([], |r| r.get::<_, String>(0))?;
        Ok(rows.filter_map(|r| r.ok()).map(|g| g.chars().take(10).collect()).collect())
    }

    /// The day every sprout bloomed, and how many are still open.
    pub fn bloom_days(&self) -> Result<(Vec<String>, usize)> {
        let mut stmt = self.db.prepare("SELECT b.done_on FROM blooms b JOIN seeds s ON s.id = b.seed_id")?;
        let days = stmt.query_map([], |r| r.get::<_, String>(0))?.filter_map(|r| r.ok()).collect();
        let open: i64 = self.db.query_row("SELECT COUNT(*) FROM sprouts p JOIN seeds s ON s.id = p.seed_id WHERE p.done = 0 AND s.composted = 0", [], |r| r.get(0))?;
        Ok((days, open as usize))
    }

    /// Seeds you spent active time on, on a given day (YYYY-MM-DD).
    pub fn active_on(&self, day: &str) -> Result<Vec<String>> {
        let mut stmt = self.db.prepare("SELECT DISTINCT id FROM activity WHERE day = ?1 AND (kind = ?2 OR kind = ?3)")?;
        let rows = stmt.query_map(params![day, ACTIVE_SECS, VISIT], |r| r.get::<_, String>(0))?;
        Ok(rows.flatten().collect())
    }

    /// What you did with each loose thread: key -> (status, snoozed until).
    pub fn reviews(&self) -> Result<std::collections::HashMap<String, (String, Option<String>)>> {
        let mut stmt = self.db.prepare("SELECT key, status, until FROM reviews")?;
        let rows = stmt.query_map([], |r| Ok((r.get::<_, String>(0)?, (r.get::<_, String>(1)?, r.get::<_, Option<String>>(2)?))))?;
        Ok(rows.flatten().collect())
    }

    pub fn set_review(&self, key: &str, status: &str, until: Option<&str>) -> Result<()> {
        self.db.execute("INSERT OR REPLACE INTO reviews (key, status, until) VALUES (?1, ?2, ?3)", params![key, status, until])?;
        Ok(())
    }

    /// The seeds whose embeddings are closest to a vector (for text that isn't a seed yet).
    pub fn nearest(&self, target: &[f32], limit: usize, min_score: f32) -> Result<Vec<Vine>> {
        let mut stmt = self.db.prepare(
            "SELECT e.id, e.vector, s.title, s.bed FROM embeddings e JOIN seeds s ON s.id = e.id
             WHERE s.composted = 0 AND (s.plot IS NULL OR s.plot != 'harvests')",
        )?;
        let mut vines: Vec<Vine> = stmt
            .query_map([], |r| {
                let v = to_vec(&r.get::<_, Vec<u8>>(1)?);
                Ok(Vine { id: r.get(0)?, title: r.get(2)?, bed: r.get(3)?, score: if v.len() == target.len() { cosine(target, &v) } else { 0.0 } })
            })?
            .filter_map(|r| r.ok())
            .filter(|v| v.score >= min_score)
            .collect();
        vines.sort_by(|a, b| b.score.total_cmp(&a.score));
        vines.truncate(limit);
        Ok(vines)
    }

    // ------------------------------------------------------------ visits (sunlight)

    pub fn record_visit(&self, id: &str) -> Result<()> {
        self.db.execute(
            "INSERT OR REPLACE INTO visits (id, last_visited) VALUES (?1, ?2)",
            params![id, chrono::Utc::now().to_rfc3339()],
        )?;
        Ok(())
    }

    pub fn snooze(&self, id: &str, days: i64) -> Result<()> {
        let until = (chrono::Utc::now() + chrono::Duration::days(days)).to_rfc3339();
        self.db.execute("INSERT OR REPLACE INTO snoozes (id, until) VALUES (?1, ?2)", params![id, until])?;
        Ok(())
    }

    /// Seeds whose nudges are snoozed right now.
    pub fn snoozed(&self) -> Result<std::collections::HashSet<String>> {
        let now = chrono::Utc::now().to_rfc3339();
        let mut stmt = self.db.prepare("SELECT id FROM snoozes WHERE until > ?1")?;
        let rows = stmt.query_map([now], |r| r.get(0))?;
        Ok(rows.collect::<std::result::Result<_, _>>()?)
    }

    pub fn visits(&self) -> Result<std::collections::HashMap<String, String>> {
        let mut stmt = self.db.prepare("SELECT id, last_visited FROM visits")?;
        let rows = stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?;
        Ok(rows.collect::<std::result::Result<_, _>>()?)
    }
}

fn upsert(tx: &rusqlite::Transaction, s: &Seed) -> Result<()> {
    tx.execute("DELETE FROM seeds_fts WHERE id = ?1", [&s.id])?;
    tx.execute("DELETE FROM sprouts WHERE seed_id = ?1", [&s.id])?;
    tx.execute(
        "INSERT OR REPLACE INTO seeds (id, path, title, plot, bed, created, updated, composted, body, markers, tended, hash, private)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)",
        params![
            s.id,
            s.path,
            s.title,
            s.plot,
            s.bed,
            s.created,
            s.updated,
            s.composted,
            s.body,
            serde_json::to_string(&s.markers)?,
            s.tended,
            embed_hash(s),
            s.private,
        ],
    )?;
    tx.execute(
        "INSERT INTO seeds_fts (id, title, body) VALUES (?1, ?2, ?3)",
        params![s.id, s.title, format!("{}\n{}", text::plain_text(&s.body), crate::images::words_in(&s.body))],
    )?;
    let sprouts = text::sprouts(&s.id, &s.title, s.bed.as_deref(), &s.body);
    for sp in &sprouts {
        tx.execute(
            "INSERT OR REPLACE INTO sprouts (seed_id, line, text, done, due) VALUES (?1, ?2, ?3, ?4, ?5)",
            params![s.id, sp.line as i64, sp.text, sp.done, sp.due],
        )?;
    }
    record_blooms(tx, s, &sprouts)?;
    Ok(())
}

/// Dates each newly done sprout and forgets ones ticked off again. A new
/// one bloomed when the seed last changed (today, when you just ticked it);
/// a "✅ date" in the line itself wins.
fn record_blooms(tx: &rusqlite::Transaction, s: &Seed, sprouts: &[Sprout]) -> Result<()> {
    let today = chrono::Local::now().format("%Y-%m-%d").to_string();
    let changed = s.updated.get(..10).filter(|d| *d <= today.as_str()).unwrap_or(&today).to_string();
    let done: Vec<&Sprout> = sprouts.iter().filter(|p| p.done).collect();
    let kept: Vec<String> = {
        let mut stmt = tx.prepare("SELECT text FROM blooms WHERE seed_id = ?1")?;
        let rows = stmt.query_map([&s.id], |r| r.get::<_, String>(0))?;
        rows.collect::<std::result::Result<_, _>>()?
    };
    for text in kept.iter().filter(|t| !done.iter().any(|p| &p.text == *t)) {
        tx.execute("DELETE FROM blooms WHERE seed_id = ?1 AND text = ?2", params![s.id, text])?;
    }
    for p in done {
        match &p.done_on {
            Some(d) => tx.execute("INSERT OR REPLACE INTO blooms (seed_id, text, done_on) VALUES (?1, ?2, ?3)", params![s.id, p.text, d])?,
            None => tx.execute("INSERT OR IGNORE INTO blooms (seed_id, text, done_on) VALUES (?1, ?2, ?3)", params![s.id, p.text, changed])?,
        };
    }
    Ok(())
}

/// What an embedding is computed from; when this changes, re-embed.
pub fn embed_text(s: &Seed) -> String {
    let mut t = s.title.clone();
    if let Some(e) = &s.soil.event {
        t.push_str(&format!("\nMeeting: {}", e.title));
    }
    t.push('\n');
    t.push_str(&text::plain_text(&s.body));
    // What its pictures say and show.
    let pictures = crate::images::words_in(&s.body);
    if !pictures.is_empty() {
        t.push_str("\n");
        t.push_str(&pictures);
    }
    t.chars().take(6000).collect()
}

pub fn embed_hash(s: &Seed) -> String {
    text::content_hash(&embed_text(s))
}

/// Turns what someone types into a safe FTS5 query: each word is a prefix match.
fn fts_query(q: &str) -> String {
    q.split(|c: char| !c.is_alphanumeric())
        .filter(|w| !w.is_empty())
        .map(|w| format!("\"{w}\"*"))
        .collect::<Vec<_>>()
        .join(" ")
}

fn to_vec(bytes: &[u8]) -> Vec<f32> {
    bytes.chunks_exact(4).map(|c| f32::from_le_bytes([c[0], c[1], c[2], c[3]])).collect()
}

pub fn cosine(a: &[f32], b: &[f32]) -> f32 {
    if a.len() != b.len() || a.is_empty() {
        return 0.0;
    }
    let (mut dot, mut na, mut nb) = (0.0f32, 0.0f32, 0.0f32);
    for (x, y) in a.iter().zip(b) {
        dot += x * y;
        na += x * x;
        nb += y * y;
    }
    if na == 0.0 || nb == 0.0 {
        0.0
    } else {
        dot / (na.sqrt() * nb.sqrt())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn seed(id: &str, title: &str, body: &str) -> Seed {
        Seed {
            id: id.into(),
            title: title.into(),
            created: "2026-12-17T10:00:00Z".into(),
            updated: "2026-12-17T10:00:00Z".into(),
            body: body.into(),
            ..Default::default()
        }
    }

    #[test]
    fn counts_attention_by_day() {
        let ix = Index::in_memory().unwrap();
        ix.record_activity("a", VISIT, 1.0).unwrap();
        ix.record_activity("a", VISIT, 1.0).unwrap();
        ix.record_activity("a", SEARCH, 1.0).unwrap();
        ix.record_activity("a", ACTIVE_SECS, 300.0).unwrap();
        let u = &ix.usage().unwrap()["a"];
        assert_eq!((u.visits_7d, u.visits_all, u.searches_7d, u.active_mins_7d), (2.0, 2.0, 1.0, 5.0));
        let days = ix.activity_by_day(14).unwrap();
        assert_eq!(days.len(), 14);
        assert_eq!(days.last().unwrap().visits, 2.0);
        ix.put_summary("p/b", "hi", "now", "h").unwrap();
        assert_eq!(ix.summary("p/b").unwrap().unwrap().0, "hi");
    }

    #[test]
    fn remembers_when_sprouts_bloomed() {
        let mut ix = Index::in_memory().unwrap();
        let mut a = seed("a", "Plan", "- [x] old win\n- [x] imported ✅ 2026-12-10\n- [ ] still open\n");
        a.updated = "2025-01-05T10:00:00Z".into();
        ix.rebuild(&[a.clone()]).unwrap();
        let all = ix.sprouts(true, None).unwrap();
        let on = |t: &str| all.iter().find(|p| p.text == t).and_then(|p| p.done_on.clone());
        assert_eq!(on("old win").as_deref(), Some("2025-01-05"), "dated by the seed's last change");
        assert_eq!(on("imported").as_deref(), Some("2026-12-10"), "an Obsidian ✅ date wins, and leaves the text");
        let recent = ix.sprouts(true, Some("2026-12-01")).unwrap();
        assert_eq!(recent.iter().map(|p| p.text.as_str()).collect::<Vec<_>>(), vec!["imported", "still open"]);
        // Ticking a new one later dates it then; the old date stays put.
        a.body.push_str("- [x] new win\n");
        a.updated = "2026-12-15T10:00:00Z".into();
        ix.rebuild(&[a.clone()]).unwrap();
        let all = ix.sprouts(true, None).unwrap();
        let on = |t: &str| all.iter().find(|p| p.text == t).and_then(|p| p.done_on.clone());
        assert_eq!((on("old win").as_deref(), on("new win").as_deref()), (Some("2025-01-05"), Some("2026-12-15")));
    }

    #[test]
    fn searches_and_lists_sprouts() {
        let mut ix = Index::in_memory().unwrap();
        ix.rebuild(&[
            seed("a", "Hiring sync", "We discussed **hiring** plans\n- [ ] post the role\n"),
            seed("b", "Migration", "Database migration notes\n- [x] backup\n"),
        ])
        .unwrap();
        let hits = ix.search("hir", 10).unwrap();
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0].id, "a");
        assert!(ix.search("\"; DROP TABLE seeds; --", 10).unwrap().is_empty());

        assert_eq!(ix.sprouts(false, None).unwrap().len(), 1);
        assert_eq!(ix.sprouts(true, None).unwrap().len(), 2);
    }

    #[test]
    fn finds_similar_seeds() {
        let mut ix = Index::in_memory().unwrap();
        ix.rebuild(&[seed("a", "A", ""), seed("b", "B", ""), seed("c", "C", "")]).unwrap();
        ix.put_embedding("a", "h", "m", &[1.0, 0.0, 0.0]).unwrap();
        ix.put_embedding("b", "h", "m", &[0.9, 0.1, 0.0]).unwrap();
        ix.put_embedding("c", "h", "m", &[0.0, 1.0, 0.0]).unwrap();
        let v = ix.similar("a", 5, 0.5).unwrap();
        assert_eq!(v.len(), 1);
        assert_eq!(v[0].id, "b");
        assert!(ix.embedding_is_current("a", "h", "m").unwrap());
        assert!(!ix.embedding_is_current("a", "other", "m").unwrap());
    }

    #[test]
    fn remembers_people() {
        let ix = Index::in_memory().unwrap();
        ix.remember_people(&[Person { name: "Sarah Chen".into(), email: Some("sarah@x.com".into()), source: Some("calendar".into()) }])
            .unwrap();
        assert_eq!(ix.people("sar", 5).unwrap().len(), 1);
        assert_eq!(ix.people("x.com", 5).unwrap().len(), 1);
        assert!(ix.people("zed", 5).unwrap().is_empty());
    }
}
