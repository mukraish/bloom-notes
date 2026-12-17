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

/** Almanac: app settings. Secrets are never stored here, only in the Keychain. */
export interface Almanac {
  garden_path: string;
  ollama_url: string;
  chat_model: string;
  embed_model: string;
  tend_every_minutes: number;
  auto_tend: boolean;
  github_remote: string;
  sync_every_minutes: number;
  auto_sync: boolean;
  google_client_id: string;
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
