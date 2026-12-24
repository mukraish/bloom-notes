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

const MOCK_PEOPLE = [
  { farmer: { id: "dana-whitfield", name: "Dana Whitfield", handles: { email: "dana@example.com" }, role: "Manager", department: "Data Infrastructure", duties: "Platform budget and vendor contracts", ask_about: ["Astronomer renewal"] }, notes: 12, meetings: 4, open_todos: 2, last_seen: new Date().toISOString() },
  { farmer: { id: "raj-malhotra", name: "Raj Malhotra", handles: { slack: "@raj" }, role: "Manager", department: "Data Ingestion", manager: "Dana Whitfield", products: ["Kafka ingestion", "Connectors"] }, notes: 8, meetings: 3, open_todos: 1, last_seen: new Date().toISOString() },
];
const MOCK_HEARD = [
  { id: 1, kind: "todo", text: "Send Dana the updated cost forecast", who: "me", due: "2026-12-21", state: "new" },
  { id: 2, kind: "todo", text: "Resize the transform warehouse", who: "Raj", due: null, state: "new" },
  { id: 3, kind: "decision", text: "Freeze deploys Dec 21 to Jan 4", who: "", due: null, state: "new" },
  { id: 4, kind: "question", text: "Who covers on call during the freeze?", who: "", due: null, state: "new" },
];

const now = () => new Date().toISOString();
const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString();
const id = () => Math.random().toString(36).slice(2, 12);

function emptySoil(): Seed["soil"] {
  return { event: null, jira: [], confluence: [], people: [] };
}

const auto = (id: string, group: string, icon: string, name: string, blurb: string, when: string, setting: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({
  id, group, icon, name, blurb, when, custom: false, can_run: when !== "live", last_run: null as string | null,
  setting: { on: true, at: "", days: [1, 2, 3, 4, 5], every: 0, weekday: 0, monthday: 0, amount: 0, ...setting }, ...extra,
});
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let mockAutos: any[] = [
  auto("tend", "garden", "🧑‍🌾", "Tend new notes", "Sort, name and tag notes you've written, and suggest to-dos and links.", "every", { every: 15 }, { last_run: new Date(Date.now() - 6 * 60_000).toISOString() }),
  auto("summaries", "garden", "🌿", "Refresh summaries", "Rewrite every out-of-date field and bed summary.", "daily", { at: "06:00", days: [1, 2, 3, 4, 5, 6, 7] }),
  auto("sync", "garden", "☁️", "Back up to GitHub", "Commit and push your garden to your backup repository.", "every", { every: 30 }, { needs: "Set a GitHub backup in Settings first." }),
  auto("mulch", "garden", "🍂", "Rest quiet notes", "Put notes you haven't touched in a while under mulch.", "weekly", { on: false, weekday: 7, at: "08:00", amount: 60 }, { amount_label: "days untouched" }),
  auto("tidy", "garden", "🧹", "Compost empty notes", "Move notes left empty for a day to compost.", "daily", { on: false, at: "07:00", days: [1, 2, 3, 4, 5, 6, 7] }),
  auto("morning_brief", "day", "☀️", "Morning brief", "Yesterday, this week, today's meetings, focus and what's due.", "learned", {}),
  auto("wrapup", "day", "🌇", "End-of-day wrap-up", "What you did, filled in for you; add what's missing and tomorrow's focus.", "learned", { at: "17:30" }),
  auto("meeting_prep", "day", "📋", "Meeting prep", "Before a meeting: your last notes with those people and what's still open.", "live", { amount: 10 }, { amount_label: "minutes before" }),
  auto("meeting_nudge", "day", "📝", "After-meeting nudge", "When a meeting ends with no notes, a nudge to jot it down.", "live", {}),
  auto("reminders", "day", "🔔", "Note reminders", "The reminders you set on notes, when they come due.", "live", {}),
  auto("garden_nudge", "nudges", "🌱", "Tending nudge", "The note that most needs you.", "daily", { at: "09:00" }),
  auto("practice", "nudges", "🔁", "Practice", "A point from your practice notes.", "daily", { at: "09:00" }),
  auto("threads", "nudges", "🔦", "Loose threads", "Something talked about but never turned into a to-do.", "daily", { at: "09:00" }),
  auto("overdue", "nudges", "⏰", "Overdue to-dos", "A count of overdue to-dos, with the oldest first.", "daily", { on: false, at: "10:00" }),
  auto("week_ahead", "nudges", "🔭", "Week ahead", "Monday: what's due this week.", "weekly", { on: false, weekday: 1, at: "08:30" }),
  auto("daily_report", "reports", "🌇", "Daily report · everything", "The Gardener writes up the day.", "daily", { on: false, at: "17:00" }),
  auto("weekly_report", "reports", "🗓️", "Weekly summary · everything", "The week's progress, decisions and what's next.", "weekly", { weekday: 5, at: "15:00" }),
  auto("value_report", "reports", "💰", "Value & savings · everything", "Each month: the value you delivered.", "monthly", { on: false, monthday: 1, at: "09:00" }),
  { ...auto("report-x", "reports", "🚦", "Status report · Platform migration", "For your manager or stakeholders.", "weekly", { report: "status", scope: { kind: "bed", id: "work/platform-migration" }, when: "weekly", weekday: 5, at: "14:00" }), custom: true },
];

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
    private: Boolean(s.private),
  };
}

function sproutsOf(s: Seed): Sprout[] {
  return s.body.split("\n").flatMap((line, i) => {
    const m = line.match(/^\s*[-*] \[( |x|X)\] (.*)$/);
    return m
      ? [{ seed_id: s.id, seed_title: s.title, bed: s.bed, line: i, text: m[2], done: m[1] !== " ", done_on: m[1] !== " " ? s.updated.slice(0, 10) : null }]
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
  chat_model: "qwen3.5:9b",
  embed_model: "nomic-embed-text",
  tend_every_minutes: 10,
  auto_tend: true,
  github_remote: "",
  encrypt_private: true,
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
        return !(marked("report") || marked("meeting") || marked("one-on-one") || /^\d{4}-\d{2}-\d{2}$/.test(s.title) || s.soil.event || (s.markers.includes("obsidian") && !s.bed) || kind === "one-on-one" || kind === "meeting");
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
    case "image_seen":
      return null;
    case "see_image":
    case "correct_image":
      return {
        text: String(args.text ?? "Q1 Roadmap\n• GovCloud: Illuminate migration\n• Omni replaces Quicksight"),
        description: String(args.description ?? "A slide titled Q1 Roadmap listing three projects."),
        why_not: "",
        model: "qwen3.5:9b",
        read_at: new Date().toISOString(),
        edited: args.text !== undefined,
      };
    case "mcp_command":
      return "/Applications/Bloom Notes.app/Contents/MacOS/bloom-notes";
    case "discard_if_empty": {
      const all = load();
      const s = all.find((x) => x.id === args.id);
      if (!s || s.title.trim() || s.body.trim()) return false;
      store(all.filter((x) => x.id !== args.id));
      return true;
    }
    case "set_draft": {
      const all = load();
      const s = all.find((x) => x.id === args.id)!;
      s.markers = (s.markers ?? []).filter((m: string) => m !== "draft").concat(args.draft ? ["draft"] : []);
      store(all);
      return s;
    }
    case "suggest_fill":
      // A canned suggestion, so the preview shows how they look.
      return ((args.blanks as { label: string }[]) ?? []).slice(0, 2).map((b) => ({ label: b.label, value: "Sample suggestion" }));
    case "converse": {
      // Conversations live in localStorage in the preview, like the real files.
      const all: Record<string, any> = JSON.parse(localStorage.getItem("bloom-mock-convos") ?? "{}");
      const now = new Date().toISOString();
      const about = (args.about as any) ?? { kind: "all" };
      const c = args.id
        ? all[String(args.id)]
        : {
            id: `c${Date.now()}`,
            title: String(args.question).replace(/\?$/, "").slice(0, 70),
            about,
            about_label: about.kind === "note" ? (load().find((x) => x.id === about.id)?.title ?? "a note") : about.kind === "all" ? "all my notes" : String(about.id),
            created: now,
            updated: now,
            pinned: false,
            turns: [],
          };
      const sources = (about.kind === "note" ? load().filter((x) => x.id === about.id) : []).concat(load().filter((x) => !x.composted).slice(0, 2)).slice(0, 3).map((x) => ({ id: x.id, title: x.title, bed: x.bed, updated: x.updated }));
      c.turns.push({ role: "you", text: args.question, at: now });
      c.turns.push({
        role: "gardener",
        at: now,
        sources,
        text: `**Sample answer** (the browser preview can't run the Gardener).\n\n### What the notes say\n- Snowflake credits rose every month this year [1]\n- Two incidents came from upstream schema changes [2]\n\n### Likely friction next year\n- I'd guess the **March renewal** will be tight unless spend drops [1]\n- Ingestion on-call is still two people [3]`,
      });
      c.updated = now;
      all[c.id] = c;
      localStorage.setItem("bloom-mock-convos", JSON.stringify(all));
      return c;
    }
    case "conversations": {
      const all: any[] = Object.values(JSON.parse(localStorage.getItem("bloom-mock-convos") ?? "{}"));
      return all
        .filter((c) => !args.note || (c.about.kind === "note" && c.about.id === args.note))
        .sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.updated.localeCompare(a.updated))
        .map((c) => ({ ...c, turns: c.turns.length, last: c.turns[c.turns.length - 1]?.text.replace(/[#*]/g, "").slice(0, 120) ?? "" }));
    }
    case "conversation":
      return JSON.parse(localStorage.getItem("bloom-mock-convos") ?? "{}")[String(args.id)];
    case "update_conversation": {
      const all = JSON.parse(localStorage.getItem("bloom-mock-convos") ?? "{}");
      const c = all[String(args.id)];
      if (args.title) c.title = args.title;
      if (args.pinned != null) c.pinned = args.pinned;
      localStorage.setItem("bloom-mock-convos", JSON.stringify(all));
      return c;
    }
    case "delete_conversation": {
      const all = JSON.parse(localStorage.getItem("bloom-mock-convos") ?? "{}");
      delete all[String(args.id)];
      localStorage.setItem("bloom-mock-convos", JSON.stringify(all));
      return null;
    }
    case "ask_garden": {
      // A canned answer, so the preview shows how answers are formatted.
      const sources = load().filter((x) => !x.composted).slice(0, 2).map(summary);
      return {
        answer: `**Sample answer** (the browser preview can't run the Gardener).\n\nThe renewal is due in **March** [1]. Open questions:\n\n- Who signs off on the budget?\n- Do we move to *annual* billing? [2]`,
        sources,
      };
    }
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
    case "note_tool": {
      if (args.tool === "talking" || args.tool === "followups") {
        const follow = "## Follow up\n- [ ] Send Sarah the leveling doc _(overdue since 2026-12-10)_ · from [[Sarah / Me 1:1 · Dec 10]]\n- [ ] Should we move the offsite to February? _(asked Dec 10 and not answered since)_ · from [[Sarah / Me 1:1 · Dec 10]]";
        const talk = "## Talking points with Dana\n- Share that the warehouse monitors shipped _(finished since you last met)_\n- How is the senior hiring loop going? _(two candidates in the loop last time)_\n- PLAT-1234 is still blocked on auth: what does she need? _(came up twice)_\n- Her move to the weekly on-call rotation _(she asked last time)_\n\n";
        return { title: args.tool === "talking" ? "Talking points with Dana" : "Follow-ups with Dana", markdown: args.tool === "talking" ? talk + follow : follow, insertable: true, questions: [] };
      }
      if (args.tool === "questions") {
        const qs = [
          { field: "detail", label: "Rollback plan", question: "What happens if the cutover fails?", kind: "text", suggestion: "" },
          { field: "detail", label: "Budget", question: "How much is set aside for this?", kind: "text", suggestion: "" },
          { field: "detail", label: "Who signs off", question: "Who approves the final plan?", kind: "text", suggestion: "" },
        ];
        return { title: "Questions to fill in", markdown: qs.map((q) => `- [ ] ${q.question}`).join("\n"), insertable: true, questions: qs };
      }
      if (args.tool !== "gaps") throw new Error("The browser preview can't run the Gardener.");
      // A canned "What's missing", so the questions can be tried in the preview.
      const body = find(args.seedId ?? args.seed_id ?? args.id)?.body ?? "";
      const qs = [
        { field: "owner", label: "Owner", question: "Who owns this?", kind: "person", suggestion: (/\[@([^\]]+)\]\(person:/.exec(body) ?? [])[1] ?? "" },
        { field: "due", label: "Due", question: "When is it due?", kind: "date", suggestion: "" },
        { field: "next_step", label: "Next step", question: "What happens next?", kind: "todo", suggestion: "" },
        { field: "success", label: "Success measure", question: "How will you know it worked?", kind: "text", suggestion: "" },
        { field: "risks", label: "Risks", question: "What could go wrong?", kind: "text", suggestion: "" },
      ].filter((q) => !new RegExp(`\\*\\*${q.label}:?\\*\\*`, "i").test(body));
      return { title: "What's missing", markdown: qs.map((q) => `- **${q.label}:** ?`).join("\n"), insertable: false, questions: qs };
    }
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
    case "scan_people":
      return {
        added: [
          { id: "priya-shah", name: "Priya Shah", notes: 7 },
          { id: "tom-becker", name: "Tom Becker", notes: 4 },
          { id: "holland-park", name: "Holland Park", notes: 1 },
        ],
        known: 1,
        notes: 9,
        references: 14,
        unsure: [
          { name: "Sam", line: "", shared: true },
          { name: "Marlow", line: "Waiting on Marlow for the quote", shared: false },
        ],
      };
    case "check_updates":
      return null;
    case "topic_areas":
      return [["topics", "Topics"]];
    case "clear_sensitive":
      return null;
    case "undo_people_scan":
      return 14;
    case "not_a_person":
      return null;
    case "set_private": {
      const s = find(args.id);
      s.private = args.on;
      store(seeds);
      return s;
    }
    case "looks_sensitive": {
      const s = find(args.id);
      return !s.private && /salary|password:/i.test(s.body) ? "someone's pay" : null;
    }
    case "share_plan": {
      const live = seeds.filter((s) => !s.composted);
      const pair = (s: Seed) => [s.id, s.title];
      return { open: live.filter((s) => !s.private).map(pair), private: live.slice(0, 2).map(pair), sensitive: live.slice(2, 3).map((s) => ({ id: s.id, title: s.title, why: "someone's pay" })) };
    }
    case "share_notes":
      return { path: "/Users/you/Desktop/Bloom notes 2026-12-20", open: 12, locked: args.includePrivate ? 2 : 0, key: args.includePrivate ? "BLOOM-PREVIEW-ONLY" : null };
    case "open_shared":
      return { added: 12, already: 0, locked: args.key ? 0 : 2 };
    case "import_obsidian":
      throw new Error("Importing an Obsidian vault works in the desktop app.");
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
      return [
        {
          key: "thorn:sample",
          seed_id: seeds[0]?.id ?? "",
          seed_title: seeds[0]?.title ?? "Cutover sync",
          bed: "platform-migration",
          kind: "thorn",
          text: "Load test slipped again: the staging data was stale",
          line: 3,
          quiet_days: 2,
          reason: "Marked 🌵 in your note: it set the work back.",
          score: 1,
          category: "rework",
        },
      ];
    case "farmers":
      return { people: MOCK_PEOPLE, merges: [] };
    case "find_farmers": {
      // Anyone named, as a person, so hover cards and people pages work in the preview.
      const q = String(args.query ?? "").trim();
      if (!q) return [];
      const name = q.split(/\s+/).map((w) => w[0].toUpperCase() + w.slice(1)).join(" ");
      const full = /^dana$/i.test(q) ? "Dana Whitfield" : name;
      return [{ farmer: { id: full.toLowerCase().replace(/\s+/g, "-"), name: full, role: /dana/i.test(full) ? "Manager, Data Infrastructure" : null }, notes: 3, meetings: 1, open_todos: 1, last_seen: new Date().toISOString() }];
    }
    case "themes":
      return [];
    case "farmer": {
      // Just enough of a person's page to try "Prepare a 1:1" in the preview.
      const name = (args.id as string).split("-").map((w: string) => w[0].toUpperCase() + w.slice(1)).join(" ");
      const first = name.split(" ")[0];
      const mine = seeds.filter((x) => !x.composted && x.body.includes(first));
      return {
        summary: { farmer: { id: args.id, name, handles: {}, ...MOCK_PEOPLE.find((p) => p.farmer.id === args.id)?.farmer }, notes: mine.length, meetings: 0, open_todos: 0, last_seen: mine[0]?.updated ?? null },
        seeds: mine.map((x) => ({ id: x.id, title: x.title, updated: x.updated, created: x.created, plot: x.plot, bed: x.bed, markers: x.markers, snippet: x.body.slice(0, 120) })),
        todos: /dana/i.test(name) ? [{ seed_id: mine[0]?.id ?? "", line: 1, text: "[@Dana Whitfield](person:dana) cost-per-TB slide [Wed](date:2026-12-23)", done: false, seed_title: "Dana 1:1 · Dec 17", due: "2026-12-23" }] : [],
        themes: [],
        manager: args.id === "raj-malhotra" ? ["dana-whitfield", "Dana Whitfield"] : null,
        reports: args.id === "dana-whitfield" ? [["raj-malhotra", "Raj Malhotra"]] : [],
      };
    }
    case "theme":
      throw new Error("The browser preview doesn't track people or themes.");
    case "save_farmer":
    case "merge_farmers":
    case "distinct_farmers":
    case "remove_farmer":
      return;
    case "strategies":
      return (["topics", "para", "gfd", "zettelkasten"] as const).map((key) => ({
        key, name: key === "para" ? "PARA" : key === "gfd" ? "GMD" : key[0].toUpperCase() + key.slice(1), emoji: key === "gfd" ? "🚜" : "🗂️",
        tagline: "Browser preview: the app has the full guide.", best_for: "Previewing.", tutorial: "### The idea\nPreview only.\n\n### The habit\n- Weekly review.",
        buckets: [{ slug: "topics", title: "Topics", description: "Every subject." }], review_focus: "loose threads",
        tips: ["Preview tip: write first, sort later."], templates: [{ name: "Meeting", icon: "🗓️", body: "**Notes**\n- \n\n**Action items**\n- [ ] " }],
      }));
    case "find_ollama":
      return [
        { url: "http://localhost:11434", name: "This Mac", version: "0.13.0", models: ["qwen3.5:9b", "llama3.2:3b"], this_mac: true },
        { url: "http://192.168.1.42:11434", name: "192.168.1.42", version: "0.13.0", models: ["qwen3:30b-a3b", "gemma3:12b"], this_mac: false },
      ];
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
    case "cloud_models":
      return args.provider === "anthropic"
        ? [{ id: "claude-opus-5-5", name: "Claude Opus 5.5" }, { id: "claude-sonnet-5-5", name: "Claude Sonnet 5.5" }, { id: "claude-haiku-5-5", name: "Claude Haiku 5.5" }]
        : [{ id: "example-large", name: "example-large" }, { id: "example-small", name: "example-small" }];
    case "day_brief":
    case "day_review": {
      // The preview reads "today" and "yesterday" off the sample seeds' dates.
      const all = load().filter((x) => !x.composted);
      const pad = (n: number) => String(n).padStart(2, "0");
      const ymd = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
      const now = new Date();
      const today = ymd(now);
      const dayOf = (ts: string) => ymd(new Date(ts));
      const days = [...new Set(all.map((x) => dayOf(x.updated)))].sort();
      const last = days.filter((d) => d < today).pop() ?? null;
      const on = (d: string) => all.filter((x) => dayOf(x.updated) === d || dayOf(x.created) === d).map((x) => ({ ...summary(x), new: dayOf(x.created) === d }));
      const sprouts = all.flatMap(sproutsOf);
      const open = sprouts.filter((p) => !p.done);
      const t = new Date(now);
      t.setDate(t.getDate() + 1);
      const tomorrow = ymd(t);
      const week = new Date(now);
      week.setDate(week.getDate() + 7);
      const meeting = { event: sampleEvent(), seed_id: all.find((x) => x.soil?.event?.id === "evt-sarah")?.id ?? null };
      if (cmd === "day_review") {
        const notes = on(today).length ? on(today) : all.slice(0, 4).map((x) => ({ ...summary(x), new: false }));
        return {
          day: today,
          tomorrow,
          notes,
          bloomed: sprouts.filter((p) => p.done).slice(0, 2),
          meetings: [meeting, { event: { ...sampleEvent(), id: "evt-standup", title: "Platform standup", attendees: [], is_one_on_one: false }, seed_id: null }],
          due: open.filter((p) => p.due && p.due <= tomorrow),
          suggested: open.filter((p) => !p.due).slice(0, 4),
          wrapup_id: null,
        };
      }
      return {
        today,
        last_day: last,
        last_notes: last ? on(last) : [],
        week_notes: all.slice(0, 6).map((x) => ({ ...summary(x), new: false })),
        focus: open.slice(0, 2),
        focus_from: last,
        meetings: [meeting],
        due: open.filter((p) => p.due && p.due <= today),
        upcoming: open.filter((p) => p.due && p.due > today && p.due <= ymd(week)),
        reminders: [],
        upcoming_reminders: all.filter((x) => x.remind).map(summary),
      };
    }
    case "save_wrapup": {
      const all = load();
      const seed: Seed = { ...all[0], id: `wrap-${args.day}`, title: `Wrap-up · ${args.day}`, body: args.body, markers: ["wrap-up"], plot: "harvests", bed: null, created: new Date().toISOString(), updated: new Date().toISOString() };
      console.log("wrap-up body:\n" + args.body);
      return seed;
    }
    case "reschedule_sprout":
      return load()[0];
    case "note_context": {
      const seed = load().find((x) => x.id === args.id);
      const oneOnOne = Boolean(seed?.soil?.event?.is_one_on_one) || /one-on-one|1-1|1:1/i.test(`${seed?.plot} ${seed?.bed} ${seed?.title}`);
      const name = seed?.soil?.people?.[0]?.name ?? (/^(\w+)\s+1:1/.exec(seed?.title ?? "") ?? [])[1] ?? "Sarah";
      return { kind: oneOnOne ? "one-on-one" : seed?.soil?.event ? "meeting" : "note", person: oneOnOne ? [name.toLowerCase(), name] : null };
    }
    case "automations":
      return mockAutos;
    case "set_automation": {
      if (args.id === "new") {
        const sc = args.setting.scope;
        mockAutos.push({ id: `report-${Date.now()}`, group: "reports", icon: "🚦", name: `Report · ${sc.kind === "all" ? "everything" : sc.id}`, blurb: "A report you added.", when: args.setting.when, setting: args.setting, custom: true, can_run: true });
      } else mockAutos = mockAutos.map((a) => (a.id === args.id ? { ...a, setting: args.setting } : a));
      return mockAutos;
    }
    case "remove_automation":
      mockAutos = mockAutos.filter((a) => a.id !== args.id);
      return mockAutos;
    case "run_automation":
      return "Done.";
    case "rhythm_info": {
      const hours = Array.from({ length: 24 }, (_, h) => (h >= 8 && h <= 18 ? [0, 0, 0, 0, 0, 0, 0, 0, 0.06, 0.14, 0.1, 0.08, 0.11, 0.07, 0.09, 0.12, 0.1, 0.08, 0.05][h] : h === 21 ? 0.02 : 0));
      return {
        rhythm: { enough: true, days_seen: 34, start: "08:40", end: "17:30", workdays: [1, 2, 3, 4, 5], hours, during_meetings: 46, after_meetings: 28, lunch: 18, habits: ["You usually start writing around 8:40 AM and wrap up around 5:30 PM.", "Your busiest hour for notes is 9:00 AM.", "You take notes during meetings (46% of meeting notes).", "You often write right after a meeting ends (28%).", "You often write around lunch."] },
        morning: { at: 520, moved: false, paused: false },
        wrapup: { at: 1040, moved: true, paused: false },
      };
    }
    case "recap_data": {
      // The real app counts from the files; the preview makes do with the sample seeds.
      const all = load();
      const count = (b: string, re: RegExp) => (b.match(re) ?? []).length;
      return {
        seeds: all.map((x) => ({
          created: x.created.slice(0, 13),
          title: x.title,
          bed: x.bed,
          words: x.body.split(/\s+/).filter(Boolean).length,
          chars: x.body.replace(/\s/g, "").length,
          sprouts: sproutsOf(x).length,
          people: [...new Set((x.body.match(/\[@([^\]]+)\]\(person:/g) ?? []).map((m) => m.slice(2, m.indexOf("]"))))],
          jira: count(x.body, /\(jira:/g),
          confluence: count(x.body, /atlassian\.net\/wiki/g),
          dates: count(x.body, /\(date:/g),
          links: count(x.body, /https?:\/\//g),
          note_links: count(x.body, /\[\[/g),
          images: count(x.body, /!\[/g),
          diagrams: count(x.body, /```mermaid/g),
          charts: count(x.body, /```chart/g),
          meeting: !!x.soil?.event,
          tags: x.markers ?? [],
          named_by_gardener: x.title_from === "gardener",
          related_found: (x.vines ?? []).length,
          sprouts_suggested: (x.suggested_sprouts ?? []).length,
          composted: !!x.composted,
          harvest: x.plot === "harvests",
          practice: !!x.practice,
        })),
        blooms: all.flatMap(sproutsOf).filter((sp) => sp.done).map((sp) => sp.done_on ?? ""),
        open_sprouts: all.flatMap(sproutsOf).filter((sp) => !sp.done).length,
        activity: [],
        work: [{ day: new Date().toISOString().slice(0, 10), kind: "answer", amount: 3 }, { day: new Date().toISOString().slice(0, 10), kind: "sorted", amount: 9 }],
        summaries: [],
        connections: [
          { name: "Google Calendar", connected: true, hint: "Ties notes to the meeting they were written in" },
          { name: "Jira", connected: true, hint: "Shows issue status beside the keys in your notes" },
          { name: "Confluence", connected: false, hint: "Previews the pages your notes point to" },
          { name: "GitHub backup", connected: false, hint: "Keeps a copy of your garden in a private repository" },
        ],
        gardener: "Ollama on this Mac (sample)",
      };
    }
    case "cloud_keys":
      return { anthropic: false, openai: false, compatible: false };
    case "test_model":
      return { seconds: 1.9, load_seconds: 0, answer: "Token migration" };
    case "label_plants":
    case "save_connection": {
      const c = args.connection;
      const said = JSON.parse(localStorage.getItem("bloom-mock-connections") ?? "[]").filter((x: { a: string; b: string }) => !((x.a === c.a && x.b === c.b) || (x.a === c.b && x.b === c.a)));
      localStorage.setItem("bloom-mock-connections", JSON.stringify([...said, c]));
      return null;
    }
    case "connection_info": {
      const [a, b] = [seeds.find((s) => s.id === args?.a), seeds.find((s) => s.id === args?.b)];
      return { a: summary(a!), b: summary(b!), score: 0.7, shared: ["They read 70% alike"], saved: null, kinds: ["related", "depends on", "blocks", "part of"] };
    }
    case "save_connections": {
      const key = (x: { a: string; b: string }) => [x.a, x.b].sort().join();
      const changed = args.connections as { a: string; b: string }[];
      const kept = JSON.parse(localStorage.getItem("bloom-mock-connections") ?? "[]").filter((x: { a: string; b: string }) => !changed.some((c) => key(c) === key(x)));
      localStorage.setItem("bloom-mock-connections", JSON.stringify([...kept, ...changed]));
      return null;
    }
    case "all_vines": {
      const said: { a: string; b: string; kind: string; why: string; effects?: string; hidden: boolean }[] = JSON.parse(localStorage.getItem("bloom-mock-connections") ?? "[]");
      const live = seeds.filter((s) => !s.composted && s.title);
      const end = (s: Seed) => ({ id: s.id, title: s.title, bed: s.bed ?? null });
      const key = (a: string, b: string) => [a, b].sort().join();
      const known = new Set(said.map((c) => key(c.a, c.b)));
      const vines = said.filter((c) => !c.hidden).flatMap((c) => {
        const [a, b] = [live.find((s) => s.id === c.a), live.find((s) => s.id === c.b)];
        return a && b ? [{ a: end(a), b: end(b), source: "you", kind: c.kind, why: c.why, effects: c.effects ?? "", because: [] }] : [];
      });
      for (const s of live)
        for (const m of s.body.matchAll(/\[\[([^\]|#]+)/g)) {
          const o = live.find((x) => x.title.toLowerCase() === m[1].trim().toLowerCase());
          if (o && o.id !== s.id && !known.has(key(s.id, o.id))) (known.add(key(s.id, o.id)), vines.push({ a: end(s), b: end(o), source: "link", kind: "", why: "", effects: "", because: [] }));
        }
      const suggested = live.slice(0, 9).flatMap((s, i) => (live[i + 3] && !known.has(key(s.id, live[i + 3].id)) ? [{ a: end(s), b: end(live[i + 3]), source: "gardener", kind: "", why: "", effects: "", because: ["Same tickets: DING-141", `They read ${88 - i}% alike`] }] : []));
      return { vines, suggested, kinds: ["related", "depends on", "blocks", "part of", "follows up", "same decision", "contradicts", "same people", "source for"] };
    }
    case "draft_vine":
      return { kind: "depends on", why: "Both wait on the Snowflake warehouse resize.", effects: "If the resize slips, the cost review does too." };
    case "talking_points":
      return { title: `${args.kind[0].toUpperCase()}${args.kind.slice(1)} · Dec 18`, insertable: true, markdown: "**Since last time**\n\n- Resized the transform warehouse · [[Snowflake cost plan]]\n\n**Today**\n\n- Send Dana the forecast, due today · [[Dana 1:1]]\n\n**In the way**\n\n- Waiting on the Astronomer quote · [[Platform staff]]" };
    case "ideas_list":
      return JSON.parse(localStorage.getItem("bloom-mock-ideas") ?? "[]");
    case "ideas_think": {
      const have = JSON.parse(localStorage.getItem("bloom-mock-ideas") ?? "[]");
      const from = seeds.filter((s) => !s.composted && s.title).slice(0, 2).map((s) => ({ id: s.id, title: s.title }));
      const make = (kind: string, title: string, why: string, step: string, n: number) => ({ id: Date.now() + n, kind, title, why, step, sources: from, about: args.about, at: new Date().toISOString(), state: "new", seed_id: null });
      const some = [
        make("change", "Move the late-row test into every deploy", "Two incidents came from models shipped without it.", "Add it to the deploy checklist", 1),
        make("practice", "Set a warehouse budget alert at 80%", "Credits passed the target before anyone noticed. Alerting on burn rate is standard FinOps practice.", "Turn on a resource monitor for one warehouse", 2),
        make("ahead", "Plan on-call cover for the holiday freeze", "Nobody is named for the week of Dec 28.", "Ask in Monday's staff meeting", 3),
      ].filter((i) => args.kind === "all" || i.kind === args.kind);
      localStorage.setItem("bloom-mock-ideas", JSON.stringify([...some, ...have]));
      return some.length;
    }
    case "idea_decide":
      localStorage.setItem("bloom-mock-ideas", JSON.stringify(JSON.parse(localStorage.getItem("bloom-mock-ideas") ?? "[]").map((i: { id: number }) => (i.id === args.id ? { ...i, state: args.state } : i))));
      return null;
    case "idea_plant":
      return seeds[0];
    case "listen_status":
      return JSON.parse(localStorage.getItem("bloom-mock-listen") ?? "null");
    case "listen_note":
      return args.open ? find(args.open) : seeds[0];
    case "listen_start":
      localStorage.setItem("bloom-mock-listen", JSON.stringify({ seed_id: args.id, title: find(args.id).title || "Untitled note", started: new Date().toISOString(), state: "on", message: "", call: true, words: 212, last: "so Raj will resize the warehouse by Friday and we freeze deploys", items: MOCK_HEARD }));
      window.dispatchEvent(new CustomEvent("bloom:listen-changed"));
      return null;
    case "listen_decide": {
      const s = JSON.parse(localStorage.getItem("bloom-mock-listen") ?? "null");
      s.items = s.items.map((i: { id: number }) => (i.id === args.item ? { ...i, state: args.state } : i)).filter((i: { state: string }) => i.state !== "dismissed");
      localStorage.setItem("bloom-mock-listen", JSON.stringify(s));
      window.dispatchEvent(new CustomEvent("bloom:listen-changed"));
      return null;
    }
    case "listen_stop": {
      const s = JSON.parse(localStorage.getItem("bloom-mock-listen") ?? "null");
      localStorage.removeItem("bloom-mock-listen");
      if (s) localStorage.setItem("bloom-mock-outcome", JSON.stringify({ id: 1, seed_id: s.seed_id, title: s.title, at: new Date().toISOString(), minutes: 32, told_apart: true, summary: "Deploys pause over the holidays while the Snowflake budget is brought back under target.", items: s.items }));
      window.dispatchEvent(new CustomEvent("bloom:listen-changed"));
      return null;
    }
    case "listen_outcome": {
      const o = JSON.parse(localStorage.getItem("bloom-mock-outcome") ?? "null");
      return o?.seed_id === args.id ? o : null;
    }
    case "listen_outcome_done":
      localStorage.removeItem("bloom-mock-outcome");
      return null;
    case "listen_retry":
    case "listen_discard":
      return null;
    case "directory_ready":
      return { slack: false, google: false, google_app: false };
    case "directory_pasted":
      return [
        { known_as: "Dana Whitfield", entry: { name: "Dana Whitfield", email: "", title: "Director, Data", company: "", department: "Data Infrastructure", manager: "Maria Chen", duties: "", products: [], location: "", slack: "", farmer: "dana-whitfield" }, changes: [{ field: "Job title", from: "Manager, Data Infrastructure", to: "Director, Data" }, { field: "Manager", from: "", to: "Maria Chen" }] },
        { known_as: null, entry: { name: "Maria Chen", email: "", title: "VP Engineering", company: "", department: "Engineering", manager: "", duties: "", products: [], location: "", slack: "", farmer: null }, changes: [{ field: "Job title", from: "", to: "VP Engineering" }] },
      ];
    case "directory_slack":
    case "directory_google":
      throw new Error("The browser preview can't reach your directory.");
    case "directory_apply":
      return args.entries.length;
    case "who_to_ask":
      return /kafka|snowflake|cost/i.test(args.question) ? [{ farmer: MOCK_PEOPLE[1].farmer, why: ["Works on: Kafka ingestion, Connectors", "Comes up in 4 of your notes about it"] }] : [];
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
        text: "**In short:** The old pipeline goes away in January, which ends the monthly outages.\n\n**✨ Highlights**\n- Every job now has an owner, so upgrades stop stalling\n\n**💎 Value it brings**\n- About $9k a month once the old cluster is off\n\n**👀 How it's seen**\n- Carla sees it as a cost project; the team sees it as fewer pages at night\n\n**🔍 Hidden value (the Gardener's read)**\n- With owners on every job, audits get easier too\n\n**🧑‍🌾 Who's part of it**\n- [@Dana Whitfield](person:dana-whitfield): leads it · _Manager, Data Infrastructure_",
        views: [
          { reader: "executive", label: "Executive", text: "Saves about $9k a month from January. No decision needed yet." },
          { reader: "manager", label: "Manager", text: "Dana leads it. The January date depends on the holiday freeze." },
          { reader: "engineer", label: "Engineer", text: "Jobs move to the new runtime; the old cluster is switched off after a week without failures." },
          { reader: "sales", label: "Sales & customers", text: "Morning numbers arrive on time more often." },
        ],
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
    case "suggest_routes":
      if (meta().routes) return meta().routes;
      return (args.text as string).split(/\n\s*\n/).map((c) => c.trim()).filter(Boolean).map((chunk) => ({
        chunk, formatted: chunk, action: "new", title: chunk.split("\n")[0].slice(0, 40), new_bed: false, reason: "The browser preview can't ask the Gardener.", candidates: [],
      }));
    case "apply_routes": {
      // plant each piece: onto the end of a note, or as a new note in a bed
      const out: Seed[] = [];
      const source = find(args.from);
      let pad = source.body;
      for (const r of args.routes as { chunk: string; formatted: string; action: string; seed_id?: string; title: string; plot?: string; bed?: string; parts?: string[] }[]) {
        if (r.action === "append" && r.seed_id) {
          const s = find(r.seed_id);
          s.body = `${s.body.trimEnd()}\n\n**From “${source.title || "a new note"}”**\n\n${r.formatted.trim()}\n`;
          s.updated = now();
          out.push(s);
        } else {
          const s: Seed = { id: id(), title: r.title, created: now(), updated: now(), plot: r.plot ?? null, bed: r.bed ?? null, markers: [], soil: emptySoil(), vines: [], suggested_sprouts: [], tended: now(), composted: false, path: "", body: r.formatted };
          seeds.unshift(s);
          out.push(s);
        }
        for (const part of r.parts ?? [r.chunk]) pad = pad.replace(part, "");
      }
      source.body = pad.replace(/\n{3,}/g, "\n\n").trim();
      if (!source.body) seeds.splice(seeds.indexOf(source), 1);
      store(seeds);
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
    case "reminder_done": {
      const s = find(args.id);
      s.remind = null;
      s.remind_every = null;
      store(seeds);
      return s;
    }
    case "reminder_later": {
      const s = find(args.id);
      const t = new Date(Date.now() + args.minutes * 60000);
      const p = (n: number) => String(n).padStart(2, "0");
      s.remind = `${t.getFullYear()}-${p(t.getMonth() + 1)}-${p(t.getDate())}T${p(t.getHours())}:${p(t.getMinutes())}`;
      store(seeds);
      return s;
    }
    case "prune_bloomed": {
      const s = find(args.id);
      s.body = s.body.split("\n").filter((l) => !/^\s*[-*] \[[xX]\]/.test(l)).join("\n");
      store(seeds);
      return s;
    }
    case "prune_split":
      throw new Error("Pruning runs in the desktop app");
    case "prepare_one_on_one": {
      // A canned 1:1 prep, so the Farmers page button can be tried in the preview.
      const name = (args.farmer as string).split("-").map((w: string) => w[0].toUpperCase() + w.slice(1)).join(" ");
      const first = name.split(" ")[0];
      const day = new Date().toLocaleDateString("en-US", { month: "short", day: "numeric" });
      const body = [
        "## How things are going",
        `${first} is carrying the resource-monitor rollout and the on-call change at once; the rollout is on track, the on-call proposal is waiting on a decision about APAC cover.`,
        "",
        "## What they've been working on",
        "- Rolled resource monitors out to prod; sandboxes suspend next week · [[Platform SLOs]]",
        "- Drafted the follow-the-sun on-call proposal with the Lisbon contractor · [[Holiday on-call]]",
        "- Pulled infra cost per TB for the budget deck · [[Snowflake pricing cheat sheet]]",
        "",
        "## Issues that came up",
        "- No one covers APAC hours in the on-call proposal · [[Holiday on-call]]",
        "- PLAT-1234 blocked on auth for two weeks · [[Platform SLOs]]",
        "",
        `## Talking points with ${name}`,
        "- Thank them for the monitor rollout _(shipped since you last met)_",
        "- Who covers APAC in the on-call plan? _(their proposal is waiting on it)_",
        "- What would unblock PLAT-1234? _(blocked two weeks)_",
        "",
        "## Follow up",
        `- Cost-per-TB slide for the budget deck _(asked Dec 10, due Wed)_ · from [[${first} 1:1 · Dec 10]]`,
        "",
        "## Their topics\n- \n\n## My topics\n- \n\n## Notes\n",
      ].join("\n");
      const s: Seed = { id: id(), title: `${name} 1:1 · ${day}`, created: now(), updated: now(), plot: null, bed: null, markers: ["one-on-one"], soil: { ...emptySoil(), people: [{ name, source: "farmer" }] }, vines: [], suggested_sprouts: [], tended: null, composted: false, path: "", body };
      store([s, ...seeds]);
      return s;
    }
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
    case "forage_meaning":
      return [];
    case "attention":
      return {
        topics: [],
        notes: {},
        warm: [],
        versions: new URLSearchParams(location.search).has("versions") ? [{ id: "a", title: "Launch plan", theirs: "Cutover is Tuesday.\n\n- [ ] Tell Priya", copy: "b", yours: "Cutover is Thursday.\n\n- [ ] Tell Priya" }] : [],
        todos: [
          { text: "Send Priya the cutover dates", theirs: false, people: ["Priya Shah"], group: "focus" },
          { text: "Priya to confirm the customer list", theirs: true, people: ["Priya Shah"], group: "open" },
          { text: "Chase the cabling quote", theirs: false, people: [], group: "quiet" },
        ].map((t, line) => ({ ...t, seed_id: load()[0]?.id ?? "a", seed_title: "Cutover sync", line, done: false, due: null, bed: null, topic: null })),
      };
    case "whats_next":
      return { finish: [], pick_up: [], start: [], back: [], in_focus: 0 };
    case "where_left":
    case "revive":
      return { title: "", days_quiet: 0, last: null, todos: [], most_used: [], since: [] };
    case "set_focus":
    case "visit_topic":
      return null;
    case "forage": {
      const q = String(args.query).toLowerCase();
      return seeds
        .filter((s) => !s.composted && (s.title + s.body).toLowerCase().includes(q))
        .map((s) => ({ id: s.id, title: s.title, bed: s.bed, snippet: summary(s).snippet }));
    }
    case "recall": {
      // A canned memory, so the card can be seen in the preview.
      if (!/sam|dana/i.test(args.recent ?? "")) return [];
      const from = seeds.find((x) => /dana 1:1/i.test(x.title));
      const text = "Dana prefers async updates over a status meeting; send a written summary Fridays";
      return from && !(args.skip ?? []).includes(text) ? [{ seed_id: from.id, title: from.title, when: "Dec 10", text, about: "@Dana Whitfield" }] : [];
    }
    case "tidy_questions":
      return [
        { quote: "Can they work from home?", question: 'Who are "they"?', options: ["The Czech office staff", "@Petr"] },
        { quote: "What they sell", question: 'Who are "they"?', options: ["Blackboard", "@Matt"] },
      ];
    case "clean_up": {
      // A sample meeting, organized, with a question about "he" until it's answered.
      const answers = (args.answers as { quote: string; answer: string }[] | undefined) ?? [];
      const he = answers.find((a) => a.quote === "what he needs")?.answer;
      return {
        title: "Onboarding with @Matt: Blackboard data",
        text: [
          "## To-dos",
          "- [ ] Hire someone to own data governance",
          "- [ ] 2027 plan (budget, people) (due January 7th)",
          `- [ ] Find out what ${he ?? "he"} needs for the GovCloud budget`,
          "",
          "## Open questions",
          "- Can they work from home?",
          "",
          "## GovCloud",
          "- Get Illuminate into GovCloud",
          "  - Snowflake in GovCloud",
          "  - US people required",
          "- June deadline",
          "",
          "## Omni for the BI layer",
          "- @Matt really impressed with Omni",
          "- Platform cost $60k",
        ].join("\n"),
        missing: ["@Darius"],
      };
    }
    case "meetings_around": {
      // A sample week: something on now, earlier and later today, and either side.
      const at = (days: number, h: number, m = 0) => { const d = new Date(); d.setDate(d.getDate() + days); d.setHours(h, m, 0, 0); return d; };
      const now = new Date();
      const ev = (id: string, title: string, s: Date, mins: number, who: string[], one = false) => ({ id, title, start: s.toISOString(), end: new Date(s.getTime() + mins * 60_000).toISOString(), attendees: who.map((n) => ({ name: n, source: "calendar" })), recurring_id: null, is_one_on_one: one });
      const cur = new Date(now); cur.setMinutes(now.getMinutes() < 30 ? 0 : 30, 0, 0);
      return [
        ev("e1", "Dana / Me 1:1", at(-7, 10), 30, ["Dana Whitfield", "Me"], true),
        ev("e2", "Platform staff", at(-2, 9), 45, ["Dana Whitfield", "Raj Malhotra", "Elena Vasquez"]),
        ev("e3", "Snowflake QBR", at(-1, 14), 60, ["Jessica Moore", "Ben Foster"]),
        ev("e4", "Standup", at(0, 9), 15, ["Raj Malhotra", "Elena Vasquez"]),
        ev("e5", "Design review: on-call", cur, 30, ["Dana Whitfield", "Tom Becker"]),
        ev("e6", "Budget sync", at(0, 17), 30, ["Carla Ruiz"]),
        ev("e7", "Dana / Me 1:1", at(7, 10), 30, ["Dana Whitfield", "Me"], true),
        ev("e8", "Platform staff", at(5, 9), 45, ["Dana Whitfield", "Raj Malhotra"]),
      ].sort((a, b) => a.start.localeCompare(b.start));
    }
    case "vines_for": {
      // Your vines (kept in the preview's storage), then a few guesses.
      const said: { a: string; b: string; kind: string; manual: boolean; hidden: boolean }[] = JSON.parse(localStorage.getItem("bloom-mock-connections") ?? "[]");
      const mine = said.filter((c) => c.a === args.id || c.b === args.id);
      const other = (c: { a: string; b: string }) => (c.a === args.id ? c.b : c.a);
      const hard = mine.filter((c) => c.manual && !c.hidden).flatMap((c) => {
        const o = seeds.find((s) => s.id === other(c));
        return o ? [{ id: o.id, title: o.title, bed: o.bed, hard: true, source: "you", kind: c.kind, why: [] }] : [];
      });
      const skip = new Set([args.id, ...mine.map(other)]);
      const guesses = seeds
        .filter((s) => !skip.has(s.id) && !s.composted && s.title)
        .slice(0, 3)
        .map((s, i) => ({ id: s.id, title: s.title, bed: s.bed, hard: false, source: "gardener", kind: "", why: [i === 0 ? "Both mention @Dana Whitfield" : "Same bed: Team Operations", `They read ${80 - i * 6}% alike`] }));
      return [...hard, ...guesses];
    }
    case "list_sprouts":
      return seeds
        .filter((s) => !s.composted)
        .flatMap(sproutsOf)
        .filter((sp) => !sp.done || (args.includeDone && (!args.doneSince || (sp.done_on ?? "") >= args.doneSince)));
    case "toggle_sprout": {
      const s = find(args.seedId);
      const lines = s.body.split("\n");
      lines[args.line] = lines[args.line].replace(/\[( |x|X)\]/, args.done ? "[x]" : "[ ]");
      s.body = lines.join("\n");
      store(seeds);
      return;
    }
    case "inbox": {
      const dismissed: string[] = JSON.parse(localStorage.getItem("bloom-mock-dismissed") ?? "[]");
      const live = seeds.filter((s) => !s.composted);
      const weeds = [
        ...live.filter((s) => !s.private).slice(0, 1).map((s) => ({ key: `private:${s.id}`, kind: "sensitive", seed_id: s.id, title: s.title, other_id: null, other_title: null, why: "Looks like it has someone's pay in it.", updated: s.updated })),
        ...live.filter((s) => !s.body.trim() && !s.kept).map((s) => ({ key: `empty:${s.id}`, kind: "empty", seed_id: s.id, title: s.title || "An untitled note", other_id: null, other_title: null, why: "Nothing written in it.", updated: s.updated })),
        ...live.filter((s) => !s.mulched && !s.kept && !s.pinned && Date.now() - Date.parse(s.updated) > 60 * 864e5).slice(0, 6).map((s) => ({ key: `quiet:${s.id}`, kind: "quiet", seed_id: s.id, title: s.title, other_id: null, other_title: null, why: `Untouched for ${Math.round((Date.now() - Date.parse(s.updated)) / 864e5)} days, with no open to-dos. Resting takes it off the farm; writing in it wakes it.`, updated: s.updated })),
        ...(live.length > 3 ? [{ key: `dup:${live[1].id}:${live[2].id}`, kind: "duplicate", seed_id: live[1].id, title: live[1].title, other_id: live[2].id, other_title: live[2].title, why: `Reads 96% like “${live[2].title}”. Merging keeps everything from both, in the newer one.`, updated: live[1].updated }] : []),
        ...(live.length > 5 ? [{ key: `link:${live[3].id}:${live[4].id}`, kind: "unlinked", seed_id: live[3].id, title: live[3].title, other_id: live[4].id, other_title: live[4].title, why: `…we should revisit ${live[4].title} before planning…`, updated: live[3].updated }] : []),
      ].filter((w) => !dismissed.includes(w.key));
      const todos = live.flatMap((s) => (s.suggested_sprouts ?? []).map((sp, index) => ({ seed_id: s.id, title: s.title, index, text: sp.text, due: sp.due ?? null })));
      const results = dismissed.includes("result:1") ? [] : [{ id: 1, automation: "weekly_tidy", title: "Weekly tidy 🧹", body: "1 likely duplicate, 6 notes that could rest, 1 note mentioned but not linked. Nothing changes until you choose.", open: { kind: "inbox" }, at: new Date().toISOString() }];
      return { results, weeds, todos, count: results.length + weeds.length + todos.length };
    }
    case "dismiss_outcome":
    case "dismiss_weed": {
      const dismissed: string[] = JSON.parse(localStorage.getItem("bloom-mock-dismissed") ?? "[]");
      dismissed.push(cmd === "dismiss_outcome" ? `result:${args.id}` : args.key);
      localStorage.setItem("bloom-mock-dismissed", JSON.stringify(dismissed));
      return;
    }
    case "dismiss_suggested_sprout": {
      const s = find(args.id);
      s.suggested_sprouts.splice(args.index, 1);
      store(seeds);
      return s;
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
    case "unlock_private":
      return true;
    case "lock_private":
      return null;
    case "garden_empty":
      return false;
    case "backup_privacy":
      return { key: true, locked: 0, exposed: 0, readable: 14, waiting: [["a", "March cycle", "someone's pay"], ["c", "Platform roadmap", "a link to a locked note"], ["b", "Kafka sync", null]], addresses: 3 };
    case "new_backup_key":
      return "BLOOM-PREVIEW-ONLY";
    case "evidence":
      return [
        { claim: "You owe Elena the lag numbers", quote: "I owe Elena the consumer lag numbers.", id: "a", title: "Kafka sync", sure: true },
        { claim: "The upgrade is approved", quote: "Not decided. Tom to write up both options.", id: "a", title: "Kafka sync", sure: false },
      ];
    case "restore_backup":
      return [0, 0];
    case "set_whose":
    case "settle_versions":
    case "choose_backup_passphrase":
    case "keep_backup_key":
    case "use_backup_key":
      return null;
    case "gardener_status":
      return {
        state: "offline",
        message: "Browser preview: the Gardener runs in the desktop app",
        sync_state: "disabled",
        sync_message: "Garden sync runs in the desktop app",
        update: { version: "0.1.2", url: "https://github.com/mukraish/bloom-notes/releases/latest" },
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
          .map(({ o, score }) => {
            const both = [...who(o.body)].filter((p) => mine.has(p));
            const because = both.length ? `both mention ${both.slice(0, 2).map((p) => String(p).split(" ")[0]).join(" & ")}` : "written about much the same thing";
            return { id: o.id, title: o.title, score: Math.min(1, score), manual: false, because };
          });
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
  // The Get Manure Done fields, placed as the app places them.
  const fields = [
    { slug: "shipping", title: "Shipping", place: "se", limit: 3, rests: false },
    { slug: "next-up", title: "Next Up", place: "ne", limit: 3, rests: false },
    { slug: "blocked", title: "Blocked", place: "e", limit: 3, rests: false },
    { slug: "parked", title: "Parked", place: "sw", limit: null, rests: true },
  ];
  const resting = active.filter((p) => p.plot === "parked").length;
  return { plants: active, nudges: nudges.filter((n) => active.some((p) => p.id === n.seed_id)), mulch, capacity, mulch_suggestions, fields, resting };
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
