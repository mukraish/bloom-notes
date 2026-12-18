// Shared data shapes. Field names are snake_case to match the Rust backend
// exactly (serde's default), so nothing needs renaming across the bridge.

export interface Person {
  name: string;
  email?: string | null;
  /** Where we learned about this person: "calendar", "jira", ... */
  source?: string | null;
}

export interface CalendarEvent {
  id: string;
  title: string;
  start: string; // RFC 3339
  end: string;
  attendees: Person[];
  recurring_id?: string | null;
  description?: string | null;
  html_link?: string | null;
  is_one_on_one: boolean;
}

export interface ConfluencePage {
  title: string;
  url: string;
}

/** Soil: the context a seed was planted in. */
export interface Soil {
  event?: CalendarEvent | null;
  jira: string[];
  confluence: ConfluencePage[];
  people: Person[];
}

export interface SuggestedSprout {
  text: string;
  due?: string | null;
}

/** Seed: a single note. Stored as Markdown + YAML frontmatter. */
export interface Seed {
  id: string;
  title: string;
  /** Resting: off the farm until you write in it again. */
  mulched?: boolean;
  /** "high" or "low"; absent is normal. */
  priority?: "high" | "low" | null;
  /** Bring it back to Today on this date (YYYY-MM-DD). */
  remind?: string | null;
  /** Something to keep practicing: its points come back on Today, spaced out. */
  practice?: boolean;
  /** On Cuttings. */
  kept?: boolean;
  /** Card colour on Cuttings. */
  color?: KeepColor | null;
  pinned?: boolean;
  /** Who named it. Absent: the title is its first line until the Gardener names it. */
  title_from?: "you" | "gardener" | null;
  created: string;
  updated: string;
  plot?: string | null;
  bed?: string | null;
  markers: string[];
  soil: Soil;
  vines: string[];
  suggested_sprouts: SuggestedSprout[];
  tended?: string | null;
  composted: boolean;
  /** Path relative to the garden root. */
  path: string;
  body: string;
}

export interface SeedSummary {
  id: string;
  title: string;
  created: string;
  updated: string;
  plot?: string | null;
  bed?: string | null;
  markers: string[];
  snippet: string;
  open_sprouts: number;
  priority?: "high" | "low" | null;
  next_due?: string | null;
  remind?: string | null;
  practice?: boolean;
}

export type BedKind = "one-on-one" | "meeting" | "project" | "topic";

/** Bed: an organized collection of seeds (the "folder"). */
export interface Bed {
  slug: string;
  title: string;
  plot: string;
  kind: BedKind;
  description?: string | null;
  person?: Person | null;
  seeds: SeedSummary[];
}

/** Plot: a group of related beds (an area of your work). */
export interface Plot {
  slug: string;
  title: string;
  beds: Bed[];
}

export interface GardenTree {
  /** Seeds the Gardener hasn't sorted into a bed yet. */
  seedbed: SeedSummary[];
  plots: Plot[];
  compost: SeedSummary[];
  harvests: SeedSummary[];
}

/** Sprout: a to-do, i.e. a `- [ ]` line inside some seed. */
export interface Sprout {
  seed_id: string;
  seed_title: string;
  bed?: string | null;
  line: number;
  text: string;
  done: boolean;
  due?: string | null;
}

export interface Vine {
  id: string;
  title: string;
  bed?: string | null;
  score: number;
}

export interface SearchHit {
  id: string;
  title: string;
  bed?: string | null;
  snippet: string;
}

export interface JiraIssue {
  key: string;
  summary: string;
  status: string;
  /** "new" | "indeterminate" | "done" */
  status_category: string;
  assignee?: string | null;
  url: string;
}

export interface BedRef {
  slug: string;
  title: string;
  plot: string;
}

/** What kind of garden this is. It shapes how the Gardener organizes it. */
export type Persona = "business" | "life";

/** Almanac: app settings. Secrets are never stored here, only in the Keychain. */
/** A person in your garden, with every name and handle they go by. */
export interface Farmer {
  id: string;
  name: string;
  aliases?: string[];
  /** System (email, slack, jira, github…) -> handle. */
  handles?: Record<string, string>;
  role?: string | null;
  notes?: string | null;
  pinned?: boolean;
}

export interface FarmerSummary {
  farmer: Farmer;
  notes: number;
  meetings: number;
  open_todos: number;
  last_seen?: string | null;
}

export interface Farmers {
  people: FarmerSummary[];
  merges: { from: string; into: string; reason: string }[];
}

export interface FarmerPage {
  summary: FarmerSummary;
  seeds: SeedSummary[];
  todos: Sprout[];
  themes: [string, number][];
}

export interface ThemeSummary {
  slug: string;
  title: string;
  count: number;
  beds: string[];
  last_used: string;
}

export interface ThemePage {
  summary: ThemeSummary;
  seeds: SeedSummary[];
  people: [string, string, number][];
}

export type Strategy = "topics" | "para" | "gfd" | "zettelkasten";

export interface StrategyGuide {
  key: Strategy;
  name: string;
  emoji: string;
  tagline: string;
  best_for: string;
  /** Markdown. */
  tutorial: string;
  buckets: { slug: string; title: string; description: string }[];
  review_focus: string;
  tips: string[];
  templates: { name: string; icon: string; body: string }[];
}

export type ThreadKind = "idea" | "question" | "decision" | "follow-up" | "todo" | "structure" | "thorn";

export type ThornCategory = "scope-creep" | "blocker" | "interruption" | "rework" | "friction" | "against-strategy";

export interface FocusItem {
  seed: SeedSummary;
  score: number;
  why: string[];
}

export interface Today {
  due: Sprout[];
  reminders: SeedSummary[];
  focus: FocusItem[];
  rediscover?: { seed: SeedSummary; days_quiet: number } | null;
  thorns: Thread[];
  threads: Thread[];
  practice: PracticeCard[];
}

/** One point from a practice note. */
export interface PracticeCard {
  key: string;
  seed_id: string;
  seed_title: string;
  text: string;
  n: number;
  of: number;
  streak: number;
  due: string;
  new: boolean;
}

export interface PracticeNote {
  seed_id: string;
  title: string;
  cards: number;
  due: number;
  retired: number;
  progress: number;
  next_due?: string | null;
}

export interface Practice {
  due: PracticeCard[];
  notes: PracticeNote[];
}

export type PracticeAnswer = "good" | "again" | "retire" | "restore";

/** Something discussed or decided in a note that never went anywhere. */
export interface Thread {
  key: string;
  seed_id: string;
  seed_title: string;
  plot?: string | null;
  bed?: string | null;
  kind: ThreadKind;
  text: string;
  line?: number | null;
  quiet_days: number;
  reason: string;
  score: number;
  category?: ThornCategory | null;
}

export type ThreadAction = "todo" | "ticket" | "done" | "snooze" | "dismiss" | "archive";

export interface PlanSeed {
  id: string;
  title: string;
  from?: string | null;
}

export interface OrganizePlan {
  strategy: Strategy;
  groups: { plot: string; plot_title: string; bed: string; title: string; seeds: PlanSeed[] }[];
  unsorted: PlanSeed[];
  moves: number;
  beds_before: number;
  beds_after: number;
}

export type Scope = { kind: "all" } | { kind: "bed"; id: string } | { kind: "theme"; id: string } | { kind: "farmer"; id: string };

/** Another note that mentions this one. */
export interface Mention {
  id: string;
  title: string;
  snippet: string;
}

export interface Backlinks {
  /** Notes that link here with [[…]]. */
  linked: Mention[];
  /** Notes that name this one without linking. */
  unlinked: Mention[];
  /** What this note links to; `id` is null for a note not planted yet. */
  outgoing: { title: string; id: string | null }[];
  /** Other notes with the same title. */
  same_title: Mention[];
}

export interface TitleEntry {
  id: string;
  title: string;
  place: string;
  updated: string;
}

export interface FieldNote {
  id: string;
  title: string;
  bed: string;
  updated: string;
  condition: Condition;
}

/** A field (Shipping, Next Up, Parked…) at a glance. */
export interface FieldInfo {
  key: string;
  title: string;
  purpose: string | null;
  beds: { key: string; title: string; notes: number; open_sprouts: number; needs_you: number }[];
  notes: number;
  open_sprouts: number;
  overdue_sprouts: number;
  high_priority: number;
  health: [Condition, number][];
  needs_you: FieldNote[];
  recent: FieldNote[];
  todos: { seed_id: string; seed_title: string; text: string; due: string | null; overdue: boolean }[];
  people: [string, number][];
  themes: [string, number][];
  tickets: string[];
  meetings: { seed_id: string; title: string; when: string; people: number }[];
  ties: { key: string; title: string; roots: number }[];
  weekly: number[];
  summary: BedSummary;
}

export interface TaskModels {
  quick: string;
  organize: string;
  writing: string;
  ask: string;
}

export interface ModelInfo {
  name: string;
  size_gb: number;
  parameters: string;
  family: string;
  embedding: boolean;
  thinking: boolean;
  loaded: boolean;
}

export interface SpeedTest {
  seconds: number;
  load_seconds: number;
  answer: string;
}

/** The background Organize run. */
export interface OrganizeJob {
  state: "idle" | "running" | "ready" | "failed" | "cancelled";
  step: string;
  done: number;
  total: number;
  moves_so_far: number;
  model: string;
  strategy: string;
  started?: string | null;
  finished?: string | null;
  elapsed_secs: number;
  eta_secs?: number | null;
  log: string[];
  plan?: OrganizePlan | null;
  error?: string | null;
}

export interface Answer {
  answer: string;
  sources: SeedSummary[];
}

export interface ReportKind {
  key: string;
  name: string;
  icon: string;
  blurb: string;
  days: number;
  every_days: number;
}

export interface Workflows {
  reports: ReportKind[];
  last: Record<string, string>;
  suggestions: { kind: "habit" | "expected" | "remind"; message: string; report?: string | null; farmer?: string | null }[];
  recent: SeedSummary[];
}

export type NoteTool = "questions" | "explain" | "expand" | "gaps" | "value" | "flowchart" | "recap";

export interface ToolResult {
  title: string;
  markdown: string;
  insertable: boolean;
}

export interface Almanac {
  persona: Persona;
  strategy: Strategy;
  auto_daily_report: boolean;
  auto_weekly_report: boolean;
  /** Keep field and bed summaries current on their own. */
  auto_summaries?: boolean;
  garden_path: string;
  ollama_url: string;
  chat_model: string;
  embed_model: string;
  /** A model per kind of task; empty means `chat_model`. */
  models: TaskModels;
  tend_every_minutes: number;
  auto_tend: boolean;
  github_remote: string;
  sync_every_minutes: number;
  auto_sync: boolean;
  google_client_id: string;
  google_base_url?: string;
  jira_base_url: string;
  jira_email: string;
  confluence_base_url: string;
  slack_style_bold: boolean;
  quick_capture_shortcut: string;
}

export interface RootStatus {
  google: boolean;
  jira: boolean;
  confluence: boolean;
  github_token: boolean;
}

export interface GardenerStatus {
  state: "idle" | "tending" | "offline" | "error";
  message: string;
  last_tended?: string | null;
  sync_state: "idle" | "syncing" | "error" | "disabled";
  sync_message: string;
  last_sync?: string | null;
}

export interface OllamaCheck {
  ok: boolean;
  models: string[];
  message: string;
}

// ------------------------------------------------------------ the Garden view

export type Stage = "seed" | "seedling" | "sprouting" | "growing" | "budding" | "bloomed";
/** What kind of plant, from how connected a seed is: one or no connections is a
 * single fruit, a few a flower, many a tree. */
export type Form = "fruit" | "flower" | "tree";
export type Condition = "thriving" | "thirsty" | "wilting" | "rotting" | "overgrown" | "gone-to-seed" | "dormant";

/** How a seed looks in the Garden view. */
export interface PlantLink {
  id: string;
  title: string;
  score: number;
  kind?: string | null;
  why?: string | null;
  manual: boolean;
}

/** What you've said about how two notes connect. */
export interface Connection {
  a: string;
  b: string;
  kind: string;
  why: string;
  manual: boolean;
  hidden: boolean;
  updated?: string;
}

export interface ConnectionInfo {
  a: SeedSummary;
  b: SeedSummary;
  score?: number | null;
  shared: string[];
  saved?: Connection | null;
  kinds: string[];
}

export interface Plant {
  id: string;
  title: string;
  plot?: string | null;
  bed?: string | null;
  stage: Stage;
  condition: Condition;
  /** 0..1, from how recently you opened it. */
  sunlight: number;
  /** 0..1, from how recently you edited it. */
  water: number;
  open_sprouts: number;
  done_sprouts: number;
  overdue_sprouts: number;
  days_since_edit: number;
  days_since_visit: number;
  reasons: string[];
  /** Related seeds plus Jira tickets, Confluence pages, its meeting and linked beds. */
  connections: number;
  form: Form;
  /** Closely related seeds, strongest first: roots between plants. */
  links: PlantLink[];
  /** What it is, in a word or two: its sign in the garden. */
  label: string;
  tickets: string[];
  meeting?: string | null;
  /** Open sprouts, overdue first. */
  open_items: { text: string; due?: string | null; overdue: boolean }[];
  /** What's going on with it, in a sentence or two. */
  summary: string;
  /** What to do about it. */
  next_step: string;
  /** How much it deserves a place in the active garden. */
  importance: number;
  usage: Usage;
}

/** Attention: visits, appearances in search, and minutes actively spent. */
export interface Usage {
  visits_7d: number;
  visits_30d: number;
  visits_all: number;
  searches_7d: number;
  searches_all: number;
  active_mins_7d: number;
  active_mins_all: number;
  last_active?: string | null;
}

export interface DayActivity {
  day: string;
  visits: number;
  searches: number;
  active_mins: number;
}

/** The Gardener's summary of everything in a bed ("plot/bed") or the seedbed. */
export interface BedSummary {
  key: string;
  title: string;
  /** Markdown. */
  text: string;
  generated?: string | null;
  stale: boolean;
  seeds: number;
  open_sprouts: number;
  overdue_sprouts: number;
  usage: Usage;
}

export interface GardenSuggestion {
  kind: "tend" | "organize" | "split-bed" | "merge-bed" | "new-bed";
  message: string;
  plot?: string | null;
  bed?: string | null;
  into_plot?: string | null;
  into_bed?: string | null;
}

export interface SeedInsight {
  id: string;
  title: string;
  plot?: string | null;
  bed?: string | null;
  usage: Usage;
  open_sprouts: number;
  overdue_sprouts: number;
  connections: number;
  days_since_edit: number;
  /** How much it matters. */
  weight: number;
  /** How much attention it gets. */
  attention: number;
}

export interface Insights {
  totals: Usage;
  days: DayActivity[];
  beds: BedSummary[];
  seeds: SeedInsight[];
  suggestions: GardenSuggestion[];
}

/** Where one piece of the scratchpad should go. */
export interface Route {
  chunk: string;
  formatted: string;
  action: "append" | "new";
  seed_id?: string | null;
  seed_title?: string | null;
  title: string;
  plot?: string | null;
  bed?: string | null;
  bed_title?: string | null;
  new_bed: boolean;
  reason: string;
  candidates: { id: string; title: string; score: number }[];
  /** The scratchpad text it takes off the pad, when split or merged. */
  parts?: string[];
}

export type NudgeAction = "open" | "compost" | "prune-split" | "prune-bloomed" | "snooze" | "mulch" | "graft";

/** A reminder from the Gardener about a plant that needs you. */
export interface Nudge {
  seed_id: string;
  condition: Condition;
  message: string;
  actions: NudgeAction[];
  other_id?: string | null;
}

export interface GardenViewData {
  plants: Plant[];
  nudges: Nudge[];
  /** Seeds resting under mulch, off the farm. */
  mulch: Plant[];
  /** How many active seeds the garden holds comfortably. */
  capacity: number;
  /** Past capacity: the quietest seeds to mulch first. */
  mulch_suggestions: string[];
}

// ------------------------------------------------------------ Keep

export type KeepColor = "red" | "orange" | "yellow" | "green" | "teal" | "blue" | "purple" | "pink" | "brown" | "gray";

export interface KeepCard {
  id: string;
  title: string;
  body: string;
  color: KeepColor | null;
  pinned: boolean;
  kept: boolean;
  practice: boolean;
  practice_due: number;
  remind: string | null;
  todos_open: number;
  todos_done: number;
  labels: string[];
  place: string | null;
  updated: string;
}

export interface ReviewItem {
  id: string;
  title: string;
  why: string;
  kind: "remind" | "practice" | "todo";
}

export interface KeepBoard {
  cards: KeepCard[];
  labels: [string, number][];
  review: ReviewItem[];
}

export interface KeepPatch {
  kept?: boolean;
  pinned?: boolean;
  /** "" clears it. */
  color?: string;
  /** "" clears it. */
  remind?: string;
  practice?: boolean;
}

export interface LinkPreview {
  url: string;
  kind: "video" | "page";
  title: string | null;
  description: string | null;
  image: string | null;
  site: string;
}
