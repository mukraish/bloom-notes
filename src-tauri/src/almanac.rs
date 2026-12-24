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
    /// What you do ("engineer", "manager"…): which templates and meetings come first.
    pub role: String,
    /// The note-taking strategy the garden is organized by.
    pub strategy: Strategy,
    /// Write a daily wrap-up at the end of each workday.
    pub auto_daily_report: bool,
    /// Write a weekly summary on Friday afternoons.
    pub auto_weekly_report: bool,
    /// The Gardener's daily prompts, timed by the rhythm it learns from you.
    /// (Older settings: automations below take over once you change one.)
    pub rhythm: RhythmSettings,
    /// Each automation's switch and schedule, and the reports you added; see automations.rs.
    pub automations: std::collections::BTreeMap<String, crate::automations::AutoSetting>,
    /// Keep the Gardener's field and bed summaries current: rewrite a few
    /// after changes, and all that are out of date each morning.
    pub auto_summaries: bool,
    pub garden_path: String,
    pub ollama_url: String,
    /// Which AI the Gardener writes with: "ollama" (on this computer, the
    /// default), "anthropic" (Claude), "openai" (ChatGPT) or "compatible"
    /// (any server with an OpenAI-style API). Embeddings always stay in Ollama.
    pub provider: String,
    /// Models for each online provider, kept apart so switching back and
    /// forth doesn't lose them.
    pub cloud: CloudSettings,
    /// The default model, for anything without its own below.
    pub chat_model: String,
    pub embed_model: String,
    /// A model per kind of task; empty means the default.
    pub models: TaskModels,
    /// Ask may add what the model knows in general, marked, where the notes say nothing.
    pub ask_general: bool,
    /// An AI that isn't on this Mac (online, or another computer's Ollama) may
    /// read your 1:1s. Private notes and ones that plainly hold someone's pay,
    /// a password and the like never go.
    pub online_one_on_ones: bool,
    /// Touch ID (or the Mac's password) before a private note or a 1:1 opens.
    pub lock_private: bool,
    pub tend_every_minutes: u64,
    pub auto_tend: bool,
    pub github_remote: String,
    /// Private notes and 1:1s go in the backup encrypted.
    pub encrypt_private: bool,
    pub sync_every_minutes: u64,
    pub auto_sync: bool,
    /// Look on GitHub now and then for a newer Bloom.
    pub check_updates: bool,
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
    /// "system", "light" or "dark".
    pub theme: String,
    /// Turning meetings into outcomes as they happen. Off until you turn it on.
    pub listen: ListenSettings,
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

/// Prompts timed to your day. Empty times mean "when the Gardener has learned you start or wrap up".
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct RhythmSettings {
    /// A morning brief: yesterday, this week, today's meetings and what's due.
    pub morning_brief: bool,
    /// An end-of-day wrap-up of what you did, and tomorrow's focus.
    pub wrapup: bool,
    /// A nudge when a meeting ends and nothing was written for it.
    pub meeting_nudge: bool,
    /// "HH:MM" to fix the time yourself.
    pub morning_at: String,
    pub wrapup_at: String,
}

impl Default for RhythmSettings {
    fn default() -> Self {
        RhythmSettings { morning_brief: true, wrapup: true, meeting_nudge: true, morning_at: String::new(), wrapup_at: String::new() }
    }
}

/// Transcribing meetings; see listen.rs.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct ListenSettings {
    pub on: bool,
    /// When another app starts using the microphone: "ask", "always" or "never" start.
    pub prompt: String,
    /// Hear what other people say on a call, not just your microphone.
    pub call_audio: bool,
    /// What turns speech into text: "local" (on this Mac), "openai", or
    /// "compatible" (the OpenAI-style server in `cloud.compatible_url`).
    pub service: String,
    /// The service's speech model; unused on this Mac.
    pub model: String,
}

impl Default for ListenSettings {
    fn default() -> Self {
        ListenSettings { on: false, prompt: "ask".into(), call_audio: true, service: "local".into(), model: String::new() }
    }
}

/// The models picked for each online provider.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct CloudSettings {
    pub anthropic: CloudModels,
    pub openai: CloudModels,
    pub compatible: CloudModels,
    /// The address of an OpenAI-style server, e.g. http://localhost:1234/v1.
    pub compatible_url: String,
}

impl Default for CloudSettings {
    fn default() -> Self {
        CloudSettings {
            anthropic: CloudModels { model: "claude-opus-5-5".into(), quick: String::new() },
            openai: CloudModels::default(),
            compatible: CloudModels::default(),
            compatible_url: String::new(),
        }
    }
}

/// A main model, and optionally a smaller one for quick background jobs.
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq)]
#[serde(default)]
pub struct CloudModels {
    pub model: String,
    /// For quick jobs and organizing; empty means `model`.
    pub quick: String,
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
        if let Some(c) = self.cloud_models() {
            return match task {
                Task::Quick | Task::Organize if !c.quick.trim().is_empty() => &c.quick,
                _ => &c.model,
            };
        }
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

    /// Whether the Gardener's words leave this Mac. A server on this Mac
    /// (Ollama, LM Studio) doesn't count; one on another computer does.
    pub fn online(&self) -> bool {
        match self.provider.as_str() {
            "anthropic" | "openai" => true,
            "compatible" => !on_this_mac(&self.cloud.compatible_url),
            _ => !on_this_mac(&crate::nearby::address(&self.ollama_url)),
        }
    }

    /// The online provider's models, or `None` when the Gardener runs in Ollama.
    pub fn cloud_models(&self) -> Option<&CloudModels> {
        match self.provider.as_str() {
            "anthropic" => Some(&self.cloud.anthropic),
            "openai" => Some(&self.cloud.openai),
            "compatible" => Some(&self.cloud.compatible),
            _ => None,
        }
    }

    /// Every model in use, for checking they're installed.
    pub fn all_models(&self) -> Vec<&str> {
        if self.cloud_models().is_some() {
            return vec![self.embed_model.as_str()];
        }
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
            role: String::new(),
            strategy: Strategy::Topics,
            auto_daily_report: false,
            auto_weekly_report: false,
            auto_summaries: true,
            rhythm: RhythmSettings::default(),
            automations: Default::default(),
            garden_path: "~/BloomGarden".into(),
            ollama_url: "http://localhost:11434".into(),
            provider: "ollama".into(),
            cloud: CloudSettings::default(),
            chat_model: "qwen3.5:9b".into(),
            embed_model: "nomic-embed-text".into(),
            models: TaskModels::default(),
            tend_every_minutes: 5,
            auto_tend: true,
            github_remote: String::new(),
            encrypt_private: true,
            ask_general: true,
            online_one_on_ones: false,
            lock_private: false,
            check_updates: true,
            sync_every_minutes: 30,
            auto_sync: true,
            google_client_id: String::new(),
            google_base_url: String::new(),
            jira_base_url: String::new(),
            jira_email: String::new(),
            confluence_base_url: String::new(),
            slack_style_bold: true,
            quick_capture_shortcut: "CommandOrControl+Shift+Space".into(),
            theme: "system".into(),
            listen: ListenSettings::default(),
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
        Self::read(&std::fs::read_to_string(path)?)
    }

    fn read(text: &str) -> Result<Almanac> {
        let mut a: Almanac = toml::from_str(text)?;
        // With no backup yet there was nothing to choose: start locked. One that
        // was running before there was a choice carries on as it was.
        if a.github_remote.trim().is_empty() {
            a.encrypt_private = true;
        } else if !text.lines().any(|l| l.trim_start().starts_with("encrypt_private")) {
            a.encrypt_private = false;
        }
        Ok(a)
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

/// An address on this Mac: localhost, by name or number.
pub fn on_this_mac(url: &str) -> bool {
    url::Url::parse(url.trim()).ok().and_then(|u| u.host().map(|h| h.to_owned())).is_some_and(|h| match h {
        url::Host::Domain(d) => d.eq_ignore_ascii_case("localhost"),
        url::Host::Ipv4(a) => a.is_loopback(),
        url::Host::Ipv6(a) => a.is_loopback(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_this_mac_is_here() {
        for u in ["http://localhost:11434", "http://127.0.0.1:1234/v1", "http://[::1]:11434", "HTTP://LOCALHOST:11434/"] {
            assert!(on_this_mac(u), "{u}");
        }
        for u in ["http://192.168.1.20:11434", "http://localhost.evil.com:11434", "http://127.0.0.1:80@evil.com/", "https://gpu.example.com", "nonsense"] {
            assert!(!on_this_mac(u), "{u}");
        }
        let a = Almanac { ollama_url: "http://studio.local:11434".into(), ..Default::default() };
        assert!(a.online(), "another computer's Ollama isn't this Mac");
        assert!(!Almanac::default().online());
        assert!(!Almanac { ollama_url: "localhost".into(), ..Default::default() }.online(), "typed without http://");
        assert!(Almanac { ollama_url: "192.168.1.20".into(), ..Default::default() }.online());
    }

    #[test]
    fn a_new_backup_starts_locked_and_a_running_one_is_left_alone() {
        let on = |t: &str| Almanac::read(t).unwrap().encrypt_private;
        assert!(on("") && on("encrypt_private = false"));
        assert!(!on("github_remote = \"git@x:y.git\"") && !on("github_remote = \"git@x:y.git\"\nencrypt_private = false"));
        assert!(on("github_remote = \"git@x:y.git\"\nencrypt_private = true"));
    }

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
