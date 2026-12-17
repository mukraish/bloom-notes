// The bridge to the Rust backend. Inside the desktop app every call goes
// through Tauri's `invoke`. In a plain browser (`npm run dev`) it falls back to
// an in-memory mock garden, so the UI can be worked on without the backend.

import type {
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

export const api = {
  // Almanac (settings)
  getAlmanac: () => call<Almanac>("get_almanac"),
  saveAlmanac: (almanac: Almanac) => call<Almanac>("save_almanac", { almanac }),

  // Garden
  gardenTree: () => call<GardenTree>("garden_tree"),
  loadSeed: (id: string) => call<Seed>("load_seed", { id }),
  /** A new seed, planted in the given meeting's soil, or the current one if attachContext. */
  createSeed: (attachContext: boolean, event: CalendarEvent | null = null, bed: BedRef | null = null) =>
    call<Seed>("create_seed", { attachContext, event, bed }),
  saveSeed: (seed: Seed) => call<Seed>("save_seed", { seed }),
  compostSeed: (id: string) => call<void>("compost_seed", { id }),
  restoreSeed: (id: string) => call<void>("restore_seed", { id }),
  moveSeed: (id: string, plot: string | null, bed: string | null) =>
    call<Seed>("move_seed", { id, plot, bed }),
  beds: () => call<BedRef[]>("list_beds"),
  forage: (query: string) => call<SearchHit[]>("forage", { query }),
  vines: (id: string) => call<Vine[]>("vines_for", { id }),
  sprouts: (includeDone: boolean) => call<Sprout[]>("list_sprouts", { includeDone }),
  toggleSprout: (seedId: string, line: number, done: boolean) =>
    call<void>("toggle_sprout", { seedId, line, done }),
  acceptSuggestedSprout: (id: string, index: number) =>
    call<Seed>("accept_suggested_sprout", { id, index }),

  // The Garden view and its nudges
  gardenView: () => call<GardenViewData>("garden_view"),
  snooze: (id: string, days: number) => call<void>("snooze_seed", { id, days }),
  pruneSplit: (id: string) => call<Seed[]>("prune_split", { id }),
  pruneBloomed: (id: string) => call<Seed>("prune_bloomed", { id }),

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
  harvest: (days: number) => call<Seed>("harvest", { days }),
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
  name: "garden-changed" | "status-changed" | "quick-capture",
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
