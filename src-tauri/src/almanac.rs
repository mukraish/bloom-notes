//! The Almanac: settings, stored as TOML in the app's config folder.
//! Secrets never live here; see `secrets.rs`.

use crate::error::Result;
use crate::persona::Persona;
use crate::strategy::Strategy;
use serde::{Deserialize, Serialize};
use std::path::PathBuf;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct Almanac {
    /// What kind of garden this is; shapes how the Gardener organizes it.
    pub persona: Persona,
    /// The note-taking strategy the garden is organized by.
    pub strategy: Strategy,
    /// Write a daily wrap-up at the end of each workday.
    pub auto_daily_report: bool,
    /// Write a weekly summary on Friday afternoons.
    pub auto_weekly_report: bool,
    /// Keep the Gardener's field and bed summaries current: rewrite a few
    /// after changes, and all that are out of date each morning.
    pub auto_summaries: bool,
    pub garden_path: String,
    pub ollama_url: String,
    /// The default model, for anything without its own below.
    pub chat_model: String,
    pub embed_model: String,
    /// A model per kind of task; empty means the default.
    pub models: TaskModels,
    pub tend_every_minutes: u64,
    pub auto_tend: bool,
    pub github_remote: String,
    pub sync_every_minutes: u64,
    pub auto_sync: bool,
    pub google_client_id: String,
    /// Where Google sign-in and Calendar live. Empty is Google itself; a local
    /// address (the demo services in demo/) lets you try Bloom without an account.
    #[serde(default)]
    pub google_base_url: String,
    pub jira_base_url: String,
    pub jira_email: String,
    pub confluence_base_url: String,
    pub slack_style_bold: bool,
    pub quick_capture_shortcut: String,
}

/// Which model does what. Quick jobs run often and in the background, so a
/// small fast model suits them; writing reads better from a bigger one.
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq)]
#[serde(default)]
pub struct TaskModels {
    /// Sorting single notes, plant labels, titles, scratchpad suggestions.
    pub quick: String,
    /// Organizing the whole garden (one call per note).
    pub organize: String,
    /// Reports, summaries, harvests, note tools.
    pub writing: String,
    /// Answering your questions from your notes.
    pub ask: String,
}

#[derive(Debug, Clone, Copy)]
pub enum Task {
    Quick,
    Organize,
    Writing,
    Ask,
}

impl Almanac {
    /// The model for a kind of task: its own, or the default.
    pub fn model(&self, task: Task) -> &str {
        let own = match task {
            Task::Quick => &self.models.quick,
            Task::Organize => &self.models.organize,
            Task::Writing => &self.models.writing,
            Task::Ask => &self.models.ask,
        };
        if own.trim().is_empty() {
            &self.chat_model
        } else {
            own
        }
    }

    /// Every model in use, for checking they're installed.
    pub fn all_models(&self) -> Vec<&str> {
        let mut v = vec![self.chat_model.as_str(), self.embed_model.as_str()];
        for t in [Task::Quick, Task::Organize, Task::Writing, Task::Ask] {
            v.push(self.model(t));
        }
        v.sort();
        v.dedup();
        v
    }
}

impl Default for Almanac {
    fn default() -> Self {
        Almanac {
            persona: Persona::Business,
            strategy: Strategy::Topics,
            auto_daily_report: false,
            auto_weekly_report: false,
            auto_summaries: true,
            garden_path: "~/BloomGarden".into(),
            ollama_url: "http://localhost:11434".into(),
            chat_model: "llama3.1:8b".into(),
            embed_model: "nomic-embed-text".into(),
            models: TaskModels::default(),
            tend_every_minutes: 10,
            auto_tend: true,
            github_remote: String::new(),
            sync_every_minutes: 30,
            auto_sync: true,
            google_client_id: String::new(),
            google_base_url: String::new(),
            jira_base_url: String::new(),
            jira_email: String::new(),
            confluence_base_url: String::new(),
            slack_style_bold: true,
            quick_capture_shortcut: "CommandOrControl+Shift+Space".into(),
        }
    }
}

impl Almanac {
    pub fn file() -> PathBuf {
        app_dir(dirs::config_dir()).join("almanac.toml")
    }

    pub fn load() -> Result<Almanac> {
        let path = Self::file();
        if !path.exists() {
            return Ok(Almanac::default());
        }
        Ok(toml::from_str(&std::fs::read_to_string(path)?)?)
    }

    pub fn save(&self) -> Result<()> {
        let path = Self::file();
        std::fs::create_dir_all(path.parent().unwrap())?;
        std::fs::write(path, toml::to_string_pretty(self)?)?;
        Ok(())
    }

    pub fn garden_root(&self) -> PathBuf {
        expand_home(&self.garden_path)
    }

    /// Confluence defaults to the Jira site's `/wiki`.
    pub fn confluence_base(&self) -> String {
        let explicit = self.confluence_base_url.trim().trim_end_matches('/');
        if !explicit.is_empty() {
            return explicit.to_string();
        }
        let jira = self.jira_base_url.trim().trim_end_matches('/');
        if jira.is_empty() {
            String::new()
        } else {
            format!("{jira}/wiki")
        }
    }
}

/// `~/BloomGarden` -> `/Users/me/BloomGarden`.
pub fn expand_home(p: &str) -> PathBuf {
    let p = p.trim();
    if let Some(rest) = p.strip_prefix("~/") {
        if let Some(home) = dirs::home_dir() {
            return home.join(rest);
        }
    }
    if p == "~" {
        if let Some(home) = dirs::home_dir() {
            return home;
        }
    }
    PathBuf::from(p)
}

/// Where Bloom keeps its own files (index, settings), never inside the garden.
pub fn app_dir(base: Option<PathBuf>) -> PathBuf {
    base.unwrap_or_else(std::env::temp_dir).join("bloom-notes")
}

pub fn data_dir() -> PathBuf {
    app_dir(dirs::data_dir())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn each_task_uses_its_model_or_the_default() {
        let mut a: Almanac = toml::from_str("chat_model = \"qwen3.5:9b\"").expect("older settings still load");
        assert_eq!(a.model(Task::Quick), "qwen3.5:9b");
        a.models.quick = "llama3.2:3b".into();
        assert_eq!(a.model(Task::Quick), "llama3.2:3b");
        assert_eq!(a.model(Task::Writing), "qwen3.5:9b");
        assert_eq!(a.all_models(), vec!["llama3.2:3b", "nomic-embed-text", "qwen3.5:9b"]);
    }
}
