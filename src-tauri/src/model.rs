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

pub const TITLE_YOURS: &str = "you";
pub const TITLE_GARDENER: &str = "gardener";

/// A note. On disk: YAML frontmatter (everything but `body` and `path`) + Markdown body.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
pub struct Seed {
    pub id: String,
    #[serde(default)]
    pub title: String,
    /// Who named the seed: [`TITLE_YOURS`] or [`TITLE_GARDENER`]. Absent, the
    /// title is just its first line until the Gardener names it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub title_from: Option<String>,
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
    /// Resting: off the farm and out of the way until you edit it again.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub mulched: bool,
    /// "now" (in focus) or "later" (you want to, but not now); none is neither.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub focus: Option<String>,
    /// Set aside until this day (YYYY-MM-DD).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub focus_until: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub focus_why: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub focus_since: Option<String>,
    /// "high" or "low"; none is normal.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub priority: Option<String>,
    /// Bring it back to Today (and notify) then: YYYY-MM-DD or YYYY-MM-DDTHH:MM.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub remind: Option<String>,
    /// And again after that: "day", "weekday", "week" or "month".
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub remind_every: Option<String>,
    /// Something to keep practicing: its points come back on Today, spaced out.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub practice: bool,
    /// On Cuttings: something to hold on to (a saying, a product, a
    /// link, a personal item) rather than finish. Kept notes don't wilt,
    /// and a kept note with no bed stays out of the beds.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub kept: bool,
    /// Only for you: never used in reports, talking points or ideas.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub private: bool,
    /// Its card colour on Cuttings.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub color: Option<String>,
    /// Pinned to the top of Cuttings.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub pinned: bool,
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
    #[serde(skip_serializing_if = "Option::is_none")]
    pub priority: Option<String>,
    /// The soonest date on an open to-do.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub next_due: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub remind: Option<String>,
    pub practice: bool,
    /// Only for you: lists mark it with a lock.
    #[serde(default)]
    pub private: bool,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "kebab-case")]
pub enum BedKind {
    OneOnOne,
    Meeting,
    Project,
    #[default]
    Topic,
}

/// `_bed.md` frontmatter: what a bed is about.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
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
    /// "now" (in focus) or "later" (you want to, but not now); none is neither.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub focus: Option<String>,
    /// Set aside until this day (YYYY-MM-DD).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub focus_until: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub focus_why: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub focus_since: Option<String>,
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

#[derive(Debug, Clone, Default, Serialize, PartialEq)]
pub struct Sprout {
    pub seed_id: String,
    pub seed_title: String,
    pub bed: Option<String>,
    pub line: usize,
    pub text: String,
    pub done: bool,
    pub due: Option<String>,
    /// When it was ticked (YYYY-MM-DD), for done sprouts.
    pub done_on: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct Vine {
    pub id: String,
    pub title: String,
    pub bed: Option<String>,
    pub score: f32,
}

/// A connection shown on a note: a vine you made (or a [[link]]), or a note
/// the Gardener thinks might be related.
#[derive(Debug, Clone, Serialize)]
pub struct VineLink {
    pub id: String,
    pub title: String,
    pub bed: Option<String>,
    /// A real vine (you made it, or a [[link]]), not a guess.
    pub hard: bool,
    /// "you", "link" or "gardener".
    pub source: String,
    /// What you called it ("depends on").
    pub kind: String,
    /// Why: what you said, or what the two share.
    pub why: Vec<String>,
    /// What you said changes downstream.
    pub effects: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct SearchHit {
    pub id: String,
    pub title: String,
    pub bed: Option<String>,
    pub snippet: String,
    /// When it was last edited.
    pub updated: String,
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
    /// A newer Bloom on GitHub, if there is one.
    pub update: Option<NewVersion>,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct NewVersion {
    pub version: String,
    /// Its release page, with the download.
    pub url: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct OllamaCheck {
    pub ok: bool,
    pub models: Vec<String>,
    pub message: String,
}

// ------------------------------------------------------------ usage and insights

/// How much attention a seed (or a bed, summed) has had. Days are local dates.
#[derive(Debug, Clone, Default, Serialize, PartialEq)]
pub struct Usage {
    pub visits_7d: f32,
    pub visits_30d: f32,
    pub visits_all: f32,
    /// Times it showed up in a Forage search.
    pub searches_7d: f32,
    pub searches_all: f32,
    /// Minutes actively spent writing or reading in it.
    pub active_mins_7d: f32,
    pub active_mins_all: f32,
    pub last_active: Option<String>,
}

impl Usage {
    pub fn add(&mut self, o: &Usage) {
        self.visits_7d += o.visits_7d;
        self.visits_30d += o.visits_30d;
        self.visits_all += o.visits_all;
        self.searches_7d += o.searches_7d;
        self.searches_all += o.searches_all;
        self.active_mins_7d += o.active_mins_7d;
        self.active_mins_all += o.active_mins_all;
        if o.last_active > self.last_active {
            self.last_active = o.last_active.clone();
        }
    }

    /// Recent attention, on one scale: a visit, three search appearances or
    /// five active minutes each count about the same.
    pub fn attention(&self) -> f32 {
        self.visits_7d + self.searches_7d / 3.0 + self.active_mins_7d / 5.0
    }
}

#[derive(Debug, Clone, Default, Serialize)]
pub struct DayActivity {
    pub day: String,
    pub visits: f32,
    pub searches: f32,
    pub active_mins: f32,
}

/// A summary for one kind of reader.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SummaryView {
    pub reader: String,
    pub label: String,
    pub text: String,
}

/// The Gardener's summary of everything in a bed (or the seedbed).
#[derive(Debug, Clone, Serialize)]
pub struct BedSummary {
    /// "plot/bed", or "seedbed".
    pub key: String,
    pub title: String,
    /// Markdown.
    pub text: String,
    /// The same, told for an executive, a manager, an engineer, sales.
    pub views: Vec<SummaryView>,
    pub generated: Option<String>,
    /// The bed changed since the summary was written.
    pub stale: bool,
    pub seeds: usize,
    pub open_sprouts: usize,
    pub overdue_sprouts: usize,
    pub usage: Usage,
}

/// Something about the garden's shape worth changing.
#[derive(Debug, Clone, Serialize)]
pub struct GardenSuggestion {
    /// "tend", "split-bed", "merge-bed", "new-bed".
    pub kind: String,
    pub message: String,
    pub plot: Option<String>,
    pub bed: Option<String>,
    /// For merge-bed: the bed it should join.
    pub into_plot: Option<String>,
    pub into_bed: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct SeedInsight {
    pub id: String,
    pub title: String,
    pub plot: Option<String>,
    pub bed: Option<String>,
    pub usage: Usage,
    pub open_sprouts: usize,
    pub overdue_sprouts: usize,
    pub connections: usize,
    pub days_since_edit: f32,
    /// How much it matters: connections, open and overdue work.
    pub weight: f32,
    /// How much attention it's getting.
    pub attention: f32,
}

#[derive(Debug, Clone, Serialize)]
pub struct Insights {
    pub totals: Usage,
    pub days: Vec<DayActivity>,
    pub beds: Vec<BedSummary>,
    pub seeds: Vec<SeedInsight>,
    pub suggestions: Vec<GardenSuggestion>,
}

// ------------------------------------------------------------ scratchpad

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RouteCandidate {
    pub id: String,
    pub title: String,
    pub score: f32,
}

/// A person in the Farmers list, with how much they show up.
#[derive(Debug, Clone, Serialize)]
pub struct FarmerSummary {
    pub farmer: crate::farmers::Farmer,
    pub notes: usize,
    pub meetings: usize,
    pub open_todos: usize,
    /// When they last showed up in a note.
    pub last_seen: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct MergeSuggestion {
    pub from: String,
    pub into: String,
    pub reason: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct Farmers {
    pub people: Vec<FarmerSummary>,
    pub merges: Vec<MergeSuggestion>,
}

/// One person's page: everything in the garden about them.
#[derive(Debug, Clone, Serialize)]
pub struct FarmerPage {
    pub summary: FarmerSummary,
    pub seeds: Vec<SeedSummary>,
    /// Open to-dos that mention them.
    pub todos: Vec<Sprout>,
    /// The themes that come up with them most.
    pub themes: Vec<(String, usize)>,
    /// Who they report to, if that's someone in Farmers: (id, name).
    pub manager: Option<(String, String)>,
    /// Who reports to them.
    pub reports: Vec<(String, String)>,
}

#[derive(Debug, Clone, Serialize)]
pub struct ThemeSummary {
    pub slug: String,
    pub title: String,
    pub count: usize,
    /// "plot/bed" keys it shows up in.
    pub beds: Vec<String>,
    pub last_used: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct ThemePage {
    pub summary: ThemeSummary,
    pub seeds: Vec<SeedSummary>,
    /// Who comes up alongside it.
    pub people: Vec<(String, String, usize)>,
}

/// Two notes and what connects them, for the root between their plants.
#[derive(Debug, Clone, Serialize)]
pub struct ConnectionInfo {
    pub a: SeedSummary,
    pub b: SeedSummary,
    /// How alike they read, 0..1, if the Gardener found them related.
    pub score: Option<f32>,
    /// What they share: people, themes, tickets, the bed.
    pub shared: Vec<String>,
    /// What you've said about it.
    pub saved: Option<crate::connections::Connection>,
    pub kinds: Vec<String>,
}

/// The Gardener's answer to a question, with the notes it came from ([1] is sources[0]).
#[derive(Debug, Clone, Serialize)]
pub struct Answer {
    pub answer: String,
    pub sources: Vec<SeedSummary>,
}

/// Something to focus on today, and why.
#[derive(Debug, Clone, Serialize)]
pub struct FocusItem {
    pub seed: SeedSummary,
    pub score: f32,
    pub why: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct Rediscover {
    pub seed: SeedSummary,
    pub days_quiet: i64,
}

#[derive(Debug, Clone, Serialize)]
pub struct Today {
    /// Open to-dos that are overdue or due within three days.
    pub due: Vec<Sprout>,
    /// Your other open to-dos: dated later, or not at all. The first few.
    pub open: Vec<Sprout>,
    pub open_count: usize,
    /// To-dos the Gardener found in your notes, not accepted or dismissed yet.
    pub suggested: usize,
    /// Seeds you asked to be reminded of today (or earlier).
    pub reminders: Vec<SeedSummary>,
    pub focus: Vec<FocusItem>,
    pub rediscover: Option<Rediscover>,
    pub thorns: Vec<crate::threads::Thread>,
    pub threads: Vec<crate::threads::Thread>,
    /// Points from practice notes that are due.
    pub practice: Vec<crate::practice::PracticeCard>,
}

/// A regrouping of the whole garden under a strategy, for you to look over.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct OrganizePlan {
    pub strategy: crate::strategy::Strategy,
    pub groups: Vec<PlanGroup>,
    /// Seeds that fit no group: they wait in the seedbed.
    pub unsorted: Vec<PlanSeed>,
    /// How many seeds change home.
    pub moves: usize,
    /// How many beds there are now, and would be.
    pub beds_before: usize,
    pub beds_after: usize,
    /// 1:1s, which keep their own bed and aren't in the plan.
    #[serde(default)]
    pub one_on_ones: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PlanGroup {
    pub plot: String,
    pub plot_title: String,
    pub bed: String,
    pub title: String,
    /// What the subject covers, in a phrase.
    #[serde(default)]
    pub covers: Option<String>,
    pub seeds: Vec<PlanSeed>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PlanSeed {
    pub id: String,
    pub title: String,
    /// "plot/bed" now, if it has one.
    pub from: Option<String>,
}

/// Where one piece of the scratchpad should go.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Route {
    /// The piece as you wrote it.
    pub chunk: String,
    /// Tidied up as notes.
    pub formatted: String,
    /// "append" to an existing seed, or "new" seed.
    pub action: String,
    pub seed_id: Option<String>,
    pub seed_title: Option<String>,
    /// For a new seed.
    pub title: String,
    pub plot: Option<String>,
    pub bed: Option<String>,
    pub bed_title: Option<String>,
    /// The new seed starts a bed that doesn't exist yet.
    pub new_bed: bool,
    pub reason: String,
    pub candidates: Vec<RouteCandidate>,
    /// The scratchpad text this piece takes off the pad when planted, when
    /// you split or merged pieces (otherwise `chunk`).
    #[serde(default)]
    pub parts: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct BackupPrivacy {
    pub key: bool,
    /// Encrypted copies this Mac has no key for.
    pub locked: usize,
    /// Private files an earlier backup holds readable, in its history.
    pub exposed: usize,
    /// Notes that go up readable.
    pub readable: usize,
    /// Locked until you or the Gardener has looked: (id, title, why if it looks sensitive).
    pub waiting: Vec<(String, String, Option<String>)>,
    /// Readable notes that keep people's email addresses.
    pub addresses: usize,
}
