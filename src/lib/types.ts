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
  /** "day", "weekday", "week" or "month": comes round again after it's dealt with. */
  remind_every?: string | null;
  /** Something to keep practicing: its points come back on Today, spaced out. */
  practice?: boolean;
  /** Only for you: never used in reports, talking points or ideas. */
  private?: boolean;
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
  /** Only for you: lists mark it with a lock. */
  private?: boolean;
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
  /** When it was ticked (YYYY-MM-DD), for done sprouts. */
  done_on?: string | null;
}

/** A connection on a note: a vine (you made it, or a [[link]]), or a guess. */
export interface VineLink {
  id: string;
  title: string;
  bed?: string | null;
  hard: boolean;
  source: "you" | "link" | "gardener";
  kind: string;
  why: string[];
  effects?: string;
}

export interface VineEnd {
  id: string;
  title: string;
  bed?: string | null;
}

/** A connection on the Vines page. */
export interface VineRow {
  a: VineEnd;
  b: VineEnd;
  source: "you" | "link" | "gardener";
  kind: string;
  why: string;
  effects: string;
  because: string[];
}

export interface VinesPage {
  vines: VineRow[];
  suggested: VineRow[];
  kinds: string[];
}

export type IdeaKind = "idea" | "change" | "product" | "practice" | "ahead";

export interface Idea {
  id: number;
  kind: IdeaKind;
  title: string;
  why: string;
  step: string;
  sources: { id: string; title: string }[];
  about: string;
  at: string;
  state: "new" | "kept" | "dismissed";
  seed_id?: string | null;
}

/** Something that came out of a meeting. */
export interface ListenItem {
  id: number;
  kind: "todo" | "decision" | "question" | "point";
  text: string;
  /** "me", a name, or "" when it isn't clear. */
  who: string;
  due?: string | null;
  state: "new" | "added" | "dismissed";
}

export interface ListenStatus {
  seed_id: string;
  title: string;
  started: string;
  state: "starting" | "on" | "finishing" | "waiting";
  message: string;
  call: boolean;
  words: number;
  last: string;
  items: ListenItem[];
  /** What the meeting has covered so far, a line per stretch. */
  so_far?: string[];
}

export interface ListenOutcome {
  id: number;
  seed_id: string;
  title: string;
  at: string;
  minutes: number;
  told_apart: boolean;
  summary: string;
  items: ListenItem[];
}

export interface ListenSettings {
  on: boolean;
  prompt: "ask" | "always" | "never";
  call_audio: boolean;
  service: "local" | "openai" | "compatible";
  model: string;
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
  updated?: string;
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
  /** Job title. */
  role?: string | null;
  company?: string | null;
  department?: string | null;
  /** Who they report to, by name. */
  manager?: string | null;
  duties?: string | null;
  products?: string[];
  ask_about?: string[];
  location?: string | null;
  notes?: string | null;
  pinned?: boolean;
  /** You report to them. */
  my_manager?: boolean;
}

/** One person as a directory describes them. */
export interface DirectoryEntry {
  name: string;
  email: string;
  title: string;
  company: string;
  department: string;
  manager: string;
  duties: string;
  products: string[];
  location: string;
  slack: string;
  farmer?: string | null;
}

export interface DirectoryRow {
  entry: DirectoryEntry;
  known_as?: string | null;
  changes: { field: string; from: string; to: string }[];
}

export interface Asked {
  farmer: Farmer;
  why: string[];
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
  manager?: [string, string] | null;
  reports?: [string, string][];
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

/** In focus (you said so), open, set aside, or quiet (nobody decided). */
export type Standing = "focus" | "open" | "later" | "quiet";

export interface TopicLook {
  /** "plot/bed" */
  key: string;
  title: string;
  standing: Standing;
  heat: number;
  /** Not in focus, but you keep opening it. */
  drawn: boolean;
  days_quiet: number;
  notes: number;
  open: number;
  until?: string | null;
  why?: string | null;
  top: SeedSummary[];
}

export interface RankedTodo extends Sprout {
  topic?: string | null;
  group: "due" | "focus" | "open" | "quiet" | "later";
  /** Someone else said they'd do it. */
  theirs: boolean;
  /** You confirmed whose it is. */
  settled?: boolean;
  people: string[];
}

export interface Attention {
  topics: TopicLook[];
  notes: Record<string, { standing: Standing; heat: number; days_quiet: number; own: boolean }>;
  todos: RankedTodo[];
  warm: SeedSummary[];
  versions?: Versions[];
}

export interface Candidate {
  target: string;
  title: string;
  topic: boolean;
  because: string;
  step?: string | null;
  snippet: string;
}

export interface NextUp {
  finish: Candidate[];
  pick_up: Candidate[];
  start: Candidate[];
  back: Candidate[];
  in_focus: number;
}

export interface WhereLeft {
  title: string;
  days_quiet: number;
  last?: SeedSummary | null;
  todos: Sprout[];
  most_used: SeedSummary[];
  since: SeedSummary[];
}

export interface Today {
  due: Sprout[];
  /** Other open to-dos, dated later or not at all: the first few. */
  open?: Sprout[];
  open_count?: number;
  /** To-dos the Gardener found, waiting for a yes or no. */
  suggested?: number;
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
  groups: { plot: string; plot_title: string; bed: string; title: string; covers?: string | null; seeds: PlanSeed[] }[];
  unsorted: PlanSeed[];
  moves: number;
  beds_before: number;
  beds_after: number;
  /** 1:1s, which keep their own bed. */
  one_on_ones?: number;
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

/** An Ollama found on your network. */
export type OllamaFound = {
  url: string;
  /** The computer's address, or "This Mac". */
  name: string;
  version: string;
  /** Its models, biggest first, without the embedding ones. */
  models: string[];
  this_mac: boolean;
};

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

export type NoteTool = "questions" | "explain" | "expand" | "gaps" | "value" | "flowchart" | "recap" | "talking" | "followups";

/** What kind of note is open, which decides what's suggested for it. */
export interface NoteContext {
  kind: "one-on-one" | "meeting" | "project" | "note";
  /** For a 1:1: [Farmers id, name]. */
  person?: [string, string] | null;
}

export interface ToolResult {
  title: string;
  markdown: string;
  insertable: boolean;
  /** "What's missing": questions to answer, filled into the note in the right places. */
  questions?: GapQuestion[];
}

export interface GapQuestion {
  /** owner, due, next_step, success, decision, risks, cost, affected, or other. */
  field: string;
  /** How it's written in the note: "Owner", "Success measure". */
  label: string;
  question: string;
  kind: "person" | "date" | "todo" | "text";
  /** A likely answer from the note ("" if none). */
  suggestion: string;
}

export interface Almanac {
  /** Transcribing meetings. */
  listen?: ListenSettings;
  persona: Persona;
  /** What you do (see roles.ts); empty if you didn't say. */
  role?: string;
  strategy: Strategy;
  auto_daily_report: boolean;
  auto_weekly_report: boolean;
  /** Keep field and bed summaries current on their own. */
  auto_summaries?: boolean;
  /** The Gardener's daily prompts, timed by the rhythm it learns. */
  rhythm?: RhythmSettings;
  automations?: Record<string, AutoSetting>;
  garden_path: string;
  ollama_url: string;
  /** Who the Gardener writes with; embeddings always stay in Ollama. */
  provider?: Provider;
  cloud?: CloudSettings;
  chat_model: string;
  embed_model: string;
  /** A model per kind of task; empty means `chat_model`. */
  models: TaskModels;
  tend_every_minutes: number;
  auto_tend: boolean;
  github_remote: string;
  /** Private notes and 1:1s go in the backup encrypted. */
  encrypt_private?: boolean;
  /** Ask may add marked general knowledge where the notes say nothing. */
  ask_general?: boolean;
  /** An AI off this Mac (online, or connected assistants) may read 1:1s. */
  online_one_on_ones?: boolean;
  /** Touch ID before a private note or a 1:1 opens. */
  lock_private?: boolean;
  /** Look on GitHub now and then for a newer Bloom. */
  check_updates?: boolean;
  sync_every_minutes: number;
  auto_sync: boolean;
  google_client_id: string;
  google_base_url?: string;
  jira_base_url: string;
  jira_email: string;
  confluence_base_url: string;
  slack_style_bold: boolean;
  quick_capture_shortcut: string;
  /** Light, dark, or match the system. */
  theme?: "system" | "light" | "dark";
}

export interface RootStatus {
  google: boolean;
  jira: boolean;
  confluence: boolean;
  github_token: boolean;
}

export interface Evidence {
  claim: string;
  quote: string;
  id: string;
  title: string;
  /** The line says the same: names, figures and who does what. */
  sure: boolean;
}

/** A note changed on two Macs at once. */
export interface Versions {
  id: string;
  title: string;
  theirs: string;
  copy: string;
  yours: string;
}

export interface BackupPrivacy {
  key: boolean;
  locked: number;
  exposed: number;
  /** Notes that go up readable. */
  readable: number;
  /** Locked until cleared: [id, title, why if it looks sensitive]. */
  waiting: [string, string, string | null][];
  /** Readable notes that keep people's email addresses. */
  addresses: number;
}

export interface GardenerStatus {
  state: "idle" | "tending" | "offline" | "error";
  message: string;
  last_tended?: string | null;
  sync_state: "idle" | "syncing" | "error" | "disabled";
  sync_message: string;
  last_sync?: string | null;
  /** A newer Bloom on GitHub, if there is one. */
  update?: { version: string; url: string } | null;
}

export type Provider = "ollama" | "anthropic" | "openai" | "compatible";
export interface CloudModels {
  model: string;
  /** For quick jobs and organizing; empty means `model`. */
  quick: string;
}
export interface CloudSettings {
  anthropic: CloudModels;
  openai: CloudModels;
  compatible: CloudModels;
  compatible_url: string;
}
export interface CloudModel {
  id: string;
  name: string;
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
  /** For a tie the Gardener found: what the two notes have in common. */
  because?: string | null;
}

/** What you've said about how two notes connect. */
export interface Connection {
  a: string;
  b: string;
  kind: string;
  why: string;
  /** What changes downstream if one of them does. */
  effects?: string;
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
  /** The same, told for one kind of reader. */
  views?: { reader: string; label: string; text: string }[];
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

/** Where one piece of a note should go. */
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
  /** The note's text it takes off the note, when split or merged. */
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
  /** The strategy's fields: where each sits and how many beds it holds. */
  fields?: { slug: string; title: string; place: string; limit: number | null; rests: boolean }[];
  /** Seeds in resting fields (Parked, Archive), which don't crowd the farm. */
  resting?: number;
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

/** What looking for people in your notes did. */
export interface PeopleScan {
  added: { id: string; name: string; notes: number }[];
  known: number;
  notes: number;
  references: number;
  unsure: { name: string; line: string; shared: boolean }[];
}

/** What sharing some notes would hand over: [id, title] pairs. */
export interface SharePlan {
  open: [string, string][];
  private: [string, string][];
  sensitive: { id: string; title: string; why: string }[];
}

export interface SharedCopy {
  path: string;
  open: number;
  locked: number;
  key: string | null;
}

/** What an Obsidian import brought in. */
export interface ImportReport {
  source: string;
  imported: number;
  skipped: number;
  attachments: number;
  folders: string[];
  people: PeopleScan;
}

export interface LinkPreview {
  url: string;
  kind: "video" | "page";
  title: string | null;
  description: string | null;
  image: string | null;
  site: string;
}

/** One seed as the recap counts it (see `recap.rs`). */
export interface RecapSeed {
  /** Local "YYYY-MM-DDTHH". */
  created: string;
  title: string;
  bed?: string | null;
  words: number;
  chars: number;
  sprouts: number;
  people: string[];
  jira: number;
  confluence: number;
  dates: number;
  links: number;
  note_links: number;
  images: number;
  diagrams: number;
  charts: number;
  meeting: boolean;
  tags: string[];
  named_by_gardener: boolean;
  related_found: number;
  sprouts_suggested: number;
  composted: boolean;
  harvest: boolean;
  practice: boolean;
}

export interface RecapData {
  seeds: RecapSeed[];
  blooms: string[];
  open_sprouts: number;
  activity: { day: string; visits: number; searches: number; active_mins: number }[];
  work: { day: string; kind: string; amount: number }[];
  summaries: string[];
  connections: { name: string; connected: boolean; hint: string }[];
  gardener: string;
}

export interface RhythmSettings {
  morning_brief: boolean;
  wrapup: boolean;
  meeting_nudge: boolean;
  /** "HH:MM", or empty for "when the Gardener has learned". */
  morning_at: string;
  wrapup_at: string;
}

/** What the Gardener has learned about when you write. */
export interface Rhythm {
  enough: boolean;
  days_seen: number;
  start: string;
  end: string;
  workdays: number[];
  hours: number[];
  during_meetings: number;
  after_meetings: number;
  lunch: number;
  habits: string[];
}

export interface PromptPlan {
  /** Minutes after midnight. */
  at: number;
  moved: boolean;
  paused: boolean;
}

export interface RhythmInfo {
  rhythm: Rhythm;
  morning: PromptPlan;
  wrapup: PromptPlan;
}

export type DayNote = SeedSummary & { new: boolean };

export interface DayMeeting {
  event: CalendarEvent;
  seed_id?: string | null;
}

export interface DayReview {
  day: string;
  notes: DayNote[];
  bloomed: Sprout[];
  meetings: DayMeeting[];
  due: Sprout[];
  suggested: Sprout[];
  wrapup_id?: string | null;
  tomorrow: string;
}

export interface DayBrief {
  today: string;
  last_day?: string | null;
  last_notes: DayNote[];
  week_notes: DayNote[];
  focus: Sprout[];
  focus_from?: string | null;
  meetings: DayMeeting[];
  due: Sprout[];
  upcoming: Sprout[];
  reminders: SeedSummary[];
  upcoming_reminders: SeedSummary[];
}

export interface AutoSetting {
  on: boolean;
  /** "HH:MM"; empty is the default (for learned ones, the Gardener's choice). */
  at: string;
  /** 1 = Monday … 7 = Sunday. */
  days: number[];
  every: number;
  weekday: number;
  monthday: number;
  amount: number;
  /** A report you added: its kind, scope and how often. */
  report?: string;
  scope?: Scope;
  when?: "daily" | "weekly" | "monthly";
}

export interface Automation {
  id: string;
  group: "garden" | "day" | "nudges" | "reports";
  icon: string;
  name: string;
  blurb: string;
  when: "every" | "daily" | "weekly" | "monthly" | "learned" | "live";
  setting: AutoSetting;
  amount_label?: string | null;
  last_run?: string | null;
  needs?: string | null;
  custom: boolean;
  can_run: boolean;
}

/** Recall: something another note said about who or what you just wrote about. */
export interface RecallCard {
  seed_id: string;
  title: string;
  when: string;
  text: string;
  about: string;
}

/** What a conversation with the Gardener is about. */
export type About = { kind: "note"; id: string } | { kind: "all" } | { kind: "bed"; id: string } | { kind: "theme"; id: string } | { kind: "farmer"; id: string };

export interface ConvoSource {
  id: string;
  title: string;
  bed?: string | null;
  updated: string;
}

export interface Turn {
  role: "you" | "gardener";
  text: string;
  at: string;
  sources?: ConvoSource[];
  /** How many notes there were, for a question about everything. */
  of?: number;
}

export interface Conversation {
  id: string;
  title: string;
  about: About;
  about_label: string;
  created: string;
  updated: string;
  pinned: boolean;
  turns: Turn[];
}

export interface ConversationSummary {
  id: string;
  title: string;
  about: About;
  about_label: string;
  updated: string;
  pinned: boolean;
  turns: number;
  last: string;
}

/** 📬 From the Gardener: everything waiting for a yes or no. */
export interface GardenerResult {
  id: number;
  automation: string;
  title: string;
  body: string;
  open: { kind: string; id?: string } | null;
  at: string;
}

export interface Weed {
  key: string;
  kind: "empty" | "thin" | "duplicate" | "quiet" | "unlinked" | "sensitive";
  seed_id: string;
  title: string;
  other_id: string | null;
  other_title: string | null;
  why: string;
  updated: string;
}

export interface SuggestedTodo {
  seed_id: string;
  title: string;
  index: number;
  text: string;
  due: string | null;
}

export interface Inbox {
  results: GardenerResult[];
  weeds: Weed[];
  todos: SuggestedTodo[];
  count: number;
}

/** A question Tidy has about the notes, with likely answers. */
export interface CleanUpAsk {
  /** The words in the notes it's about. */
  quote: string;
  question: string;
  options: string[];
}

export interface CleanUpAnswer {
  quote: string;
  question: string;
  answer: string;
}

/** A note written again as organized notes, for you to check. */
export interface CleanedUp {
  /** What the notes are about as a whole, to name the note by; "" if it gave none. */
  title: string;
  text: string;
  /** People, numbers or links from your notes that aren't in it. */
  missing: string[];
}

/** What was read from a picture in a note: kept beside it, found by search. */
export interface ImageSeen {
  /** The words in the picture, as written. */
  text: string;
  /** What it shows, in a sentence or two; "" when no model could say. */
  description: string;
  /** Why there's no description, when there isn't one. */
  why_not: string;
  model: string;
  read_at: string;
  /** You changed it. */
  edited: boolean;
}
