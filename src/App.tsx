import { useCallback, useEffect, useRef, useState } from "react";
import { InsightsView } from "./components/Insights";
import { ReviewView } from "./components/Review";
import { WorkflowsView } from "./components/Workflows";
import { KeepView } from "./components/Keep";
import { HoverCards } from "./components/HoverCards";
import { AskView } from "./components/Converse";
import { FromGardener } from "./components/FromGardener";
import { applyTheme } from "./lib/theme";
import { SETUP_DONE_KEY, SETUP_EMPTY_KEY, Setup } from "./components/Setup";
import { FarmersView, FarmerView, ThemesView, ThemeView } from "./components/Farmers";
import { api, onBackendEvent } from "./lib/api";
import { holdDropped } from "./editor/attachments";
import { notePrivacy } from "./lib/privateNotes";
import type { Attention,
  Almanac as AlmanacT,
  OrganizeJob,
  Bed,
  BedRef,
  CalendarEvent,
  GardenerStatus,
  GardenTree,
  Seed,
  Sprout,
} from "./lib/types";
import { Sidebar, type View } from "./components/Sidebar";
import { Seedbed } from "./components/Seedbed";
import { SoilPanel } from "./components/SoilPanel";
import { Recap } from "./components/Recap";
import { MorningView, WrapUpView } from "./components/DayViews";
import { GuideView } from "./components/Guide";
import { BedView, BloomedView, ListView, SproutsView, TodayView, recentBloomSince } from "./components/Views";
import { Forage } from "./components/Forage";
import { Almanac } from "./components/Almanac";
import { StatusBar } from "./components/StatusBar";
import { GardenView } from "./components/GardenView";
import type { AppAction } from "./editor/slashCommands";
import { Palette, type PaletteCommand } from "./components/Palette";
import { refreshTitles } from "./editor/wikilinks";
import { FieldCard } from "./components/FieldCard";
import { VinesView } from "./components/Vines";
import { IdeasView } from "./components/Ideas";
import { TalkingPointsView } from "./components/TalkingPoints";
import { Listening, startListening } from "./components/Listen";

export default function App() {
  const [tree, setTree] = useState<GardenTree | null>(null);
  // `?view=garden` opens a page directly (handy in the browser preview).
  const [view, setView] = useState<View>(() => {
    const q = new URLSearchParams(window.location.search);
    const v = q.get("view");
    if (v === "field" && q.get("field")) return { kind: "field", plot: q.get("field")! };
    if (v === "guide") return { kind: "guide", topic: q.get("topic") ?? undefined };
    if (v === "farmer" && q.get("id")) return { kind: "farmer", id: q.get("id")! };
    if (v === "ask") return { kind: "ask", id: q.get("id") ?? undefined };
    return v && /^(today|garden|insights|review|thorns|workflows|practice|vines|ideas|talking|inbox|farmers|themes|sprouts|bloomed|recap|morning|wrapup)$/.test(v) ? ({ kind: v } as View) : { kind: "today" };
  });
  const [seed, setSeed] = useState<Seed | null>(null);
  const [almanac, setAlmanac] = useState<AlmanacT | null>(null);
  // Light, dark or system, as saved in the Almanac (startup already used the last one).
  useEffect(() => {
    if (almanac?.theme) applyTheme(almanac.theme);
  }, [almanac?.theme]);
  const [status, setStatus] = useState<GardenerStatus | null>(null);
  const [sprouts, setSprouts] = useState<Sprout[]>([]);
  const [showDone, setShowDone] = useState(false);
  const [report, setReport] = useState<{ state: "writing" | "ready"; title: string; id?: string } | null>(null);
  const [attention, setAttention] = useState<Attention | null>(null);
  const [forageOpen, setForageOpen] = useState(false);
  const [palette, setPalette] = useState<"notes" | "commands" | null>(null);
  const [almanacOpen, setAlmanacOpen] = useState(false);
  // First run (or Help → Set up Bloom…): a few skippable questions.
  const [setupOpen, setSetupOpen] = useState(() => !localStorage.getItem(SETUP_DONE_KEY) && !new URLSearchParams(window.location.search).get("view"));
  // Starting over with an empty garden: setup again, once, the way it opened the first time.
  useEffect(() => {
    if (new URLSearchParams(window.location.search).get("view")) return;
    api
      .gardenEmpty()
      .then((empty) => {
        if (!empty) localStorage.removeItem(SETUP_EMPTY_KEY);
        else if (!localStorage.getItem(SETUP_EMPTY_KEY)) {
          localStorage.setItem(SETUP_EMPTY_KEY, new Date().toISOString());
          setSetupOpen(true);
        }
      })
      .catch(() => {});
  }, []);
  const [toast, setToast] = useState("");
  const [threadCount, setThreadCount] = useState(0);
  const [inboxCount, setInboxCount] = useState(0);
  const [thornCount, setThornCount] = useState(0);
  const [practiceCount, setPracticeCount] = useState(0);
  const [suggestTopics, setSuggestTopics] = useState(false);
  const [almanacTab, setAlmanacTab] = useState<"organize" | "settings" | "automations">(
    "settings",
  );
  const [nudgeCount, setNudgeCount] = useState(0);
  const [organizeJob, setOrganizeJob] = useState<OrganizeJob | null>(null);

  const notify = (msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast(""), 3500);
  };

  const refresh = useCallback(async () => {
    const [t, sp] = await Promise.all([
      api.gardenTree(),
      api.sprouts(showDone, recentBloomSince()),
    ]);
    setTree(t);
    notePrivacy(t);
    setSprouts(sp);
    api.attention().then(setAttention).catch(() => undefined);
    refreshTitles();
    api
      .gardenView()
      .then((g) => setNudgeCount(g.nudges.length))
      .catch(() => undefined);
    api
      .looseThreads()
      .then((t) => setThreadCount(t.length))
      .catch(() => undefined);
    api
      .inbox()
      .then((i) => setInboxCount(i.count))
      .catch(() => undefined);
    api
      .thorns()
      .then((t) => setThornCount(t.length))
      .catch(() => undefined);
    api
      .keepBoard()
      .then((k) => setPracticeCount(k.review.length))
      .catch(() => undefined);
  }, [showDone]);

  // ---------------------------------------------------------- navigation

  /** Takes a fresh copy of a note only while it's still the one open: a slow
   * save or tend must never pull you back to a note you've left. */
  const adopt = useCallback((s: Seed) => setSeed((cur) => (cur?.id === s.id ? s : cur)), []);

  const open = useCallback(async (next: View) => {
    if (next.kind === "seed") {
      try {
        setSeed(await api.openSeed(next.id));
      } catch (e) {
        notify(String(e).includes("stays locked") ? "🔒 It stays locked." : `Couldn't open that note: ${e}`);
        return;
      }
    }
    setView(next);
  }, []);

  // ---------------------------------------------------------- back & forward
  // Every change of page is remembered, like a browser: ← / → at the top,
  // ⌘[ / ⌘], and the mouse's back and forward buttons.
  const backStack = useRef<View[]>([]);
  const forwardStack = useRef<View[]>([]);
  const lastView = useRef<View>(view);
  const travelling = useRef(false);
  const [, setHistoryTick] = useState(0);
  useEffect(() => {
    const prev = lastView.current;
    lastView.current = view;
    if (travelling.current) {
      travelling.current = false;
    } else if (JSON.stringify(prev) !== JSON.stringify(view)) {
      backStack.current = [...backStack.current, prev].slice(-100);
      forwardStack.current = [];
    }
    setHistoryTick((t) => t + 1);
  }, [view]);
  const travel = useCallback(async (dir: "back" | "forward") => {
    const from = dir === "back" ? backStack : forwardStack;
    const to = dir === "back" ? forwardStack : backStack;
    while (from.current.length) {
      const target = from.current[from.current.length - 1];
      from.current = from.current.slice(0, -1);
      if (target.kind === "seed") {
        // a note deleted since is skipped
        const s = await api.openSeed(target.id).catch(() => null);
        if (!s) continue;
        setSeed(s);
      }
      to.current = [...to.current, lastView.current];
      travelling.current = true;
      setView(target);
      return;
    }
    setHistoryTick((t) => t + 1);
  }, []);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.shiftKey || e.altKey) return;
      if (e.key === "[") (e.preventDefault(), travel("back"));
      else if (e.key === "]") (e.preventDefault(), travel("forward"));
    };
    const mouse = (e: MouseEvent) => {
      if (e.button === 3) (e.preventDefault(), travel("back"));
      else if (e.button === 4) (e.preventDefault(), travel("forward"));
    };
    window.addEventListener("keydown", key);
    window.addEventListener("mouseup", mouse);
    return () => {
      window.removeEventListener("keydown", key);
      window.removeEventListener("mouseup", mouse);
    };
  }, [travel]);

  // Browser preview only: `?sample=report` opens a sample weekly report.
  useEffect(() => {
    if ("__TAURI_INTERNALS__" in window || new URLSearchParams(window.location.search).get("sample") !== "report") return;
    api.writeReport("weekly", { kind: "all" }).then((s) => open({ kind: "seed", id: s.id }));
  }, [open]);

  useEffect(() => {
    const show = (e: Event) => notify((e as CustomEvent<string>).detail);
    window.addEventListener("bloom:toast", show);
    return () => window.removeEventListener("bloom:toast", show);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Clicking a [[link]] opens that note, planting it if it's new.
  useEffect(() => {
    const go = async (e: Event) => {
      try {
        const s = await api.openTitled((e as CustomEvent<string>).detail);
        setSeed(s);
        setView({ kind: "seed", id: s.id });
        refreshTitles();
      } catch (err) {
        notify(`Couldn't open that link: ${err}`);
      }
    };
    window.addEventListener("bloom:open-title", go);
    return () => window.removeEventListener("bloom:open-title", go);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // The editor asks to open a person or theme (clicking a chip).
  useEffect(() => {
    const go = (e: Event) => open((e as CustomEvent<View>).detail);
    window.addEventListener("bloom:navigate", go);
    return () => window.removeEventListener("bloom:navigate", go);
  }, [open]);

  const plant = useCallback(
    async (event: CalendarEvent | null = null, bed: BedRef | null = null) => {
      const s = await api.createSeed(
        event === null && bed === null,
        event,
        bed,
      );
      setSeed(s);
      setView({ kind: "seed", id: s.id });
      refresh();
    },
    [refresh],
  );

  // Files or text dropped anywhere but into a note's text make a new note.
  // (Dropped into a note's text, they go into that note.)
  const [dropping, setDropping] = useState(false);
  useEffect(() => {
    const inNote = (e: DragEvent) => (e.target as HTMLElement | null)?.closest?.(".ProseMirror") != null;
    const carries = (e: DragEvent) => Array.from(e.dataTransfer?.types ?? []).some((t) => t === "Files" || t === "text/plain");
    let leaveTimer = 0;
    const over = (e: DragEvent) => {
      if (!carries(e)) return;
      e.preventDefault();
      window.clearTimeout(leaveTimer);
      setDropping(!inNote(e));
    };
    const leave = () => {
      window.clearTimeout(leaveTimer);
      leaveTimer = window.setTimeout(() => setDropping(false), 80);
    };
    const drop = async (e: DragEvent) => {
      setDropping(false);
      if (e.defaultPrevented || inNote(e)) return;
      const files = Array.from(e.dataTransfer?.files ?? []);
      const text = files.length ? "" : (e.dataTransfer?.getData("text/plain") ?? "");
      if (!files.length && !text.trim()) return;
      e.preventDefault();
      holdDropped({ files, text });
      try {
        const s = await api.createSeed(false);
        setSeed(s);
        setView({ kind: "seed", id: s.id });
        refresh();
      } catch (err) {
        window.dispatchEvent(new CustomEvent("bloom:toast", { detail: String(err) }));
      }
    };
    window.addEventListener("dragover", over);
    window.addEventListener("dragleave", leave);
    window.addEventListener("drop", drop);
    return () => {
      window.removeEventListener("dragover", over);
      window.removeEventListener("dragleave", leave);
      window.removeEventListener("drop", drop);
    };
  }, [refresh]);

  // A prompt from a notification waits for you to come back to the window.
  const pendingPrompt = useRef<{ kind: string; event?: CalendarEvent; id?: string; at: number } | null>(null);
  const openPrompt = useCallback(
    (p: { kind: string; event?: CalendarEvent; id?: string }) => {
      if (p.kind === "meeting") {
        if (p.event) plant(p.event);
      } else if (p.kind === "seed") {
        if (p.id) open({ kind: "seed", id: p.id });
      } else if (["morning", "wrapup", "sprouts", "practice", "review", "inbox"].includes(p.kind)) open({ kind: p.kind } as View);
    },
    [open, plant],
  );
  useEffect(() => {
    const back = () => {
      const p = pendingPrompt.current;
      pendingPrompt.current = null;
      // A meeting nudge is only worth acting on soon after; the others hold for half an hour.
      if (p && Date.now() - p.at < (p.kind === "meeting" ? 10 : 30) * 60_000) openPrompt(p);
    };
    window.addEventListener("focus", back);
    return () => window.removeEventListener("focus", back);
  }, [openPrompt]);

  // ---------------------------------------------------------- startup + events

  useEffect(() => {
    api.getAlmanac().then(setAlmanac);
    api
      .status()
      .then(setStatus)
      .catch(() => undefined);
    refresh();
    api.organizeStatus().then(setOrganizeJob).catch(() => undefined);
  }, [refresh]);

  useEffect(() => {
    const subs = [
      onBackendEvent("garden-changed", () => refresh()),
      onBackendEvent("status-changed", (p) => setStatus(p as GardenerStatus)),
      onBackendEvent("quick-capture", () => plant()),
      // Help menu → a Field Guide topic.
      onBackendEvent("open-guide", (topic) => (topic === "setup" ? setSetupOpen(true) : open({ kind: "guide", topic: (topic as string) || undefined }))),
      // The Gardener's daily prompts. From the menu-bar icon they open at once; from a
      // notification, when you come back to the window (that's what clicking one does).
      onBackendEvent("rhythm-prompt", (p) => {
        const prompt = p as { kind: string; now?: boolean; event?: CalendarEvent; id?: string };
        if (prompt.now) openPrompt(prompt);
        else pendingPrompt.current = { ...prompt, at: Date.now() };
      }),
      onBackendEvent("organize-progress", () => api.organizeStatus().then(setOrganizeJob).catch(() => undefined)),
      onBackendEvent("organize-done", () =>
        api.organizeStatus().then((j) => {
          setOrganizeJob(j);
          if (j.state === "ready") notify("🧭 Your organize plan is ready. Open it from the sidebar.");
          else if (j.state === "failed") notify(`Organize stopped: ${j.error ?? "something went wrong"}`);
        }),
      ),
    ];
    return () => {
      subs.forEach((p) => p.then((off) => off()));
    };
  }, [refresh, plant]);

  // Pick up the Gardener's changes (soil, bed, suggestions) on the open seed.
  useEffect(() => {
    if (view.kind !== "seed" || !seed) return;
    api
      .loadSeed(seed.id)
      .then((fresh) => {
        if (
          fresh.tended !== seed.tended ||
          fresh.bed !== seed.bed ||
          fresh.body !== seed.body
        )
          adopt(fresh);
      })
      .catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tree]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey)) return;
      const k = e.key.toLowerCase();
      if (k === "n") {
        e.preventDefault();
        plant();
      } else if (k === "o") {
        // Finding a note is Search's job: with nothing typed it lists them all.
        e.preventDefault();
        setForageOpen(true);
      } else if (k === "p") {
        e.preventDefault();
        setPalette("commands");
      } else if (k === "f" && e.shiftKey) {
        e.preventDefault();
        setForageOpen(true);
      } else if (k === "d" && e.shiftKey) {
        e.preventDefault();
        openDaily();
      } else if (k === ",") {
        e.preventDefault();
        setAlmanacOpen(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [plant]);

  // ---------------------------------------------------------- actions

  const toggleSprout = async (s: Sprout, done: boolean) => {
    await api.toggleSprout(s.seed_id, s.line, done);
    if (seed?.id === s.seed_id) adopt(await api.loadSeed(s.seed_id));
    refresh();
  };

  const linkMeeting = async () => {
    if (!seed) return;
    const event = await api.currentEvent().catch(() => null);
    if (!event) {
      // Nothing on right now: choose from earlier and upcoming meetings.
      window.dispatchEvent(new Event("bloom:pick-meeting"));
      return;
    }
    const saved = await api.saveSeed({
      ...seed,
      soil: { ...seed.soil, event },
    });
    adopt(saved);
    notify(`Planted in “${event.title}”`);
  };

  const tend = async () => {
    if (!seed) return;
    notify("The Gardener is tidying this note…");
    // What you just typed has to be in the file before the Gardener reads it.
    const saving: Promise<unknown>[] = [];
    window.dispatchEvent(new CustomEvent("bloom:save-now", { detail: saving }));
    await Promise.all(saving);
    await api.tendNow(seed.id).catch((e) => notify(`Tidying failed: ${e}`));
    adopt(await api.loadSeed(seed.id));
    refresh();
  };

  /** Writes a report while you carry on. It waits in the sidebar when it's done. */
  const writeReport = async (title: string, write: () => Promise<Seed>) => {
    if (report?.state === "writing") return notify("One report at a time: the Gardener is still on the last one.");
    setReport({ state: "writing", title });
    notify("Writing it. Carry on: it’ll be in the sidebar when it’s ready.");
    try {
      const s = await write();
      setReport({ state: "ready", title: s.title, id: s.id });
      notify(`“${s.title}” is ready.`);
    } catch (e) {
      setReport(null);
      notify(`Couldn’t write it: ${e}`);
    }
    refresh();
  };
  const readReport = () => {
    if (report?.id) open({ kind: "seed", id: report.id });
    setReport(null);
  };

  const harvest = () => writeReport("the last 7 days", () => api.harvest(7));

  const compost = async () => {
    if (!seed) return;
    await api.compostSeed(seed.id);
    notify("Archived. Restore it from 🍂 Archive.");
    setSeed(null);
    setView({ kind: "today" });
    refresh();
  };

  async function openDaily() {
    try {
      const s = await api.dailyNote();
      setSeed(s);
      setView({ kind: "seed", id: s.id });
      refresh();
    } catch (e) {
      notify(`Couldn't open today's note: ${e}`);
    }
  }

  const openTopic = (key: string) => {
    const [plot, bed] = key.split("/");
    open({ kind: "bed", plot, bed });
  };
  const go = (kind: string) => () => open({ kind } as View);
  const commands: PaletteCommand[] = [
    { id: "new", label: "Plant a new note", icon: "🌱", keys: "⌘N", run: () => plant() },
    { id: "daily", label: "Open today's daily note", icon: "📅", keys: "⌘⇧D", run: openDaily },
    { id: "switch", label: "Find a note", icon: "🔍", keys: "⌘O", run: () => setForageOpen(true) },
    { id: "search", label: "Search & ask the Gardener", icon: "🔎", keys: "⌘⇧F", run: () => setForageOpen(true) },
    { id: "today", label: "Go to Today", icon: "☀️", run: go("today") },
    { id: "morning", label: "Morning brief (what's due, today's meetings)", icon: "🌅", run: go("morning") },
    { id: "wrapup", label: "Wrap up my day (what you did, tomorrow's focus)", icon: "🌇", run: go("wrapup") },
    { id: "tendall", label: "Tidy the whole garden now", icon: "🧑‍🌾", run: () => void api.tendNow(null).then(() => notify("Tidying the whole garden…")).catch((e) => notify(`Tidying failed: ${e}`)) },
    { id: "guide", label: "Open Help (what everything is)", icon: "❔", run: () => open({ kind: "guide" }) },
    { id: "lock", label: "Lock private notes and 1:1s now", icon: "🔒", run: () => void api.lockPrivate().then(() => notify("🔒 Locked")) },
    { id: "setup", label: "Set up Bloom (connect Calendar, Jira, GitHub; choose how to organize)", icon: "🌱", run: () => setSetupOpen(true) },
    { id: "garden", label: "Go to the Garden", icon: "🌻", run: go("garden") },
    { id: "review", label: "Go to Review", icon: "🔍", run: go("review") },
    { id: "inbox", label: "From the Gardener (suggestions, weeds to pull, what automations found)", icon: "📬", run: go("inbox") },
    { id: "vines", label: "Go to Links (connections between notes, edit many at once)", icon: "🪢", run: go("vines") },
    { id: "ideas", label: "Go to Ideas (changes, products, best practices, what's ahead)", icon: "💡", run: go("ideas") },
    { id: "talking", label: "Talking points for standup, planning, review, retro or refinement", icon: "🗣", run: go("talking") },
    { id: "listen", label: "Transcribe this meeting", icon: "🎙", run: () => startListening(seed && view.kind === "seed" ? seed.id : null) },
    { id: "thorns", label: "Go to Friction (blockers, rework)", icon: "🌵", run: go("thorns") },
    { id: "practice", label: "Go to Kept notes", icon: "🪴", run: go("practice") },
    { id: "workflows", label: "Go to Reports", icon: "🧺", run: go("workflows") },
    { id: "insights", label: "Go to Insights", icon: "📊", run: go("insights") },
    { id: "ask", label: "Ask the Gardener about your notes (saved conversations)", icon: "🌿", run: go("ask") },
    { id: "farmers", label: "Go to People", icon: "🧑‍🌾", run: go("farmers") },
    { id: "themes", label: "Go to Tags", icon: "🏷️", run: go("themes") },
    { id: "sprouts", label: "Go to To-dos", icon: "🌿", run: go("sprouts") },
    {
      id: "weekly",
      label: "Write this week's summary now",
      icon: "🗓️",
      run: () => void writeReport("weekly summary", () => api.writeReport("weekly", { kind: "all" })),
    },
    {
      id: "organize",
      label: "Organize the garden",
      icon: "🧭",
      run: () => {
        setAlmanacTab("organize");
        setAlmanacOpen(true);
      },
    },
    {
      id: "settings",
      label: "Open Settings",
      icon: "⚙️",
      keys: "⌘,",
      run: () => {
        setAlmanacTab("settings");
        setAlmanacOpen(true);
      },
    },
    ...(view.kind === "seed" && seed
      ? [
          { id: "tend", label: "Tidy this note now", icon: "🧑‍🌾", run: () => tend() },
          { id: "harvest", label: "Summarize the last 7 days", icon: "🧺", run: () => harvest() },
          { id: "compost", label: "Archive this note", icon: "🍂", run: () => compost() },
        ]
      : []),
  ];

  const onAction = useCallback(
    (action: AppAction) => {
      if (action === "link-meeting") linkMeeting();
      if (action === "tend") tend();
      if (action === "harvest") harvest();
      if (action === "compost") compost();
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [seed],
  );

  // ---------------------------------------------------------- render

  const findBed = (plot: string, slug: string): Bed | undefined =>
    tree?.plots.find((p) => p.slug === plot)?.beds.find((b) => b.slug === slug);

  let main: React.ReactNode = null;
  if (view.kind === "seed" && seed) {
    main = (
      <div className="seed-layout">
        <Seedbed
          key={seed.id}
          seed={seed}
          slackStyleBold={almanac?.slack_style_bold ?? true}
          tree={tree}
          onSaved={(s) => {
            adopt(s);
            refresh();
          }}
          onAction={onAction}
        />
        <SoilPanel
          seed={seed}
          look={attention?.notes[seed.id]}
          onRefresh={refresh}
          onOpenSeed={(id) => open({ kind: "seed", id })}
          onSeedChanged={(s) => {
            adopt(s);
            refresh();
          }}
          onTend={tend}
          onCompost={compost}
        />
      </div>
    );
  } else if (view.kind === "bed") {
    const bed = findBed(view.plot, view.bed);
    main = bed ? (
      <BedView
        key={`${view.plot}/${view.bed}`}
        bed={bed}
        sprouts={sprouts}
        attention={attention}
        onChanged={refresh}
        onOpen={(id) => open({ kind: "seed", id })}
        onNewSeedIn={(b) => plant(null, b)}
        onToggleSprout={toggleSprout}
      />
    ) : (
      <div className="page muted">That topic is empty now.</div>
    );
  } else if (view.kind === "field") {
    main = (
      <div className="page field-page">
        <FieldCard
          key={view.plot}
          plot={view.plot}
          page
          onClose={() => open({ kind: "garden" })}
          onPlant={(id) => open({ kind: "seed", id })}
          onOpen={(id) => open({ kind: "seed", id })}
          onField={(plot) => open({ kind: "field", plot })}
        />
      </div>
    );
  } else if (view.kind === "ask") {
    main = <AskView almanac={almanac} key={view.id ?? "new"} initial={view.id} onOpenSeed={(id) => open({ kind: "seed", id })} />;
  } else if (view.kind === "insights") {
    main = (
      <InsightsView
        onOpenSeed={(id) => open({ kind: "seed", id })}
        onOpenBed={(key) => {
          const [plot, bed] = key.split("/");
          open(
            bed
              ? { kind: "bed", plot, bed }
              : { kind: "list", which: "seedbed" },
          );
        }}
        onChanged={refresh}
        onOrganize={() => {
          setAlmanacTab("organize");
          setAlmanacOpen(true);
        }}
        notify={notify}
      />
    );
  } else if (view.kind === "farmers") {
    main = <FarmersView onOpenFarmer={(id) => open({ kind: "farmer", id })} notify={notify} />;
  } else if (view.kind === "farmer") {
    main = (
      <FarmerView
        id={view.id}
        onOpenSeed={(id) => open({ kind: "seed", id })}
        onOpenTheme={(slug) => open({ kind: "theme", slug })}
        onBack={() => open({ kind: "farmers" })}
        notify={notify}
      />
    );
  } else if (view.kind === "themes") {
    main = <ThemesView onOpenTheme={(slug) => open({ kind: "theme", slug })} notify={notify} />;
  } else if (view.kind === "theme") {
    main = (
      <ThemeView
        slug={view.slug}
        onOpenSeed={(id) => open({ kind: "seed", id })}
        onOpenFarmer={(id) => open({ kind: "farmer", id })}
        onBack={() => open({ kind: "themes" })}
        notify={notify}
      />
    );
  } else if (view.kind === "practice") {
    main = <KeepView onOpenSeed={(id) => open({ kind: "seed", id })} notify={notify} onChanged={refresh} />;
  } else if (view.kind === "workflows") {
    main = (
      <WorkflowsView
        writing={report?.state === "writing"}
        onWrite={writeReport}
        tree={tree}
        almanac={almanac}
        onAlmanac={setAlmanac}
        onOpenSeed={(id) => open({ kind: "seed", id })}
        onOpenFarmer={(id) => open({ kind: "farmer", id })}
        notify={notify}
      />
    );
  } else if (view.kind === "thorns") {
    main = <ReviewView mode="thorns" almanac={almanac} onOpenSeed={(id) => open({ kind: "seed", id })} onChanged={refresh} notify={notify} />;
  } else if (view.kind === "vines") {
    main = <VinesView onOpenSeed={(id) => open({ kind: "seed", id })} onChanged={refresh} notify={notify} />;
  } else if (view.kind === "ideas") {
    main = <IdeasView tree={tree} onOpenSeed={(id) => open({ kind: "seed", id })} onChanged={refresh} notify={notify} />;
  } else if (view.kind === "talking") {
    main = <TalkingPointsView almanac={almanac} role={almanac?.role} tree={tree} onOpenSeed={(id) => open({ kind: "seed", id })} notify={notify} />;
  } else if (view.kind === "inbox") {
    main = <FromGardener onNavigate={open} onChanged={refresh} notify={notify} />;
  } else if (view.kind === "review") {
    main = (
      <ReviewView
        mode="review"
        almanac={almanac}
        onOpenSeed={(id) => open({ kind: "seed", id })}
        onChanged={refresh}
        notify={notify}
      />
    );
  } else if (view.kind === "garden") {
    main = (
      <GardenView
        tree={tree}
        onOpen={(id) => open({ kind: "seed", id })}
        onChanged={refresh}
        notify={notify}
      />
    );
  } else if (view.kind === "sprouts") {
    main = (
      <SproutsView
        sprouts={sprouts}
        attention={attention}
        showDone={showDone}
        setShowDone={setShowDone}
        onToggle={toggleSprout}
        onOpen={(id) => open({ kind: "seed", id })}
        onAllBloomed={() => open({ kind: "bloomed" })}
        onChanged={refresh}
      />
    );
  } else if (view.kind === "guide") {
    main = <GuideView topic={view.topic} onTopic={(topic) => setView({ kind: "guide", topic })} onDone={() => open({ kind: "today" })} />;
  } else if (view.kind === "morning") {
    main = <MorningView onOpen={(id) => open({ kind: "seed", id })} onNotesFor={(e) => plant(e)} onToggle={toggleSprout} onDone={() => open({ kind: "today" })} refreshKey={sprouts} />;
  } else if (view.kind === "wrapup") {
    main = <WrapUpView onOpen={(id) => open({ kind: "seed", id })} onNotesFor={(e) => plant(e)} onToggle={toggleSprout} notify={notify} />;
  } else if (view.kind === "recap") {
    main = <Recap onBack={() => (backStack.current.length ? travel("back") : open({ kind: "today" }))} />;
  } else if (view.kind === "bloomed") {
    main = <BloomedView onToggle={toggleSprout} onOpen={(id) => open({ kind: "seed", id })} onBack={() => open({ kind: "sprouts" })} refreshKey={sprouts} />;
  } else if (view.kind === "list") {
    main = (
      <ListView
        which={view.which}
        tree={tree}
        onOpen={(id) => open({ kind: "seed", id })}
        onRestore={async (id) => {
          await api.restoreSeed(id);
          refresh();
        }}
        onHarvest={harvest}
        onOrganize={() => {
          setAlmanacTab("organize");
          setAlmanacOpen(true);
        }}
      />
    );
  } else {
    main = (
      <TodayView
        tree={tree}
        onToggleSprout={toggleSprout}
        onGo={(kind) => open({ kind })}
        attention={attention}
        onTopic={openTopic}
        onChanged={refresh}
        onOpen={(id) => open({ kind: "seed", id })}
        onNotesFor={(e) => plant(e)}
        onNewSeed={() => plant()}
        onOrganize={() => {
          setAlmanacTab("organize");
          setSuggestTopics(true);
          setAlmanacOpen(true);
        }}
      />
    );
  }

  return (
    <div className="app">
      {/* The window has no title bar (Overlay style): this strip is where it can be dragged. */}
      <div className="titlebar" data-tauri-drag-region />
      {dropping && (
        <div className="drop-overlay" aria-hidden>
          <div>📥 Drop to make a new note</div>
        </div>
      )}
      <div className="history-nav">
        <button
          className="history-btn"
          disabled={!backStack.current.length}
          title={backStack.current.length ? `Back to ${viewName(backStack.current[backStack.current.length - 1], tree)} (⌘[)` : "Back (⌘[)"}
          onClick={() => travel("back")}
        >
          ←
        </button>
        <button
          className="history-btn"
          disabled={!forwardStack.current.length}
          title={forwardStack.current.length ? `Forward to ${viewName(forwardStack.current[forwardStack.current.length - 1], tree)} (⌘])` : "Forward (⌘])"}
          onClick={() => travel("forward")}
        >
          →
        </button>
      </div>
      <Sidebar
        tree={tree}
        attention={attention}
        report={report}
        onReport={readReport}
        view={view}
        sproutCount={sprouts.filter((s) => !s.done).length}
        nudgeCount={nudgeCount}
        threadCount={threadCount}
        inboxCount={inboxCount}
        thornCount={thornCount}
        practiceCount={practiceCount}
        onNavigate={open}
        onChanged={refresh}
        onNewSeed={() => plant()}
          onForage={() => setForageOpen(true)}
        onAlmanac={() => {
          setAlmanacTab("settings");
          setAlmanacOpen(true);
        }}
        organize={organizeJob}
      />
      <main className="main">
        <Listening
          almanac={almanac}
          onAlmanac={setAlmanac}
          openSeed={view.kind === "seed" ? view.id : null}
          onOpen={(s) => {
            setSeed(s);
            setView({ kind: "seed", id: s.id });
            refresh();
          }}
          notify={notify}
        />
        <div className="main-scroll">{main}</div>
        <StatusBar
          status={status}
          onGardener={() => {
            setAlmanacTab("settings");
            setAlmanacOpen(true);
          }}
          onSync={async () =>
            notify(await api.syncNow().catch((e) => `Sync failed: ${e}`))
          }
          onTend={() =>
            api.tendNow(null).then(() => notify("Tidying the whole garden…"))
          }
        />
      </main>
      {palette && (
        <Palette
          mode={palette}
          commands={commands}
          onOpen={(id) => open({ kind: "seed", id })}
          onCreate={(title) => window.dispatchEvent(new CustomEvent("bloom:open-title", { detail: title }))}
          onClose={() => setPalette(null)}
        />
      )}
      <HoverCards />
      {forageOpen && (
        <Forage
          onOpen={(id) => open({ kind: "seed", id })}
          onFarmer={(id) => open({ kind: "farmer", id })}
          onTheme={(slug) => open({ kind: "theme", slug })}
          onClose={() => setForageOpen(false)}
        />
      )}
      {almanacOpen && (
        <Almanac
          tab={almanacTab}
          suggest={suggestTopics}
          tree={tree}
          onClose={() => {
            setAlmanacOpen(false);
            setSuggestTopics(false);
            // A theme tried but not saved goes back to the saved one.
            applyTheme(almanac?.theme ?? "system");
          }}
          onSaved={setAlmanac}
          onChanged={refresh}
          notify={notify}
        />
      )}
      {setupOpen && (
        <Setup
          onClose={(a) => {
            setSetupOpen(false);
            if (a) setAlmanac(a);
            refresh();
          }}
          onWrite={() => void plant()}
          onOpenGuide={() => open({ kind: "guide" })}
          onAlmanac={() => setAlmanacOpen(true)}
        />
      )}
      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}

/** A page's name, for the back and forward buttons' tooltips. */
function viewName(v: View, tree: GardenTree | null): string {
  switch (v.kind) {
    case "seed": {
      const all = [...(tree?.seedbed ?? []), ...(tree?.harvests ?? []), ...(tree?.plots ?? []).flatMap((p) => p.beds.flatMap((b) => b.seeds))];
      return `“${all.find((s) => s.id === v.id)?.title || "a note"}”`;
    }
    case "bed":
      return tree?.plots.find((p) => p.slug === v.plot)?.beds.find((b) => b.slug === v.bed)?.title ?? "a topic";
    case "field":
      return tree?.plots.find((p) => p.slug === v.plot)?.title ?? "a field";
    case "farmer":
      return "a person";
    case "theme":
      return `#${v.slug}`;
    case "list":
      return v.which === "seedbed" ? "Unsorted" : v.which === "harvests" ? "Reports" : "Archive";
    case "workflows":
      return "Reports";
    case "practice":
      return "Kept";
    default:
      return v.kind.charAt(0).toUpperCase() + v.kind.slice(1);
  }
}
