// An in-memory stand-in for the Rust backend, used only when the UI runs in a
// plain browser (`npm run dev`). It keeps a small sample garden in
// localStorage so the editor, sidebar and panels can be developed and
// demoed without Tauri, Ollama or any accounts.

import type {
  Almanac,
  BedRef,
  CalendarEvent,
  GardenTree,
  Seed,
  SeedSummary,
  Sprout,
} from "./types";

const KEY = "bloom-mock-garden-v1";

const now = () => new Date().toISOString();
const id = () => Math.random().toString(36).slice(2, 12);

function emptySoil(): Seed["soil"] {
  return { event: null, jira: [], confluence: [], people: [] };
}

function sampleEvent(): CalendarEvent {
  const start = new Date();
  start.setMinutes(0, 0, 0);
  const end = new Date(start.getTime() + 30 * 60_000);
  return {
    id: "evt-sarah",
    title: "Sarah / Me 1:1",
    start: start.toISOString(),
    end: end.toISOString(),
    attendees: [
      { name: "Sarah Chen", email: "sarah@example.com", source: "calendar" },
      { name: "Me", email: "me@example.com", source: "calendar" },
    ],
    recurring_id: "rec-sarah",
    is_one_on_one: true,
  };
}

const BEDS: BedRef[] = [
  { slug: "sarah-chen", title: "1:1 · Sarah Chen", plot: "one-on-ones" },
  { slug: "q1-planning", title: "Q1 Planning", plot: "planning" },
  { slug: "platform-migration", title: "Platform migration", plot: "projects" },
];

function samples(): Seed[] {
  const mk = (p: Partial<Seed>): Seed => ({
    id: id(),
    title: "Untitled seed",
    created: now(),
    updated: now(),
    plot: null,
    bed: null,
    markers: [],
    soil: emptySoil(),
    vines: [],
    suggested_sprouts: [],
    tended: null,
    composted: false,
    path: "",
    body: "",
    ...p,
  });
  return [
    mk({
      title: "1:1 with Sarah: hiring + migration",
      plot: "one-on-ones",
      bed: "sarah-chen",
      markers: ["hiring"],
      soil: { ...emptySoil(), event: sampleEvent(), jira: ["PLAT-1234"] },
      body:
        "## Hiring\n\n- Two **senior** candidates in the loop\n- [@Sarah Chen](person:sarah@example.com) wants a decision by [Dec 19, 2026](date:2026-12-19)\n\n## Migration\n\n- [PLAT-1234](jira:PLAT-1234) is blocked on the auth work\n\n- [ ] Send Sarah the leveling doc\n- [x] Book the Q1 offsite\n",
      suggested_sprouts: [{ text: "Follow up with Sarah on the auth blocker" }],
    }),
    mk({
      title: "Q1 planning brain dump",
      plot: "planning",
      bed: "q1-planning",
      body: "Themes for [#q1-planning](bed:q1-planning):\n\n1. Reliability\n2. Faster onboarding\n\n> Keep the list short.\n",
    }),
    mk({
      title: "Random idea: weekly demo day",
      body: "What if we did a 20 minute demo every Friday? :tada:\n",
    }),
  ];
}

function load(): Seed[] {
  const raw = localStorage.getItem(KEY);
  if (raw) return JSON.parse(raw);
  const s = samples();
  localStorage.setItem(KEY, JSON.stringify(s));
  return s;
}

function store(seeds: Seed[]) {
  localStorage.setItem(KEY, JSON.stringify(seeds));
  window.dispatchEvent(new CustomEvent("bloom:garden-changed"));
}

function summary(s: Seed): SeedSummary {
  return {
    id: s.id,
    title: s.title,
    created: s.created,
    updated: s.updated,
    plot: s.plot,
    bed: s.bed,
    markers: s.markers,
    snippet: s.body.replace(/[#*>`\-[\]()]/g, "").slice(0, 120),
    open_sprouts: (s.body.match(/^\s*- \[ \]/gm) || []).length,
  };
}

function sproutsOf(s: Seed): Sprout[] {
  return s.body.split("\n").flatMap((line, i) => {
    const m = line.match(/^\s*[-*] \[( |x|X)\] (.*)$/);
    return m
      ? [{ seed_id: s.id, seed_title: s.title, bed: s.bed, line: i, text: m[2], done: m[1] !== " " }]
      : [];
  });
}

let almanac: Almanac = {
  garden_path: "~/BloomGarden",
  ollama_url: "http://localhost:11434",
  chat_model: "llama3.1:8b",
  embed_model: "nomic-embed-text",
  tend_every_minutes: 10,
  auto_tend: true,
  github_remote: "",
  sync_every_minutes: 30,
  auto_sync: true,
  google_client_id: "",
  jira_base_url: "",
  jira_email: "",
  confluence_base_url: "",
  slack_style_bold: true,
  quick_capture_shortcut: "CommandOrControl+Shift+Space",
};

export async function mockBackend(cmd: string, args: Record<string, any>): Promise<unknown> {
  const seeds = load();
  const find = (sid: string) => {
    const s = seeds.find((x) => x.id === sid);
    if (!s) throw new Error(`No seed ${sid}`);
    return s;
  };
  switch (cmd) {
    case "get_almanac":
      return almanac;
    case "save_almanac":
      almanac = args.almanac;
      return almanac;
    case "garden_tree": {
      const live = seeds.filter((s) => !s.composted && s.plot !== "harvests");
      const tree: GardenTree = {
        seedbed: live.filter((s) => !s.bed).map(summary),
        plots: [],
        compost: seeds.filter((s) => s.composted).map(summary),
        harvests: seeds.filter((s) => s.plot === "harvests").map(summary),
      };
      for (const s of live.filter((x) => x.bed)) {
        let plot = tree.plots.find((p) => p.slug === s.plot);
        if (!plot) {
          plot = { slug: s.plot!, title: titleize(s.plot!), beds: [] };
          tree.plots.push(plot);
        }
        let bed = plot.beds.find((b) => b.slug === s.bed);
        if (!bed) {
          const ref = BEDS.find((b) => b.slug === s.bed);
          bed = {
            slug: s.bed!,
            title: ref?.title ?? titleize(s.bed!),
            plot: plot.slug,
            kind: plot.slug === "one-on-ones" ? "one-on-one" : "topic",
            seeds: [],
          };
          plot.beds.push(bed);
        }
        bed.seeds.push(summary(s));
      }
      return tree;
    }
    case "load_seed":
      return find(args.id);
    case "create_seed": {
      const s: Seed = {
        id: id(),
        title: "",
        created: now(),
        updated: now(),
        plot: args.bed?.plot ?? null,
        bed: args.bed?.slug ?? null,
        markers: [],
        soil: { ...emptySoil(), event: args.event ?? (args.attachContext ? sampleEvent() : null) },
        vines: [],
        suggested_sprouts: [],
        tended: null,
        composted: false,
        path: "",
        body: "",
      };
      store([s, ...seeds]);
      return s;
    }
    case "save_seed": {
      const s = { ...args.seed, updated: now() } as Seed;
      s.soil.jira = [...new Set([...s.body.matchAll(/jira:([A-Z][A-Z0-9]+-\d+)/g)].map((m) => m[1]))];
      store(seeds.map((x) => (x.id === s.id ? s : x)));
      return s;
    }
    case "compost_seed":
    case "restore_seed":
      find(args.id).composted = cmd === "compost_seed";
      store(seeds);
      return;
    case "move_seed": {
      const s = find(args.id);
      s.plot = args.plot;
      s.bed = args.bed;
      store(seeds);
      return s;
    }
    case "list_beds":
      return BEDS;
    case "forage": {
      const q = String(args.query).toLowerCase();
      return seeds
        .filter((s) => !s.composted && (s.title + s.body).toLowerCase().includes(q))
        .map((s) => ({ id: s.id, title: s.title, bed: s.bed, snippet: summary(s).snippet }));
    }
    case "vines_for":
      return seeds
        .filter((s) => s.id !== args.id && !s.composted)
        .slice(0, 3)
        .map((s, i) => ({ id: s.id, title: s.title, bed: s.bed, score: 0.8 - i * 0.1 }));
    case "list_sprouts":
      return seeds
        .filter((s) => !s.composted)
        .flatMap(sproutsOf)
        .filter((sp) => args.includeDone || !sp.done);
    case "toggle_sprout": {
      const s = find(args.seedId);
      const lines = s.body.split("\n");
      lines[args.line] = lines[args.line].replace(/\[( |x|X)\]/, args.done ? "[x]" : "[ ]");
      s.body = lines.join("\n");
      store(seeds);
      return;
    }
    case "accept_suggested_sprout": {
      const s = find(args.id);
      const [sp] = s.suggested_sprouts.splice(args.index, 1);
      s.body = s.body.trimEnd() + `\n\n- [ ] ${sp.text}\n`;
      store(seeds);
      return s;
    }
    case "current_event":
      return sampleEvent();
    case "upcoming_events":
      return [sampleEvent()];
    case "search_people": {
      const people = [
        { name: "Sarah Chen", email: "sarah@example.com", source: "calendar" },
        { name: "Diego Alvarez", email: "diego@example.com", source: "jira" },
        { name: "Priya Patel", email: "priya@example.com", source: "calendar" },
      ];
      const q = String(args.query).toLowerCase();
      return people.filter((p) => p.name.toLowerCase().includes(q));
    }
    case "jira_issue":
      return {
        key: args.key,
        summary: "Migrate auth service to the new platform",
        status: "In Progress",
        status_category: "indeterminate",
        assignee: "Diego Alvarez",
        url: `https://example.atlassian.net/browse/${args.key}`,
      };
    case "confluence_page":
      return { title: "Design doc", url: args.url };
    case "root_status":
      return { google: false, jira: false, confluence: false, github_token: false };
    case "gardener_status":
      return {
        state: "offline",
        message: "Browser preview: the Gardener runs in the desktop app",
        sync_state: "disabled",
        sync_message: "Garden sync runs in the desktop app",
      };
    case "check_ollama":
      return { ok: false, models: [], message: "Not available in the browser preview" };
    case "harvest": {
      const s: Seed = {
        ...find(seeds[0].id),
        id: id(),
        title: "Harvest (preview)",
        plot: "harvests",
        bed: null,
        body: "## Harvest\n\nThe Gardener writes this summary in the desktop app.\n",
      };
      store([s, ...seeds]);
      return s;
    }
    case "tend_now":
    case "connect_google":
    case "set_secret":
    case "delete_secret":
      return;
    case "sync_now":
      return "Garden sync runs in the desktop app";
    default:
      throw new Error(`mock backend: unknown command ${cmd}`);
  }
}

function titleize(slug: string) {
  return slug.replace(/-/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}
