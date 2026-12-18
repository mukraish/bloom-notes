import { useCallback, useEffect, useRef, useState } from "react";
import { InsightsView } from "./components/Insights";
import { ScratchpadView } from "./components/Scratchpad";
import { ReviewView } from "./components/Review";
import { WorkflowsView } from "./components/Workflows";
import { KeepView } from "./components/Keep";
import { FarmersView, FarmerView, ThemesView, ThemeView } from "./components/Farmers";
import { api, onBackendEvent } from "./lib/api";
import type {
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
import { BedView, ListView, SproutsView, TodayView } from "./components/Views";
import { Forage } from "./components/Forage";
import { Almanac } from "./components/Almanac";
import { StatusBar } from "./components/StatusBar";
import { GardenView } from "./components/GardenView";
import type { AppAction } from "./editor/slashCommands";
import { Palette, type PaletteCommand } from "./components/Palette";
import { refreshTitles } from "./editor/wikilinks";
import { FieldCard } from "./components/FieldCard";

export default function App() {
  const [tree, setTree] = useState<GardenTree | null>(null);
  // `?view=garden` opens a page directly (handy in the browser preview).
  const [view, setView] = useState<View>(() => {
    const q = new URLSearchParams(window.location.search);
    const v = q.get("view");
    if (v === "field" && q.get("field")) return { kind: "field", plot: q.get("field")! };
    return v && /^(today|garden|insights|scratchpad|review|thorns|workflows|practice|farmers|themes|sprouts)$/.test(v) ? ({ kind: v } as View) : { kind: "today" };
  });
  const [seed, setSeed] = useState<Seed | null>(null);
  const [almanac, setAlmanac] = useState<AlmanacT | null>(null);
  const [status, setStatus] = useState<GardenerStatus | null>(null);
  const [sprouts, setSprouts] = useState<Sprout[]>([]);
  const [showDone, setShowDone] = useState(false);
  const [forageOpen, setForageOpen] = useState(false);
  const [palette, setPalette] = useState<"notes" | "commands" | null>(null);
  const [almanacOpen, setAlmanacOpen] = useState(false);
  const [toast, setToast] = useState("");
  const [threadCount, setThreadCount] = useState(0);
  const [thornCount, setThornCount] = useState(0);
  const [practiceCount, setPracticeCount] = useState(0);
  const [almanacTab, setAlmanacTab] = useState<"organize" | "settings">(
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
      api.sprouts(showDone),
    ]);
    setTree(t);
    setSprouts(sp);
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
      .thorns()
      .then((t) => setThornCount(t.length))
      .catch(() => undefined);
    api
      .keepBoard()
      .then((k) => setPracticeCount(k.review.length))
      .catch(() => undefined);
  }, [showDone]);

  // ---------------------------------------------------------- navigation

  const open = useCallback(async (next: View) => {
    if (next.kind === "seed") {
      try {
        setSeed(await api.loadSeed(next.id));
      } catch (e) {
        notify(`Couldn't open that seed: ${e}`);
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
        const s = await api.loadSeed(target.id).catch(() => null);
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
          setSeed(fresh);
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
        e.preventDefault();
        setPalette("notes");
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
    if (seed?.id === s.seed_id) setSeed(await api.loadSeed(s.seed_id));
    refresh();
  };

  const linkMeeting = async () => {
    if (!seed) return;
    const event = await api.currentEvent().catch(() => null);
    if (!event) {
      notify("No meeting is happening right now.");
      return;
    }
    const saved = await api.saveSeed({
      ...seed,
      soil: { ...seed.soil, event },
    });
    setSeed(saved);
    notify(`Planted in “${event.title}”`);
  };

  const tend = async () => {
    if (!seed) return;
    notify("The Gardener is tending this seed…");
    await api.tendNow(seed.id).catch((e) => notify(`Tending failed: ${e}`));
    setSeed(await api.loadSeed(seed.id));
    refresh();
  };

  const harvest = async () => {
    notify("Harvesting the last 7 days…");
    try {
      const h = await api.harvest(7);
      setSeed(h);
      setView({ kind: "seed", id: h.id });
      refresh();
    } catch (e) {
      notify(`Harvest failed: ${e}`);
    }
  };

  const compost = async () => {
    if (!seed) return;
    await api.compostSeed(seed.id);
    notify("Composted. Restore it from 🍂 Compost.");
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

  const go = (kind: string) => () => open({ kind } as View);
  const commands: PaletteCommand[] = [
    { id: "new", label: "Plant a new note", icon: "🌱", keys: "⌘N", run: () => plant() },
    { id: "daily", label: "Open today's daily note", icon: "📅", keys: "⌘⇧D", run: openDaily },
    { id: "switch", label: "Open a note by name", icon: "📄", keys: "⌘O", run: () => setPalette("notes") },
    { id: "search", label: "Search & ask the Gardener", icon: "🔎", keys: "⌘⇧F", run: () => setForageOpen(true) },
    { id: "today", label: "Go to Today", icon: "☀️", run: go("today") },
    { id: "garden", label: "Go to the Garden", icon: "🌻", run: go("garden") },
    { id: "scratchpad", label: "Go to the Scratchpad", icon: "📝", run: go("scratchpad") },
    { id: "review", label: "Go to Review", icon: "🔍", run: go("review") },
    { id: "thorns", label: "Go to Thorns", icon: "🌵", run: go("thorns") },
    { id: "practice", label: "Go to Cuttings", icon: "🪴", run: go("practice") },
    { id: "workflows", label: "Go to Harvests (reports)", icon: "🧺", run: go("workflows") },
    { id: "insights", label: "Go to Insights", icon: "📊", run: go("insights") },
    { id: "farmers", label: "Go to Farmers (people)", icon: "🧑‍🌾", run: go("farmers") },
    { id: "themes", label: "Go to Themes", icon: "🏷️", run: go("themes") },
    { id: "sprouts", label: "Go to Sprouts (to-dos)", icon: "🌿", run: go("sprouts") },
    {
      id: "weekly",
      label: "Write this week's summary now",
      icon: "🗓️",
      run: async () => {
        notify("Writing your weekly summary…");
        try {
          const s = await api.writeReport("weekly", { kind: "all" });
          setSeed(s);
          setView({ kind: "seed", id: s.id });
          refresh();
        } catch (e) {
          notify(`Couldn't write it: ${e}`);
        }
      },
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
      label: "Open settings (Almanac)",
      icon: "⚙️",
      keys: "⌘,",
      run: () => {
        setAlmanacTab("settings");
        setAlmanacOpen(true);
      },
    },
    ...(view.kind === "seed" && seed
      ? [
          { id: "tend", label: "Tend this note now", icon: "🧑‍🌾", run: () => tend() },
          { id: "harvest", label: "Harvest this note", icon: "🧺", run: () => harvest() },
          { id: "compost", label: "Compost this note", icon: "🍂", run: () => compost() },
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
          onSaved={(s) => {
            setSeed(s);
            refresh();
          }}
          onAction={onAction}
        />
        <SoilPanel
          seed={seed}
          onOpenSeed={(id) => open({ kind: "seed", id })}
          onSeedChanged={(s) => {
            setSeed(s);
            refresh();
          }}
          onLinkMeeting={linkMeeting}
          onTend={tend}
          onCompost={compost}
        />
      </div>
    );
  } else if (view.kind === "bed") {
    const bed = findBed(view.plot, view.bed);
    main = bed ? (
      <BedView
        bed={bed}
        sprouts={sprouts}
        onOpen={(id) => open({ kind: "seed", id })}
        onNewSeedIn={(b) => plant(null, b)}
        onToggleSprout={toggleSprout}
      />
    ) : (
      <div className="page muted">That bed is empty now.</div>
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
  } else if (view.kind === "scratchpad") {
    main = (
      <ScratchpadView
        tree={tree}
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
        showDone={showDone}
        setShowDone={setShowDone}
        onToggle={toggleSprout}
        onOpen={(id) => open({ kind: "seed", id })}
      />
    );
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
      />
    );
  } else {
    main = (
      <TodayView
        tree={tree}
        onToggleSprout={toggleSprout}
        onGo={(kind) => open({ kind })}
        onMulch={async (id) => {
          await api.mulchSeeds([id], true);
          notify("Resting under mulch. It wakes up when you write in it.");
          refresh();
        }}
        onOpen={(id) => open({ kind: "seed", id })}
        onNotesFor={(e) => plant(e)}
        onNewSeed={() => plant()}
      />
    );
  }

  return (
    <div className="app">
      {/* The window has no title bar (Overlay style): this strip is where it can be dragged. */}
      <div className="titlebar" data-tauri-drag-region />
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
        view={view}
        sproutCount={sprouts.filter((s) => !s.done).length}
        nudgeCount={nudgeCount}
        threadCount={threadCount}
        thornCount={thornCount}
        practiceCount={practiceCount}
        onNavigate={open}
        onNewSeed={() => plant()}
        onSwitch={() => setPalette("notes")}
          onForage={() => setForageOpen(true)}
        onAlmanac={() => {
          setAlmanacTab("organize");
          setAlmanacOpen(true);
        }}
        organize={organizeJob}
      />
      <main className="main">
        <div className="main-scroll">{main}</div>
        <StatusBar
          status={status}
          onSync={async () =>
            notify(await api.syncNow().catch((e) => `Sync failed: ${e}`))
          }
          onTend={() =>
            api.tendNow(null).then(() => notify("Tending the whole garden…"))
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
          onClose={() => setAlmanacOpen(false)}
          onSaved={setAlmanac}
          onChanged={refresh}
          notify={notify}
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
      return tree?.plots.find((p) => p.slug === v.plot)?.beds.find((b) => b.slug === v.bed)?.title ?? "a bed";
    case "field":
      return tree?.plots.find((p) => p.slug === v.plot)?.title ?? "a field";
    case "farmer":
      return "a person";
    case "theme":
      return `#${v.slug}`;
    case "list":
      return v.which === "seedbed" ? "Seedbed" : v.which === "harvests" ? "Harvests" : "Compost";
    case "workflows":
      return "Harvests";
    case "practice":
      return "Cuttings";
    default:
      return v.kind.charAt(0).toUpperCase() + v.kind.slice(1);
  }
}
