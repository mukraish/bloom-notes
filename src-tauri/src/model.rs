//! Data shapes shared with the UI. Field names match `src/lib/types.ts`.

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
pub struct Person {
    pub name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub email: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source: Option<String>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
pub struct CalendarEvent {
    pub id: String,
    pub title: String,
    pub start: String,
    pub end: String,
    #[serde(default)]
    pub attendees: Vec<Person>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub recurring_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub html_link: Option<String>,
    #[serde(default)]
    pub is_one_on_one: bool,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
pub struct ConfluencePage {
    pub title: String,
    pub url: String,
}

/// The context a seed was planted in.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
pub struct Soil {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub event: Option<CalendarEvent>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub jira: Vec<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub confluence: Vec<ConfluencePage>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub people: Vec<Person>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
pub struct SuggestedSprout {
    pub text: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub due: Option<String>,
}

/// A note. On disk: YAML frontmatter (everything but `body` and `path`) + Markdown body.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
pub struct Seed {
    pub id: String,
    #[serde(default)]
    pub title: String,
    pub created: String,
    pub updated: String,
    #[serde(default)]
    pub plot: Option<String>,
    #[serde(default)]
    pub bed: Option<String>,
    #[serde(default)]
    pub markers: Vec<String>,
    #[serde(default)]
    pub soil: Soil,
    #[serde(default)]
    pub vines: Vec<String>,
    #[serde(default)]
    pub suggested_sprouts: Vec<SuggestedSprout>,
    #[serde(default)]
    pub tended: Option<String>,
    #[serde(default)]
    pub composted: bool,
    /// Relative to the garden root. Not stored in the file.
    #[serde(default)]
    pub path: String,
    /// Markdown. Not stored in the frontmatter.
    #[serde(default)]
    pub body: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct SeedSummary {
    pub id: String,
    pub title: String,
    pub created: String,
    pub updated: String,
    pub plot: Option<String>,
    pub bed: Option<String>,
    pub markers: Vec<String>,
    pub snippet: String,
    pub open_sprouts: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "kebab-case")]
pub enum BedKind {
    OneOnOne,
    Meeting,
    Project,
    Topic,
}

/// `_bed.md` frontmatter: what a bed is about.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BedMeta {
    pub title: String,
    pub kind: BedKind,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub person: Option<Person>,
    /// For meeting beds: the recurring calendar series this bed follows.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub recurring_id: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct Bed {
    pub slug: String,
    pub title: String,
    pub plot: String,
    pub kind: BedKind,
    pub description: Option<String>,
    pub person: Option<Person>,
    pub seeds: Vec<SeedSummary>,
}

#[derive(Debug, Clone, Serialize)]
pub struct Plot {
    pub slug: String,
    pub title: String,
    pub beds: Vec<Bed>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BedRef {
    pub slug: String,
    pub title: String,
    pub plot: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct GardenTree {
    pub seedbed: Vec<SeedSummary>,
    pub plots: Vec<Plot>,
    pub compost: Vec<SeedSummary>,
    pub harvests: Vec<SeedSummary>,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct Sprout {
    pub seed_id: String,
    pub seed_title: String,
    pub bed: Option<String>,
    pub line: usize,
    pub text: String,
    pub done: bool,
    pub due: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct Vine {
    pub id: String,
    pub title: String,
    pub bed: Option<String>,
    pub score: f32,
}

#[derive(Debug, Clone, Serialize)]
pub struct SearchHit {
    pub id: String,
    pub title: String,
    pub bed: Option<String>,
    pub snippet: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct JiraIssue {
    pub key: String,
    pub summary: String,
    pub status: String,
    pub status_category: String,
    pub assignee: Option<String>,
    pub url: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct RootStatus {
    pub google: bool,
    pub jira: bool,
    pub confluence: bool,
    pub github_token: bool,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum GardenerState {
    Idle,
    Tending,
    Offline,
    Error,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum SyncState {
    Idle,
    Syncing,
    Error,
    Disabled,
}

#[derive(Debug, Clone, Serialize)]
pub struct GardenerStatus {
    pub state: GardenerState,
    pub message: String,
    pub last_tended: Option<String>,
    pub sync_state: SyncState,
    pub sync_message: String,
    pub last_sync: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct OllamaCheck {
    pub ok: bool,
    pub models: Vec<String>,
    pub message: String,
}
