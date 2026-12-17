// An in-memory stand-in for the Rust backend, used only when the UI runs in a
// plain browser (`npm run dev`). It keeps a small sample garden in
// localStorage so the editor, sidebar and panels can be developed and
// demoed without Tauri, Ollama or any accounts.

import type {
  Almanac,
  Condition,
  GardenViewData,
  Nudge,
  NudgeAction,
  Plant,
  Stage,
  BedRef,
  CalendarEvent,
  GardenTree,
  Seed,
  SeedSummary,
  Sprout,
} from "./types";

const KEY = "bloom-mock-garden-v2";

const now = () => new Date().toISOString();
const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString();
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

const VISITS: Record<string, string> = {};
const SNOOZED = new Set<string>();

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
    mk({
      title: "Vendor contract renewal",
      plot: "projects",
      bed: "platform-migration",
      updated: daysAgo(34),
      created: daysAgo(40),
      body: "- [ ] Get legal to review the renewal\n- [ ] Compare against the new quote\n- [ ] Decide by end of quarter\n",
    }),
    mk({
      title: "Old roadmap ideas",
      plot: "planning",
      bed: "q1-planning",
      updated: daysAgo(75),
      created: daysAgo(90),
      body: "- [ ] Revisit the plugin marketplace idea\n- [ ] Ask Priya about the analytics backlog\n",
    }),
    mk({
      title: "Offsite logistics",
      plot: "planning",
      bed: "q1-planning",
      updated: daysAgo(36),
      body: "- [x] Book venue\n- [x] Send invites\n- [x] Order catering\n",
    }),
    mk({
      title: "Architecture notes (everything)",
      plot: "projects",
      bed: "platform-migration",
      updated: daysAgo(2),
      body: "## Auth\n\n" + "We need to move the token service. ".repeat(90) + "\n\n## Storage\n\n" + "Sharding plan and costs. ".repeat(90) + "\n\n## Rollout\n\n" + "Phased by region. ".repeat(60) + "\n",
    }),
    mk({
      title: "Interview loop feedback",
      plot: "one-on-ones",
      bed: "sarah-chen",
      updated: daysAgo(9),
      body: "Candidate was strong on systems design.\n\n- [ ] Write up feedback for Sarah\n- [x] Fill in the scorecard\n",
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
  persona: "business",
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
      VISITS[args.id] = now();
      return find(args.id);
    case "garden_view":
      return mockGardenView(seeds);
    case "snooze_seed":
      SNOOZED.add(args.id);
      return;
    case "prune_bloomed": {
      const s = find(args.id);
      s.body = s.body.split("\n").filter((l) => !/^\s*[-*] \[[xX]\]/.test(l)).join("\n");
      store(seeds);
      return s;
    }
    case "prune_split":
      throw new Error("Pruning runs in the desktop app");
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

// A simplified copy of src-tauri/src/health.rs, for the browser preview only.
function mockGardenView(seeds: Seed[]): GardenViewData {
  const plants: Plant[] = [];
  const nudges: Nudge[] = [];
  for (const s of seeds.filter((x) => !x.composted && x.plot !== "harvests" && x.body.trim())) {
    const sp = sproutsOf(s);
    const open = sp.filter((x) => !x.done).length;
    const done = sp.length - open;
    const since = (Date.now() - new Date(s.updated).getTime()) / 86_400_000;
    const visit = VISITS[s.id] ? (Date.now() - new Date(VISITS[s.id]).getTime()) / 86_400_000 : since;
    const words = s.body.split(/\s+/).length;
    const stage: Stage = sp.length
      ? open === 0 ? "bloomed" : done / sp.length >= 0.5 ? "budding" : "sprouting"
      : words < 15 ? "seed" : words < 80 ? "seedling" : "growing";
    let condition: Condition = "thriving";
    let message = "";
    const name = `“${s.title || "Untitled seed"}”`;
    if (open && since > 60) {
      condition = "rotting";
      message = `${name} is starting to rot: ${open} sprouts untended for ${Math.round(since / 30)} months. Revive it, or pull it from the garden?`;
    } else if (open && since > 21) {
      condition = "wilting";
      message = `You haven't watered ${name} in a month. It's wilting with ${open} open sprouts. Should it get some sunlight, or be pulled from the garden?`;
    } else if (s.body.length > 6000) {
      condition = "overgrown";
      message = `${name} is overgrown (about ${words} words). Should it be pruned? I can split it into 3 seeds, one per section.`;
    } else if (stage === "bloomed" && since > 30) {
      condition = "gone-to-seed";
      message = `Everything in ${name} has bloomed. Compost it to keep the garden tidy?`;
    } else if (open && since > 7) {
      condition = "thirsty";
      message = `You haven't watered ${name} in ${Math.round(since)} days. It still has ${open} open sprout${open > 1 ? "s" : ""}. Give it some attention, or let it rest?`;
    }
    plants.push({
      id: s.id, title: s.title, plot: s.plot, bed: s.bed, stage, condition,
      sunlight: Math.max(0, 1 - visit / 14), water: Math.max(0, 1 - since / 21),
      open_sprouts: open, done_sprouts: done, overdue_sprouts: 0,
      days_since_edit: since, days_since_visit: visit, reasons: message ? [message] : [],
    });
    if (message && !SNOOZED.has(s.id)) {
      const actions: NudgeAction[] =
        condition === "overgrown" ? ["open", "prune-split", "snooze"]
        : condition === "gone-to-seed" ? ["compost", "snooze"]
        : condition === "thirsty" ? ["open", "snooze"]
        : ["open", "compost", "snooze"];
      nudges.push({ seed_id: s.id, condition, message, actions });
    }
  }
  const rank: Condition[] = ["rotting", "wilting", "overgrown", "thirsty", "gone-to-seed"];
  nudges.sort((a, b) => rank.indexOf(a.condition) - rank.indexOf(b.condition));
  return { plants, nudges };
}
