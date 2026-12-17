import { useCallback, useEffect, useState } from "react";
import { api, onBackendEvent } from "./lib/api";
import type { Almanac as AlmanacT, Bed, BedRef, CalendarEvent, GardenerStatus, GardenTree, Seed, Sprout } from "./lib/types";
import { Sidebar, type View } from "./components/Sidebar";
import { Seedbed } from "./components/Seedbed";
import { SoilPanel } from "./components/SoilPanel";
import { BedView, ListView, SproutsView, TodayView } from "./components/Views";
import { Forage } from "./components/Forage";
import { Almanac } from "./components/Almanac";
import { StatusBar } from "./components/StatusBar";
import { GardenView } from "./components/GardenView";
import type { AppAction } from "./editor/slashCommands";

export default function App() {
  const [tree, setTree] = useState<GardenTree | null>(null);
  const [view, setView] = useState<View>({ kind: "today" });
  const [seed, setSeed] = useState<Seed | null>(null);
  const [almanac, setAlmanac] = useState<AlmanacT | null>(null);
  const [status, setStatus] = useState<GardenerStatus | null>(null);
  const [sprouts, setSprouts] = useState<Sprout[]>([]);
  const [showDone, setShowDone] = useState(false);
  const [forageOpen, setForageOpen] = useState(false);
  const [almanacOpen, setAlmanacOpen] = useState(false);
  const [toast, setToast] = useState("");
  const [nudgeCount, setNudgeCount] = useState(0);

  const notify = (msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast(""), 3500);
  };

  const refresh = useCallback(async () => {
    const [t, sp] = await Promise.all([api.gardenTree(), api.sprouts(showDone)]);
    setTree(t);
    setSprouts(sp);
    api.gardenView().then((g) => setNudgeCount(g.nudges.length)).catch(() => undefined);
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

  const plant = useCallback(
    async (event: CalendarEvent | null = null, bed: BedRef | null = null) => {
      const s = await api.createSeed(event === null && bed === null, event, bed);
      setSeed(s);
      setView({ kind: "seed", id: s.id });
      refresh();
    },
    [refresh],
  );

  // ---------------------------------------------------------- startup + events

  useEffect(() => {
    api.getAlmanac().then(setAlmanac);
    api.status().then(setStatus).catch(() => undefined);
    refresh();
  }, [refresh]);

  useEffect(() => {
    const subs = [
      onBackendEvent("garden-changed", () => refresh()),
      onBackendEvent("status-changed", (p) => setStatus(p as GardenerStatus)),
      onBackendEvent("quick-capture", () => plant()),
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
        if (fresh.tended !== seed.tended || fresh.bed !== seed.bed || fresh.body !== seed.body) setSeed(fresh);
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
      } else if (k === "p") {
        e.preventDefault();
        setForageOpen(true);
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
    const saved = await api.saveSeed({ ...seed, soil: { ...seed.soil, event } });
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
  } else if (view.kind === "garden") {
    main = <GardenView tree={tree} onOpen={(id) => open({ kind: "seed", id })} onChanged={refresh} notify={notify} />;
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
      <TodayView tree={tree} onOpen={(id) => open({ kind: "seed", id })} onNotesFor={(e) => plant(e)} onNewSeed={() => plant()} />
    );
  }

  return (
    <div className="app">
      <Sidebar
        tree={tree}
        view={view}
        sproutCount={sprouts.filter((s) => !s.done).length}
        nudgeCount={nudgeCount}
        onNavigate={open}
        onNewSeed={() => plant()}
        onForage={() => setForageOpen(true)}
        onAlmanac={() => setAlmanacOpen(true)}
      />
      <main className="main">
        <div className="main-scroll">{main}</div>
        <StatusBar
          status={status}
          onSync={async () => notify(await api.syncNow().catch((e) => `Sync failed: ${e}`))}
          onTend={() => api.tendNow(null).then(() => notify("Tending the whole garden…"))}
        />
      </main>
      {forageOpen && <Forage onOpen={(id) => open({ kind: "seed", id })} onClose={() => setForageOpen(false)} />}
      {almanacOpen && <Almanac onClose={() => setAlmanacOpen(false)} onSaved={setAlmanac} />}
      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}
