// The bridge to the Rust backend. Inside the desktop app every call goes
// through Tauri's `invoke`. In a plain browser (`npm run dev`) it falls back to
// an in-memory mock garden, so the UI can be worked on without the backend.

import type {
  KeepBoard,
  LinkPreview,
  KeepPatch,
  Almanac,
  BedRef,
  CalendarEvent,
  GardenViewData,
  ConfluencePage,
  GardenerStatus,
  GardenTree,
  JiraIssue,
  OllamaCheck,
  Person,
  RootStatus,
  SearchHit,
  Seed,
  Sprout,
  Vine,
  BedSummary,
  Insights,
  Route,
  StrategyGuide,
  OrganizePlan,
  Farmer,
  Farmers,
  FarmerPage,
  FarmerSummary,
  ThemeSummary,
  ThemePage,
  Today,
  Workflows,
  Answer,
  OrganizeJob,
  Practice,
  ModelInfo,
  SpeedTest,
  Backlinks,
  TitleEntry,
  FieldInfo,
  PracticeCard,
  PracticeAnswer,
  Connection,
  ConnectionInfo,
  Scope,
  NoteTool,
  ToolResult,
  Thread,
  ThreadAction,
} from "./types";
import { mockBackend } from "./mock";

export const inTauri =
  typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

async function call<T>(cmd: string, args: Record<string, unknown> = {}): Promise<T> {
  if (inTauri) {
    const { invoke } = await import("@tauri-apps/api/core");
    return invoke<T>(cmd, args);
  }
  return mockBackend(cmd, args) as Promise<T>;
}

/** The backend leaves empty lists out of a seed's soil (as it does in the files);
 * the UI expects them, so fill them in. Without this, opening a seed with no
 * Jira tickets crashed the Soil panel and blanked the window. */
export function withSoil(seed: Seed): Seed {
  const soil = (seed.soil ?? {}) as Partial<Seed["soil"]>;
  return {
    ...seed,
    markers: seed.markers ?? [],
    vines: seed.vines ?? [],
    suggested_sprouts: seed.suggested_sprouts ?? [],
    soil: { event: soil.event ?? null, jira: soil.jira ?? [], confluence: soil.confluence ?? [], people: soil.people ?? [] },
  };
}
const seedCall = (cmd: string, args: Record<string, unknown>) => call<Seed>(cmd, args).then(withSoil);

export const api = {
  // Almanac (settings)
  getAlmanac: () => call<Almanac>("get_almanac"),
  saveAlmanac: (almanac: Almanac) => call<Almanac>("save_almanac", { almanac }),

  // Garden
  gardenTree: () => call<GardenTree>("garden_tree"),
  loadSeed: (id: string) => seedCall("load_seed", { id }),
  /** A new seed, planted in the given meeting's soil, or the current one if attachContext. */
  createSeed: (attachContext: boolean, event: CalendarEvent | null = null, bed: BedRef | null = null) =>
    seedCall("create_seed", { attachContext, event, bed }),
  saveSeed: (seed: Seed) => seedCall("save_seed", { seed }),
  compostSeed: (id: string) => call<void>("compost_seed", { id }),
  restoreSeed: (id: string) => call<void>("restore_seed", { id }),
  moveSeed: (id: string, plot: string | null, bed: string | null) =>
    seedCall("move_seed", { id, plot, bed }),
  beds: () => call<BedRef[]>("list_beds"),
  forage: (query: string) => call<SearchHit[]>("forage", { query }),
  vines: (id: string) => call<Vine[]>("vines_for", { id }),
  sprouts: (includeDone: boolean) => call<Sprout[]>("list_sprouts", { includeDone }),
  toggleSprout: (seedId: string, line: number, done: boolean) =>
    call<void>("toggle_sprout", { seedId, line, done }),
  acceptSuggestedSprout: (id: string, index: number) =>
    seedCall("accept_suggested_sprout", { id, index }),

  // The Garden view and its nudges
  gardenView: () => call<GardenViewData>("garden_view"),
  snooze: (id: string, days: number) => call<void>("snooze_seed", { id, days }),
  pruneSplit: (id: string) => call<Seed[]>("prune_split", { id }).then((seeds) => seeds.map(withSoil)),
  saveAttachment: (name: string, data: string) => call<string>("save_attachment", { name, data }),
  openAttachment: (path: string) => call<void>("open_attachment", { path }),
  gardenRoot: () => call<string>("garden_root"),
  askGarden: (question: string) => call<Answer>("ask_garden", { question }),
  mcpCommand: () => call<string>("mcp_command"),
  workflows: () => call<Workflows>("workflows"),
  writeReport: (kind: string, scope: Scope) => call<Seed>("write_report", { kind, scope }),
  noteTool: (seedId: string, tool: NoteTool, focus?: string) => call<ToolResult>("note_tool", { seedId, tool, focus: focus ?? null }),
  today: () => call<Today>("today"),
  thorns: () => call<Thread[]>("thorns"),
  farmers: () => call<Farmers>("farmers"),
  farmer: (id: string) => call<FarmerPage>("farmer", { id }),
  findFarmers: (query: string) => call<FarmerSummary[]>("find_farmers", { query }),
  saveFarmer: (farmer: Farmer) => call<void>("save_farmer", { farmer }),
  mergeFarmers: (from: string, into: string) => call<void>("merge_farmers", { from, into }),
  distinctFarmers: (a: string, b: string) => call<void>("distinct_farmers", { a, b }),
  removeFarmer: (id: string) => call<void>("remove_farmer", { id }),
  themes: () => call<ThemeSummary[]>("themes"),
  theme: (slug: string) => call<ThemePage>("theme", { slug }),
  strategies: () => call<StrategyGuide[]>("strategies"),
  ollamaModels: (url?: string) => call<ModelInfo[]>("ollama_models", { url: url ?? null }),
  testModel: (model: string) => call<SpeedTest>("test_model", { model }),
  practice: () => call<Practice>("practice"),
  templates: () => call<{ name: string; icon: string; body: string }[]>("templates"),
  keepBoard: () => call<KeepBoard>("keep_board"),
  keepAdd: (title: string, body: string, color: string | null) => seedCall("keep_add", { title, body, color }),
  linkPreview: (url: string) => call<LinkPreview>("link_preview", { url }),
  keepSet: (id: string, patch: KeepPatch) => seedCall("keep_set", { id, patch }),
  fieldInfo: (plot: string) => call<FieldInfo>("field_info", { plot }),
  backlinks: (id: string) => call<Backlinks>("backlinks", { id }),
  noteTitles: () => call<TitleEntry[]>("note_titles"),
  linkMention: (from: string, to: string) => seedCall("link_mention", { from, to }),
  /** The note with this title, planted if there isn't one. */
  openTitled: (title: string) => seedCall("open_titled", { title }),
  dailyNote: () => seedCall("daily_note", {}),
  practiceCards: (seedId: string) => call<PracticeCard[]>("practice_cards", { seedId }),
  practiceReview: (key: string, result: PracticeAnswer) => call<string>("practice_review", { key, result }),
  labelPlants: () => call<void>("label_plants"),
  connectionInfo: (a: string, b: string) => call<ConnectionInfo>("connection_info", { a, b }),
  saveConnection: (connection: Connection) => call<void>("save_connection", { connection }),
  startOrganize: () => call<OrganizeJob>("start_organize"),
  organizeStatus: () => call<OrganizeJob>("organize_status"),
  cancelOrganize: () => call<void>("cancel_organize"),
  discardOrganize: () => call<void>("discard_organize"),
  applyOrganize: (plan: OrganizePlan) => call<number>("apply_organize", { plan }),
  looseThreads: () => call<Thread[]>("loose_threads"),
  resolveThread: (thread: Thread, action: ThreadAction, text?: string) => call<void>("resolve_thread", { thread, action, text: text ?? null }),
  recordActive: (id: string, secs: number) => call<void>("record_active", { id, secs }),
  bedSummary: (key: string) => call<BedSummary>("bed_summary", { key }),
  summarizeBed: (key: string, force: boolean) => call<BedSummary>("summarize_bed", { key, force }),
  insights: () => call<Insights>("insights"),
  mergeBeds: (plot: string, bed: string, intoPlot: string, intoBed: string) =>
    call<number>("merge_beds", { plot, bed, intoPlot, intoBed }),
  getScratchpad: () => call<string>("get_scratchpad"),
  saveScratchpad: (text: string) => call<void>("save_scratchpad", { text }),
  suggestRoutes: (text: string) => call<Route[]>("suggest_routes", { text }),
  applyRoutes: (routes: Route[]) => call<Seed[]>("apply_routes", { routes }),
  mulchSeeds: (ids: string[], mulched: boolean) => call<void>("mulch_seeds", { ids, mulched }),
  graftSeed: (from: string, into: string) => seedCall("graft_seed", { from, into }),
  pruneBloomed: (id: string) => seedCall("prune_bloomed", { id }),

  // Roots (outside tools)
  currentEvent: () => call<CalendarEvent | null>("current_event"),
  upcomingEvents: () => call<CalendarEvent[]>("upcoming_events"),
  people: (query: string) => call<Person[]>("search_people", { query }),
  jiraIssue: (key: string) => call<JiraIssue>("jira_issue", { key }),
  confluencePage: (url: string) => call<ConfluencePage>("confluence_page", { url }),
  rootStatus: () => call<RootStatus>("root_status"),
  connectGoogle: () => call<void>("connect_google"),
  setSecret: (name: string, value: string) => call<void>("set_secret", { name, value }),
  deleteSecret: (name: string) => call<void>("delete_secret", { name }),

  // Gardener (local LLM) and Garden sync
  status: () => call<GardenerStatus>("gardener_status"),
  tendNow: (id: string | null) => call<void>("tend_now", { id }),
  harvest: (days: number) => seedCall("harvest", { days }),
  checkOllama: () => call<OllamaCheck>("check_ollama"),
  syncNow: () => call<string>("sync_now"),
};

export async function openExternal(url: string) {
  if (inTauri) {
    const { openUrl } = await import("@tauri-apps/plugin-opener");
    await openUrl(url);
  } else {
    window.open(url, "_blank", "noopener");
  }
}

/** Subscribe to a backend event. Returns an unsubscribe function. */
export async function onBackendEvent(
  name: "garden-changed" | "status-changed" | "quick-capture" | "organize-progress" | "organize-done",
  handler: (payload: unknown) => void,
): Promise<() => void> {
  if (inTauri) {
    const { listen } = await import("@tauri-apps/api/event");
    return listen(name, (e) => handler(e.payload));
  }
  const listener = (e: Event) => handler((e as CustomEvent).detail);
  window.addEventListener(`bloom:${name}`, listener);
  return () => window.removeEventListener(`bloom:${name}`, listener);
}
