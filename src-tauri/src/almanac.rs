//! The Almanac: settings, stored as TOML in the app's config folder.
//! Secrets never live here; see `secrets.rs`.

use crate::error::Result;
use crate::persona::Persona;
use serde::{Deserialize, Serialize};
use std::path::PathBuf;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct Almanac {
    /// What kind of garden this is; shapes how the Gardener organizes it.
    pub persona: Persona,
    pub garden_path: String,
    pub ollama_url: String,
    pub chat_model: String,
    pub embed_model: String,
    pub tend_every_minutes: u64,
    pub auto_tend: bool,
    pub github_remote: String,
    pub sync_every_minutes: u64,
    pub auto_sync: bool,
    pub google_client_id: String,
    pub jira_base_url: String,
    pub jira_email: String,
    pub confluence_base_url: String,
    pub slack_style_bold: bool,
    pub quick_capture_shortcut: String,
}

impl Default for Almanac {
    fn default() -> Self {
        Almanac {
            persona: Persona::Business,
            garden_path: "~/BloomGarden".into(),
            ollama_url: "http://localhost:11434".into(),
            chat_model: "llama3.1:8b".into(),
            embed_model: "nomic-embed-text".into(),
            tend_every_minutes: 10,
            auto_tend: true,
            github_remote: String::new(),
            sync_every_minutes: 30,
            auto_sync: true,
            google_client_id: String::new(),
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
