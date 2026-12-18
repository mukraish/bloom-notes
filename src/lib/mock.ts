// An in-memory stand-in for the Rust backend, used only when the UI runs in a
// plain browser (`npm run dev`). It keeps a small sample garden in
// localStorage so the editor, sidebar and panels can be developed and
// demoed without Tauri, Ollama or any accounts.

import type {
  Almanac,
  Bed,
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
    mk({ title: "Sayings around here", kept: true, pinned: true, color: "yellow", body: "- **Disagree and commit**: argue it out, then back the call\n- **Two-way door**: reversible, so decide fast\n- **Paper cuts**: small annoyances we fix in bulk on Fridays\n\n[#culture](theme:culture)" }),
    mk({ title: "Products I don't work on", kept: true, color: "blue", body: "- **Ledger**: billing for enterprise; owner [@Priya](person:priya)\n- **Beacon**: on-call paging, replaced PagerDuty in 2025\n- **Atlas**: internal data catalog\n\n[#company](theme:company)" }),
    mk({ title: "Useful links", kept: true, color: "teal", body: "https://www.youtube.com/watch?v=dQw4w9WgXcQ\n- [Expense policy](https://example.com/expenses)\n- [Leveling guide](https://example.com/levels)\n- [On-call runbook](https://example.com/runbook)" }),
    mk({ title: "Car registration", kept: true, color: "pink", remind: new Date().toISOString().slice(0, 10), body: "Renew by the 31st.\n- [ ] Smog check\n- [ ] Pay online\n\n[#personal](theme:personal)" }),
    mk({ title: "Gift ideas", kept: true, body: "- Mom: pottery class\n- Sam: the good hot sauce\n\n[#personal](theme:personal)" }),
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
    snippet: s.body.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/[#*>`\-[\]()]/g, "").slice(0, 120),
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
  strategy: "topics",
  auto_daily_report: false,
  auto_weekly_report: false,
  auto_summaries: true,
  models: { quick: "", organize: "", writing: "", ask: "" },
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
          plot = { slug: s.plot!, title: plotTitle(s.plot!), beds: [] };
          tree.plots.push(plot);
        }
        let bed = plot.beds.find((b) => b.slug === s.bed);
        if (!bed) {
          bed = {
            slug: s.bed!,
            title: bedTitle(plot.slug, s.bed!),
            plot: plot.slug,
            kind: (meta().beds?.[`${plot.slug}/${s.bed}`]?.kind as Bed["kind"]) ?? (plot.slug === "one-on-ones" ? "one-on-one" : "topic"),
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
    case "garden_view": {
      // only the work grows on the farm (see on_farm in app.rs)
      const v = mockGardenView(seeds);
      const ok = (id: string) => {
        const s = seeds.find((x) => x.id === id);
        if (!s) return true;
        if (s.priority === "high") return true;
        const kind = s.plot && s.bed ? meta().beds?.[`${s.plot}/${s.bed}`]?.kind : undefined;
        const marked = (m: string) => s.markers.some((x) => x === m || x.startsWith(`${m}-`));
        return !(marked("report") || marked("meeting") || marked("one-on-one") || /^\d{4}-\d{2}-\d{2}$/.test(s.title) || s.soil.event || kind === "one-on-one" || kind === "meeting");
      };
      const plants = v.plants.filter((p) => ok(p.id));
      return { ...v, plants, mulch: v.mulch.filter((p) => ok(p.id)), nudges: v.nudges.filter((n) => plants.some((p) => p.id === n.seed_id)), mulch_suggestions: v.mulch_suggestions.filter((id) => plants.some((p) => p.id === id)) };
    }
    case "record_active":
      return;
    case "garden_root":
      return "";
    case "save_attachment":
      throw new Error("The browser preview can't save files.");
    case "mcp_command":
      return "/Applications/Bloom Notes.app/Contents/MacOS/bloom-notes";
    case "ask_garden":
      throw new Error("The browser preview can't run the Gardener.");
    case "workflows":
      return { reports: [], last: {}, suggestions: [], recent: [] };
    case "write_report": {
      // A sample of what the real Gardener writes, so the preview shows the charts.
      const f = "```";
      const body = [
        "**In short:** The migration cutover date is set for Dec 19, and onboarding fixes shipped. Hiring is the open risk.",
        "",
        `${f}chart\nstats At a glance\nNotes: 14\nNew: 5\nMeetings: 4\nTo-dos done: 9\nOpen: 7\nOverdue: 2 !\nDecisions: 3\n${f}`,
        "",
        `${f}chart\ncolumns Notes written, by day\nFri 11: 1\nSat 12: 0\nSun 13: 0\nMon 14: 4\nTue 15: 3\nWed 16: 5\nThu 17: 1\n${f}`,
        "",
        `${f}chart\nsplit To-dos\nDone: 9\nOpen: 5\nOverdue: 2\n${f}`,
        "",
        `${f}chart\nbars Where the work went\nShipping: 6\nNext Up: 4\nPeople: 3\nParked: 1\n${f}`,
        "",
        "## Highlights",
        "- Cutover moved to Dec 19 after the dry run passed",
        "- Onboarding screens shipped; first-week survey goes out Monday",
        "",
        "## Blockers & risks",
        "- Two backend reqs still unfilled; Q1 plan depends on them",
        "",
        `${f}chart\ntable Decisions\nDecision | From | Date\nCut over region by region | Migration plan | 2026-12-16\nNew on-call rotation from January | Team structure | 2026-12-15\n${f}`,
        "",
        `${f}chart\ntable Open to-dos\nTo-do | From | Due\nDraft Q1 headcount ask | Sarah 1:1 | 2026-12-15 !\nShare runbook with Sarah | Migration plan | 2026-12-19\nBook vendor renewal call | Vendors | \n${f}`,
        "",
        "_Written by the Gardener from 14 notes about everything._",
      ].join("\n");
      const r: Seed = { id: id(), title: "Weekly summary · Dec 17, 2026", created: now(), updated: now(), plot: "harvests", bed: null, markers: ["report", "report-weekly"], soil: emptySoil(), vines: [], suggested_sprouts: [], tended: now(), composted: false, path: "", body };
      store([r, ...seeds]);
      return r;
    }
    case "note_tool":
      throw new Error("The browser preview can't run the Gardener.");
    case "today":
      return { due: [], reminders: [], focus: [], rediscover: null, thorns: [], threads: [], practice: practiceDue().slice(0, 2) };
    case "practice":
      return { due: practiceDue(), notes: seeds.filter((s) => s.practice && !s.composted).map((s) => ({ seed_id: s.id, title: s.title, cards: practicePoints(s.body).length, due: practicePoints(s.body).length, retired: 0, progress: 0 })) };
    case "templates":
      return meta().templates ?? [];
    case "keep_board": {
      const kept = seeds.filter((s) => (s.kept || s.practice) && !s.composted);
      const today = new Date().toISOString().slice(0, 10);
      const cards = kept
        .map((s) => ({
          id: s.id,
          title: s.title,
          body: s.body,
          color: s.color ?? null,
          pinned: Boolean(s.pinned),
          kept: Boolean(s.kept),
          practice: Boolean(s.practice),
          practice_due: s.practice ? practicePoints(s.body).length : 0,
          remind: s.remind ?? null,
          todos_open: (s.body.match(/- \[ \]/g) ?? []).length,
          todos_done: (s.body.match(/- \[x\]/gi) ?? []).length,
          labels: [...s.body.matchAll(/theme:([a-z0-9-]+)/g)].map((m) => m[1]),
          place: s.bed,
          updated: s.updated,
        }))
        .sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.updated.localeCompare(a.updated));
      const labels = new Map<string, number>();
      cards.forEach((c) => c.labels.forEach((l) => labels.set(l, (labels.get(l) ?? 0) + 1)));
      const review = [
        ...kept.filter((s) => s.remind && s.remind <= today).map((s) => ({ id: s.id, title: s.title, why: "Reminder for today", kind: "remind" })),
        ...cards.filter((c) => c.practice_due).map((c) => ({ id: c.id, title: c.title, why: `${c.practice_due} points to practice`, kind: "practice" })),
      ];
      return { cards, labels: [...labels.entries()], review };
    }
    case "link_preview": {
      const yt = /(?:v=|youtu\.be\/|shorts\/)([A-Za-z0-9_-]{11})/.exec(args.url);
      const site = new URL(args.url).hostname.replace(/^www\./, "");
      return yt
        ? { url: args.url, kind: "video", title: "A sample video", description: "Some channel", image: null, site: "YouTube" }
        : { url: args.url, kind: "page", title: `A page on ${site}`, description: "The page's own description of itself, as a preview.", image: null, site };
    }
    case "keep_add": {
      const s: Seed = { id: id(), title: args.title, created: now(), updated: now(), plot: null, bed: null, markers: [], soil: emptySoil(), vines: [], suggested_sprouts: [], tended: null, composted: false, path: "", body: args.body, kept: true, color: args.color ?? null };
      store([s, ...seeds]);
      return s;
    }
    case "keep_set": {
      const p = args.patch;
      let out: Seed | undefined;
      store(
        seeds.map((s) => {
          if (s.id !== args.id) return s;
          out = {
            ...s,
            ...(p.kept !== undefined ? { kept: p.kept, pinned: p.kept ? s.pinned : false } : {}),
            ...(p.pinned !== undefined ? { pinned: p.pinned, kept: p.pinned || s.kept } : {}),
            ...(p.color !== undefined ? { color: p.color || null } : {}),
            ...(p.remind !== undefined ? { remind: p.remind || null } : {}),
            ...(p.practice !== undefined ? { practice: p.practice } : {}),
          };
          return out;
        }),
      );
      return out;
    }
    case "practice_cards": {
      const s = seeds.find((x) => x.id === args.seedId)!;
      return practicePoints(s.body).map((text, i, all) => ({ key: `${s.id}:${i}`, seed_id: s.id, seed_title: s.title, text, n: i + 1, of: all.length, streak: 0, due: "", new: true }));
    }
    case "practice_review":
      return "";
    case "thorns":
      return [];
    case "farmers":
      return { people: [], merges: [] };
    case "find_farmers":
      return [];
    case "themes":
      return [];
    case "farmer":
    case "theme":
      throw new Error("The browser preview doesn't track people or themes.");
    case "save_farmer":
    case "merge_farmers":
    case "distinct_farmers":
    case "remove_farmer":
      return;
    case "strategies":
      return (["topics", "para", "gfd", "zettelkasten"] as const).map((key) => ({
        key, name: key === "para" ? "PARA" : key === "gfd" ? "GFD" : key[0].toUpperCase() + key.slice(1), emoji: key === "gfd" ? "🚜" : "🗂️",
        tagline: "Browser preview: the app has the full guide.", best_for: "Previewing.", tutorial: "### The idea\nPreview only.\n\n### The habit\n- Weekly review.",
        buckets: [{ slug: "topics", title: "Topics", description: "Every subject." }], review_focus: "loose threads",
        tips: ["Preview tip: write first, sort later."], templates: [{ name: "Meeting", icon: "🗓️", body: "**Notes**\n- \n\n**Action items**\n- [ ] " }],
      }));
    case "ollama_models":
      return [
        { name: "llama3.2:3b", size_gb: 2, parameters: "3.2B", family: "llama", embedding: false, thinking: false, loaded: false },
        { name: "qwen3.5:9b", size_gb: 7.6, parameters: "9.7B", family: "qwen3_5", embedding: false, thinking: true, loaded: true },
        { name: "nomic-embed-text:latest", size_gb: 0.3, parameters: "137M", family: "nomic-bert", embedding: true, thinking: false, loaded: false },
      ];
    case "field_info": {
      const view = mockGardenView(seeds);
      const nursery = args.plot === "nursery";
      const plants = view.plants.filter((p) => (nursery ? !p.bed : p.plot === args.plot && p.bed));
      const m = meta().plots?.[args.plot];
      const bodies = plants.map((p) => seeds.find((s) => s.id === p.id)?.body ?? "");
      const beds = [...new Set(plants.map((p) => p.bed ?? "seedbed"))].map((b) => ({ key: `${args.plot}/${b}`, title: bedTitle(args.plot, b), notes: plants.filter((p) => (p.bed ?? "seedbed") === b).length, open_sprouts: plants.filter((p) => (p.bed ?? "seedbed") === b).reduce((n, p) => n + p.open_sprouts, 0), needs_you: 0 }));
      const note = (p: (typeof plants)[number]) => ({ id: p.id, title: p.title, bed: p.bed ? bedTitle(args.plot, p.bed) : "Seedbed", updated: seeds.find((s) => s.id === p.id)?.updated ?? now(), condition: p.condition });
      const todos = plants.flatMap((p) => p.open_items.map((o) => ({ seed_id: p.id, seed_title: p.title, text: o.text, due: o.due ?? null, overdue: o.overdue })));
      const others = mockGardenView(seeds).plants.filter((p) => p.plot && p.plot !== args.plot && p.plot !== "harvests");
      const people = new Set(bodies.flatMap((b) => [...b.matchAll(/\[@([^\]]+)\]\(person:/g)].map((x) => x[1])));
      const ties = count(others.filter((o) => [...(seeds.find((s) => s.id === o.id)?.body ?? "").matchAll(/\[@([^\]]+)\]\(person:/g)].some((x) => people.has(x[1]))).map((o) => o.plot!))
        .slice(0, 4)
        .map(([key, roots]) => ({ key, title: plotTitle(key), roots }));
      return {
        key: args.plot, title: nursery ? "Nursery" : plotTitle(args.plot), purpose: m?.description ?? "", beds,
        notes: plants.length, open_sprouts: todos.length, overdue_sprouts: todos.filter((t) => t.overdue).length, high_priority: plants.filter((p) => seeds.find((s) => s.id === p.id)?.priority === "high").length,
        health: count(plants.map((p) => p.condition)), needs_you: plants.filter((p) => p.open_items.some((o) => o.overdue)).slice(0, 4).map(note),
        recent: [...plants].map(note).sort((a, b) => b.updated.localeCompare(a.updated)).slice(0, 6),
        todos: todos.sort((a, b) => Number(b.overdue) - Number(a.overdue) || (a.due ?? "9").localeCompare(b.due ?? "9")).slice(0, 8),
        people: count(bodies.flatMap((b) => [...b.matchAll(/\[@([^\]]+)\]\(person:/g)].map((x) => x[1]))).slice(0, 8),
        themes: count(bodies.flatMap((b) => [...b.matchAll(/\]\(theme:([^)]+)\)/g)].map((x) => x[1]))).slice(0, 6),
        tickets: [...new Set(bodies.flatMap((b) => [...b.matchAll(/\(jira:([A-Z]+-\d+)\)/g)].map((x) => x[1])))].slice(0, 10),
        meetings: [], ties,
        weekly: [1, 2, 1, 3, 2, 4, 3, plants.length],
        summary: { key: args.plot, title: "", text: m?.summary ?? `**In short:** ${plants.length} notes here.`, generated: now(), stale: false, seeds: plants.length, open_sprouts: 0, overdue_sprouts: 0, usage: { visits_7d: 0, visits_30d: 0, visits_all: 0, searches_7d: 0, searches_all: 0, active_mins_7d: 0, active_mins_all: 0 } },
      };
    }
    case "note_titles":
      return seeds
        .filter((s) => !s.composted && s.title)
        .sort((a, b) => b.updated.localeCompare(a.updated))
        .map((s) => ({ id: s.id, title: s.title, place: s.bed?.replace(/-/g, " ") ?? "Seedbed", updated: s.updated }));
    case "backlinks": {
      const me = find(args.id);
      const t = me.title.toLowerCase();
      const others = seeds.filter((s) => s.id !== me.id && !s.composted);
      const line = (s: Seed, f: (l: string) => boolean) => (s.body.split("\n").find(f) ?? "").replace(/[#*>\-]/g, "").trim();
      const links = (b: string) => [...b.matchAll(/\[\[([^\]|#]+)/g)].map((m) => m[1].trim());
      return {
        linked: others.filter((s) => links(s.body).some((l) => l.toLowerCase() === t)).map((s) => ({ id: s.id, title: s.title, snippet: line(s, (l) => l.toLowerCase().includes("[[" + t)) })),
        unlinked: t.length < 5 ? [] : others.filter((s) => !links(s.body).some((l) => l.toLowerCase() === t) && s.body.toLowerCase().includes(t)).map((s) => ({ id: s.id, title: s.title, snippet: line(s, (l) => l.toLowerCase().includes(t)) })),
        outgoing: links(me.body).map((l) => ({ title: l, id: others.find((s) => s.title.toLowerCase() === l.toLowerCase())?.id ?? null })),
        same_title: others.filter((s) => s.title.toLowerCase() === t && t).map((s) => ({ id: s.id, title: s.title, snippet: s.body.slice(0, 80) })),
      };
    }
    case "link_mention": {
      const to = find(args.to);
      const s = find(args.from);
      const i = s.body.toLowerCase().indexOf(to.title.toLowerCase());
      if (i >= 0) s.body = s.body.slice(0, i) + `[[${to.title}]]` + s.body.slice(i + to.title.length);
      store(seeds);
      return s;
    }
    case "open_titled":
    case "daily_note": {
      const title = cmd === "daily_note" ? new Date().toISOString().slice(0, 10) : String(args.title);
      const have = seeds.find((s) => !s.composted && s.title.toLowerCase() === title.toLowerCase());
      if (have) return have;
      const s = { ...seeds[0], id: id(), title, title_from: "you", created: now(), updated: now(), plot: null, bed: null, markers: [], body: "", sprouts: [], vines: [], suggested_sprouts: [] } as unknown as Seed;
      seeds.unshift(s);
      store(seeds);
      return s;
    }
    case "test_model":
      return { seconds: 1.9, load_seconds: 0, answer: "Token migration" };
    case "label_plants":
    case "save_connection":
      return null;
    case "connection_info": {
      const [a, b] = [seeds.find((s) => s.id === args?.a), seeds.find((s) => s.id === args?.b)];
      return { a: summary(a!), b: summary(b!), score: 0.7, shared: ["They read 70% alike"], saved: null, kinds: ["related", "depends on", "blocks", "part of"] };
    }
    case "start_organize":
      throw new Error("Organizing needs the Gardener, which the browser preview doesn't have.");
    case "organize_status":
      return { state: "idle", step: "", done: 0, total: 0, moves_so_far: 0, model: "", strategy: "", elapsed_secs: 0, log: [] };
    case "cancel_organize":
    case "discard_organize":
      return null;
    case "apply_organize":
      return 0;
    case "loose_threads":
      return seeds.filter((s) => !s.composted && /idea|f\/u|follow up|\?/i.test(s.body)).slice(0, 4).map((s, i) => ({
        key: `${s.id}:${i}`, seed_id: s.id, seed_title: s.title, plot: s.plot, bed: s.bed, kind: "idea", text: s.body.split("\n").find((l) => /idea|f\/u|follow up|\?/i.test(l))?.replace(/^[-*\s[\]]+/, "") ?? "",
        line: 0, quiet_days: 12, reason: "An idea that never got a ticket or a to-do. Quiet for 12 days.", score: 1,
      }));
    case "resolve_thread":
      return;
    case "bed_summary":
    case "summarize_bed": {
      const inBed = seeds.filter((s) => !s.composted && (args.key === "seedbed" ? !s.bed : `${s.plot}/${s.bed}` === args.key));
      const zero = { visits_7d: 0, visits_30d: 0, visits_all: 0, searches_7d: 0, searches_all: 0, active_mins_7d: 0, active_mins_all: 0 };
      return {
        key: args.key, title: args.key === "seedbed" ? "Seedbed" : args.key.split("/")[1].replace(/-/g, " "),
        text: `**In short:** ${inBed.length} seeds here.\n\n**What's here**\n${inBed.map((s) => `- ${s.title || "Untitled seed"}`).join("\n")}`,
        generated: now(), stale: false, seeds: inBed.length, open_sprouts: 0, overdue_sprouts: 0, usage: zero,
      };
    }
    case "insights": {
      const view = mockGardenView(seeds);
      const zero = { visits_7d: 0, visits_30d: 0, visits_all: 0, searches_7d: 0, searches_all: 0, active_mins_7d: 0, active_mins_all: 0 };
      const days = Array.from({ length: 14 }, (_, i) => ({ day: daysAgo(13 - i).slice(0, 10), visits: (i * 7) % 5, searches: (i * 3) % 4, active_mins: (i * 11) % 30 }));
      return {
        totals: zero, days, beds: [], suggestions: [],
        seeds: view.plants.map((p) => ({ id: p.id, title: p.title, plot: p.plot, bed: p.bed, usage: p.usage, open_sprouts: p.open_sprouts, overdue_sprouts: p.overdue_sprouts, connections: p.connections, days_since_edit: p.days_since_edit, weight: p.connections + p.open_sprouts * 0.5, attention: 0 })),
      };
    }
    case "merge_beds":
      return 0;
    case "get_scratchpad":
      return localStorage.getItem("bloom-mock-scratchpad") ?? "";
    case "save_scratchpad":
      localStorage.setItem("bloom-mock-scratchpad", args.text);
      return;
    case "suggest_routes":
      if (meta().routes) return meta().routes;
      return (args.text as string).split(/\n\s*\n/).map((c) => c.trim()).filter(Boolean).map((chunk) => ({
        chunk, formatted: chunk, action: "new", title: chunk.split("\n")[0].slice(0, 40), new_bed: false, reason: "The browser preview can't ask the Gardener.", candidates: [],
      }));
    case "apply_routes": {
      // plant each piece: onto the end of a note, or as a new note in a bed
      const out: Seed[] = [];
      let pad = localStorage.getItem("bloom-mock-scratchpad") ?? "";
      for (const r of args.routes as { chunk: string; formatted: string; action: string; seed_id?: string; title: string; plot?: string; bed?: string; parts?: string[] }[]) {
        if (r.action === "append" && r.seed_id) {
          const s = find(r.seed_id);
          s.body = `${s.body.trimEnd()}\n\n**From the scratchpad**\n\n${r.formatted.trim()}\n`;
          s.updated = now();
          out.push(s);
        } else {
          const s: Seed = { id: id(), title: r.title, created: now(), updated: now(), plot: r.plot ?? null, bed: r.bed ?? null, markers: [], soil: emptySoil(), vines: [], suggested_sprouts: [], tended: now(), composted: false, path: "", body: r.formatted };
          seeds.unshift(s);
          out.push(s);
        }
        for (const part of r.parts ?? [r.chunk]) pad = pad.replace(part, "");
      }
      store(seeds);
      localStorage.setItem("bloom-mock-scratchpad", pad.replace(/\n{3,}/g, "\n\n").trim());
      return out;
    }
    case "mulch_seeds":
      for (const sid of args.ids as string[]) find(sid).mulched = args.mulched;
      store(seeds);
      return;
    case "graft_seed": {
      const from = find(args.from);
      const into = find(args.into);
      into.body = `${into.body.trimEnd()}\n\n## ${from.title || "Grafted"}\n\n${from.body.trim()}\n`;
      from.composted = true;
      store(seeds);
      return into;
    }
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

/** Optional preview data: bed and field names, canned Gardener answers and
 *  templates, set in localStorage (used to record demos). */
interface MockMeta {
  plots?: Record<string, { title: string; description?: string; summary?: string }>;
  beds?: Record<string, { title: string; kind?: string; description?: string }>;
  routes?: unknown[];
  templates?: { name: string; icon: string; body: string }[];
}
function meta(): MockMeta {
  try {
    return JSON.parse(localStorage.getItem("bloom-mock-meta") ?? "{}");
  } catch {
    return {};
  }
}
const plotTitle = (slug: string) => meta().plots?.[slug]?.title ?? titleize(slug);
const bedTitle = (plot: string, bed: string) => meta().beds?.[`${plot}/${bed}`]?.title ?? BEDS.find((b) => b.slug === bed)?.title ?? titleize(bed);
const count = <T,>(xs: T[]) => [...xs.reduce((m, x) => m.set(x, (m.get(x) ?? 0) + 1), new Map<T, number>()).entries()].sort((a, b) => b[1] - a[1]);

function titleize(slug: string) {
  return slug.replace(/-/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

// A simplified copy of src-tauri/src/health.rs, for the browser preview only.
function mockGardenView(seeds: Seed[]): GardenViewData {
  const plants: Plant[] = [];
  const nudges: Nudge[] = [];
  const who = (b: string) => new Set([...b.matchAll(/\[@([^\]]+)\]\(person:/g)].map((m) => m[1]));
  // cuttings with no bed live on their own board, not on the farm
  for (const s of seeds.filter((x) => !x.composted && x.plot !== "harvests" && x.body.trim() && !(x.kept && !x.bed))) {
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
      label: (s.title || "Note").replace(/^(1:1 with |random idea: |weekly )/i, "").split(/[\s:·/+-]+/).filter((w) => w.length > 2).slice(0, 2).join(" ") || "Note",
      sunlight: Math.max(0, 1 - visit / 14), water: Math.max(0, 1 - since / 21),
      open_sprouts: open, done_sprouts: done, overdue_sprouts: 0,
      days_since_edit: since, days_since_visit: visit, reasons: message ? [message] : [],
      ...(() => {
        // The preview has no embeddings: same bed or two people in common
        // counts as reading alike; the 3 closest, as in the app. [[Links]] always.
        const mine = who(s.body);
        const live = seeds.filter((o) => o.id !== s.id && !o.composted && o.plot !== "harvests" && !(o.kept && !o.bed));
        const near = live
          .map((o) => ({ o, score: (o.bed && o.bed === s.bed ? 0.5 : 0) + [...who(o.body)].filter((p) => mine.has(p)).length * 0.15 }))
          .filter((x) => x.score >= 0.5)
          .sort((a, b) => b.score - a.score)
          .slice(0, 3)
          .map(({ o, score }) => ({ id: o.id, title: o.title, score: Math.min(1, score), manual: false }));
        const wiki = [...s.body.matchAll(/\[\[([^\]|#]+)/g)].map((m) => live.find((o) => o.title.toLowerCase() === m[1].trim().toLowerCase())).filter((o): o is Seed => Boolean(o));
        const links = [...near.filter((n) => !wiki.some((w) => w.id === n.id)), ...wiki.map((o) => ({ id: o.id, title: o.title, score: 1, manual: true, kind: "links to" }))];
        const tickets = [...new Set([...s.soil.jira, ...[...s.body.matchAll(/\(jira:([A-Z0-9]+-\d+)\)/g)].map((m) => m[1])])];
        const connections = links.length + tickets.length + (s.soil.event ? 1 : 0);
        return {
          connections,
          form: connections >= 5 ? "tree" as const : connections >= 2 ? "flower" as const : "fruit" as const,
          links, tickets, meeting: s.soil.event?.title ?? null,
          open_items: sp.filter((x) => !x.done).map((x) => ({ text: x.text, due: x.due, overdue: false })),
          summary: `Connected to ${connections} things. ${done} of ${sp.length} sprouts done.`,
          next_step: message || "Growing well. Nothing needs you here.",
          importance: connections + open * 0.5 + Math.max(0, 1 - since / 21) * 4,
          usage: { visits_7d: VISITS[s.id] ? 1 : 0, visits_30d: VISITS[s.id] ? 1 : 0, visits_all: VISITS[s.id] ? 1 : 0, searches_7d: 0, searches_all: 0, active_mins_7d: 0, active_mins_all: 0 },
        };
      })(),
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
  const mulch = plants.filter((p) => seeds.find((s) => s.id === p.id)?.mulched);
  const active = plants.filter((p) => !mulch.includes(p));
  const capacity = Math.max(12, new Set(active.map((p) => `${p.plot}/${p.bed}`)).size * 6);
  const mulch_suggestions = [...active].filter((p) => p.overdue_sprouts === 0).sort((a, b) => a.importance - b.importance).slice(0, Math.max(0, active.length - capacity)).map((p) => p.id);
  return { plants: active, nudges: nudges.filter((n) => active.some((p) => p.id === n.seed_id)), mulch, capacity, mulch_suggestions };
}

/** The preview's take on practice points: top-level list items. */
function practicePoints(body: string): string[] {
  const items = body.split("\n").map((l) => /^\s?(?:[-*+]|\d+[.)])\s+(?!\[[ x]\])(.*)$/.exec(l)?.[1]).filter((x): x is string => Boolean(x));
  return (items.length ? items : [body.trim()]).map((t) => t.replace(/^\d+[.)]\s+/, ""));
}

function practiceDue(seeds: Seed[] = load()) {
  return seeds
    .filter((s) => s.practice && !s.composted)
    .flatMap((s) => practicePoints(s.body).map((text, i, all) => ({ key: `${s.id}:${i}`, seed_id: s.id, seed_title: s.title, text, n: i + 1, of: all.length, streak: 0, due: "", new: true })));
}
