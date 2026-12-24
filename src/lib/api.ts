// The bridge to the Rust backend. Inside the desktop app every call goes
// through Tauri's `invoke`. In a plain browser (`npm run dev`) it falls back to
// an in-memory mock garden, so the UI can be worked on without the backend.

import type { CleanedUp, CleanUpAnswer, CleanUpAsk, PeopleScan, SharePlan, SharedCopy, ImportReport,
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
  BackupPrivacy,
  Evidence,
  Attention,
  NextUp,
  WhereLeft,
  CloudModel,
  RecapData,
  DayBrief,
  DayReview,
  RhythmInfo,
  NoteContext,
  Automation,
  AutoSetting,
  Person,
  RootStatus,
  SearchHit,
  Seed,
  Sprout,
  VineLink,
  RecallCard,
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
  OllamaFound,
  SpeedTest,
  Backlinks,
  TitleEntry,
  FieldInfo,
  PracticeCard,
  PracticeAnswer,
  Connection,
  Asked,
  DirectoryEntry,
  DirectoryRow,
  Idea,
  ListenOutcome,
  ListenStatus,
  VinesPage,
  ConnectionInfo,
  Scope,
  NoteTool,
  ToolResult,
  Thread,
  ThreadAction, About, Conversation, ConversationSummary, Inbox, ImageSeen } from "./types";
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
/** How the backend says a note is shut until Touch ID (see lock.rs). */
export const LOCKED = "🔒 Locked";

const seedCall = (cmd: string, args: Record<string, unknown>) => call<Seed>(cmd, args).then(withSoil);

export const api = {
  // Almanac (settings)
  getAlmanac: () => call<Almanac>("get_almanac"),
  saveAlmanac: (almanac: Almanac) => call<Almanac>("save_almanac", { almanac }),

  // Garden
  gardenTree: () => call<GardenTree>("garden_tree"),
  loadSeed: (id: string) => seedCall("load_seed", { id }),
  /** Opens a note, asking for Touch ID first when it's locked. Rejects if you don't unlock. */
  openSeed: async (id: string) => {
    try {
      return await seedCall("load_seed", { id });
    } catch (e) {
      if (!String(e).includes(LOCKED)) throw e;
      if (!(await call<boolean>("unlock_private"))) throw new Error("It stays locked.");
      return seedCall("load_seed", { id });
    }
  },
  lockPrivate: () => call<void>("lock_private"),
  /** A new seed, planted in the given meeting's soil, or the current one if attachContext. */
  createSeed: (attachContext: boolean, event: CalendarEvent | null = null, bed: BedRef | null = null) =>
    seedCall("create_seed", { attachContext, event, bed }),
  saveSeed: (seed: Seed) => seedCall("save_seed", { seed }),
  compostSeed: (id: string) => call<void>("compost_seed", { id }),
  restoreSeed: (id: string) => call<void>("restore_seed", { id }),
  moveSeed: (id: string, plot: string | null, bed: string | null) =>
    seedCall("move_seed", { id, plot, bed }),
  beds: () => call<BedRef[]>("list_beds"),
  newTopic: (id: string, title: string, area: string | null) => seedCall("new_topic", { id, title, area }),
  topicAreas: () => call<[string, string][]>("topic_areas"),
  forageMeaning: (query: string) => call<SearchHit[]>("forage_meaning", { query }),
  attention: () => call<Attention>("attention"),
  whatsNext: () => call<NextUp>("whats_next"),
  whereLeft: (target: string) => call<WhereLeft>("where_left", { target }),
  setFocus: (target: string, focus: "now" | "later" | null, until: string | null, why: string | null) => call<void>("set_focus", { target, focus, until, why }),
  revive: (target: string) => call<WhereLeft>("revive", { target }),
  visitTopic: (key: string) => call<void>("visit_topic", { key }),
  forage: (query: string) => call<SearchHit[]>("forage", { query }),
  vines: (id: string) => call<VineLink[]>("vines_for", { id }),
  /** Open sprouts, plus done ones (only those done since `doneSince`, if given). */
  sprouts: (includeDone: boolean, doneSince?: string) => call<Sprout[]>("list_sprouts", { includeDone, doneSince: doneSince ?? null }),
  toggleSprout: (seedId: string, line: number, done: boolean) =>
    call<void>("toggle_sprout", { seedId, line, done }),
  acceptSuggestedSprout: (id: string, index: number) =>
    seedCall("accept_suggested_sprout", { id, index }),

  // The Garden view and its nudges
  gardenView: () => call<GardenViewData>("garden_view"),
  snooze: (id: string, days: number) => call<void>("snooze_seed", { id, days }),
  reminderDone: (id: string) => call<Seed>("reminder_done", { id }),
  reminderLater: (id: string, minutes: number) => call<Seed>("reminder_later", { id, minutes }),
  pruneSplit: (id: string) => call<Seed[]>("prune_split", { id }).then((seeds) => seeds.map(withSoil)),
  saveAttachment: (name: string, data: string) => call<string>("save_attachment", { name, data }),
  openAttachment: (path: string) => call<void>("open_attachment", { path }),
  /** A picture's words and what it shows: read once (or `again`), then kept beside it. */
  seeImage: (path: string, again = false) => call<ImageSeen>("see_image", { path, again }),
  imageSeen: (path: string) => call<ImageSeen | null>("image_seen", { path }),
  correctImage: (path: string, text: string, description: string) => call<ImageSeen>("correct_image", { path, text, description }),
  gardenRoot: () => call<string>("garden_root"),
  askGarden: (question: string) => call<Answer>("ask_garden", { question }),
  /** Ask in a conversation (id), or start one about `about`. Saved either way. */
  converse: (id: string | null, about: About | null, question: string) => call<Conversation>("converse", { id, about, question }),
  conversations: (note: string | null = null) => call<ConversationSummary[]>("conversations", { note }),
  conversation: (id: string) => call<Conversation>("conversation", { id }),
  updateConversation: (id: string, title: string | null, pinned: boolean | null) => call<Conversation>("update_conversation", { id, title, pinned }),
  deleteConversation: (id: string) => call<void>("delete_conversation", { id }),
  /** A new seed nobody wrote in isn't kept. Returns whether it went. */
  discardIfEmpty: (id: string) => call<boolean>("discard_if_empty", { id }),
  /** A draft is kept but the Gardener leaves it alone until you save it. */
  setDraft: (id: string, draft: boolean) => seedCall("set_draft", { id, draft }),
  suggestFill: (id: string, template: string, blanks: { label: string; kind: string }[]) => call<{ label: string; value: string }[]>("suggest_fill", { id, template, blanks }),
  mcpCommand: () => call<string>("mcp_command"),
  workflows: () => call<Workflows>("workflows"),
  writeReport: (kind: string, scope: Scope) => call<Seed>("write_report", { kind, scope }),
  recall: (id: string, recent: string, skip: string[]) => call<RecallCard[]>("recall", { id, recent, skip }),
  cleanUp: (markdown: string, answers: CleanUpAnswer[] = []) => call<CleanedUp>("clean_up", { markdown, answers }),
  tidyQuestions: (markdown: string) => call<CleanUpAsk[]>("tidy_questions", { markdown }),
  prepareOneOnOne: (farmer: string) => call<Seed>("prepare_one_on_one", { farmer }),
  noteContext: (id: string) => call<NoteContext>("note_context", { id }),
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
  /** Every Ollama on your network, this Mac's included. */
  findOllama: () => call<OllamaFound[]>("find_ollama"),
  cloudModels: (provider: string, url?: string, key?: string) => call<CloudModel[]>("cloud_models", { provider, url: url ?? null, key: key || null }),
  recapData: () => call<RecapData>("recap_data"),
  dayBrief: () => call<DayBrief>("day_brief"),
  dayReview: (day?: string) => call<DayReview>("day_review", { day: day ?? null }),
  saveWrapup: (day: string, body: string) => call<Seed>("save_wrapup", { day, body }),
  rescheduleSprout: (seedId: string, line: number, date: string) => call<Seed>("reschedule_sprout", { seedId, line, date }),
  rhythmInfo: () => call<RhythmInfo>("rhythm_info"),
  automations: () => call<Automation[]>("automations"),
  setAutomation: (id: string, setting: AutoSetting) => call<Automation[]>("set_automation", { id, setting }),
  removeAutomation: (id: string) => call<Automation[]>("remove_automation", { id }),
  runAutomation: (id: string) => call<string>("run_automation", { id }),
  inbox: () => call<Inbox>("inbox"),
  dismissOutcome: (id: number) => call<void>("dismiss_outcome", { id }),
  dismissWeed: (key: string) => call<void>("dismiss_weed", { key }),
  dismissSuggestedSprout: (id: string, index: number) => seedCall("dismiss_suggested_sprout", { id, index }),
  cloudKeys: () => call<Record<string, boolean>>("cloud_keys"),
  testModel: (model: string) => call<SpeedTest>("test_model", { model }),
  practice: () => call<Practice>("practice"),
  templates: () => call<{ name: string; icon: string; body: string }[]>("templates"),
  keepBoard: () => call<KeepBoard>("keep_board"),
  keepAdd: (title: string, body: string, color: string | null) => seedCall("keep_add", { title, body, color }),
  linkPreview: (url: string) => call<LinkPreview>("link_preview", { url }),
  importObsidian: (source: string) => call<ImportReport>("import_obsidian", { source }),
  scanPeople: () => call<PeopleScan>("scan_people"),
  undoPeopleScan: () => call<number>("undo_people_scan"),
  notAPerson: (id: string) => call<void>("not_a_person", { id }),
  addPerson: (name: string) => call<void>("save_farmer", { farmer: { id: "", name, aliases: [], handles: {} } }),
  sharePlan: (scope: Scope) => call<SharePlan>("share_plan", { scope }),
  shareNotes: (scope: Scope, includePrivate: boolean, leaveOut: string[], into: string) => call<SharedCopy>("share_notes", { scope, includePrivate, leaveOut, into }),
  openShared: (from: string, key: string | null) => call<{ added: number; already: number; locked: number }>("open_shared", { from, key }),
  setPrivate: (id: string, on: boolean) => seedCall("set_private", { id, on }),
  clearSensitive: (id: string) => call<void>("clear_sensitive", { id }),
  looksSensitive: (id: string) => call<string | null>("looks_sensitive", { id }),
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
  saveConnections: (connections: Connection[]) => call<void>("save_connections", { connections }),
  allVines: () => call<VinesPage>("all_vines"),
  draftVine: (a: string, b: string) => call<{ kind: string; why: string; effects: string }>("draft_vine", { a, b }),
  talkingPoints: (kind: string, scope: Scope) => call<ToolResult>("talking_points", { kind, scope }),
  ideas: () => call<Idea[]>("ideas_list"),
  thinkOfIdeas: (kind: string, scope: Scope, about: string, hint: string) => call<number>("ideas_think", { kind, scope, about, hint }),
  decideIdea: (id: number, state: Idea["state"]) => call<void>("idea_decide", { id, state }),
  plantIdea: (id: number) => seedCall("idea_plant", { id }),
  listenStatus: () => call<ListenStatus | null>("listen_status"),
  listenStart: (id: string) => call<void>("listen_start", { id }),
  listenStop: () => call<void>("listen_stop"),
  listenRetry: () => call<void>("listen_retry"),
  listenDiscard: () => call<void>("listen_discard"),
  listenDecide: (item: number, state: "added" | "dismissed") => call<void>("listen_decide", { item, state }),
  listenNote: (open: string | null) => seedCall("listen_note", { open }),
  listenOutcome: (id: string) => call<ListenOutcome | null>("listen_outcome", { id }),
  listenOutcomeDone: (id: number) => call<void>("listen_outcome_done", { id }),
  directoryPasted: (text: string) => call<DirectoryRow[]>("directory_pasted", { text }),
  directorySlack: () => call<DirectoryRow[]>("directory_slack"),
  directoryGoogle: () => call<DirectoryRow[]>("directory_google"),
  directoryApply: (entries: DirectoryEntry[]) => call<number>("directory_apply", { entries }),
  directoryReady: () => call<Record<string, boolean>>("directory_ready"),
  whoToAsk: (question: string) => call<Asked[]>("who_to_ask", { question }),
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
  /** Where each piece of a note belongs; `from` is the note, left out of its own suggestions. */
  suggestRoutes: (text: string, from: string) => call<Route[]>("suggest_routes", { text, from }),
  /** Plants the pieces and takes them off the note `from`. */
  applyRoutes: (routes: Route[], from: string) => call<Seed[]>("apply_routes", { routes, from }),
  mulchSeeds: (ids: string[], mulched: boolean) => call<void>("mulch_seeds", { ids, mulched }),
  graftSeed: (from: string, into: string) => seedCall("graft_seed", { from, into }),
  pruneBloomed: (id: string) => seedCall("prune_bloomed", { id }),

  // Roots (outside tools)
  currentEvent: () => call<CalendarEvent | null>("current_event"),
  meetingsAround: (back: number, ahead: number) => call<CalendarEvent[]>("meetings_around", { back, ahead }),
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
  backupPrivacy: () => call<BackupPrivacy>("backup_privacy"),
  gardenEmpty: () => call<boolean>("garden_empty"),
  checkUpdates: () => call<{ version: string; url: string } | null>("check_updates"),
  newBackupKey: () => call<string>("new_backup_key"),
  keepBackupKey: (key: string) => call<void>("keep_backup_key", { key }),
  chooseBackupPassphrase: (phrase: string) => call<void>("choose_backup_passphrase", { phrase }),
  restoreBackup: (remote: string, key: string | null) => call<[number, number]>("restore_backup", { remote, key }),
  evidence: (conversation: string | null, turn: number | null, seedId: string | null) => call<Evidence[]>("evidence", { conversation, turn, seedId }),
  setWhose: (seedId: string, todo: string, theirs: boolean) => call<void>("set_whose", { seedId, todo, theirs }),
  settleVersions: (copy: string, keep: "yours" | "theirs" | "both") => call<void>("settle_versions", { copy, keep }),
  useBackupKey: (key: string) => call<void>("use_backup_key", { key }),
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
  name: "garden-changed" | "status-changed" | "quick-capture" | "organize-progress" | "organize-done" | "rhythm-prompt" | "open-guide" | "listen-changed" | "listen-prompt" | "listen-failed",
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
