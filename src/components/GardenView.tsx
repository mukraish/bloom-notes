// The Garden page: the farm scene, a quest log of plants that need you, and
// a card for whichever plant you click.

import { useEffect, useMemo, useRef, useState } from "react";
import { api } from "../lib/api";
import type { Condition, GardenTree, GardenViewData, Nudge, NudgeAction, Plant, Stage } from "../lib/types";
import { FarmScene, vitality, type Field } from "./FarmScene";

const CONDITION_LABEL: Record<Condition, string> = {
  thriving: "Thriving",
  thirsty: "Thirsty",
  wilting: "Wilting",
  rotting: "Rotting",
  overgrown: "Overgrown",
  "gone-to-seed": "Gone to seed",
  dormant: "Dormant",
};

const STAGE_LABEL: Record<Stage, string> = {
  seed: "Seed (underground)",
  seedling: "Seedling (underground)",
  sprouting: "Sprouting",
  growing: "Growing",
  budding: "Budding",
  bloomed: "Bloomed",
};

const STAGE_ORDER: Stage[] = ["bloomed", "budding", "growing", "sprouting", "seedling", "seed"];

const ACTION_LABEL: Record<NudgeAction, string> = {
  open: "☀️ Give it sunlight",
  compost: "🍂 Pull it",
  "prune-split": "✂️ Prune into sections",
  "prune-bloomed": "🧺 Pick the fruit",
  snooze: "Later",
};

function ago(days: number) {
  const d = Math.round(days);
  return d <= 0 ? "today" : d === 1 ? "yesterday" : d < 30 ? `${d} days ago` : `${Math.round(d / 30)} months ago`;
}

interface Props {
  tree: GardenTree | null;
  onOpen: (id: string) => void;
  onChanged: () => void;
  notify: (msg: string) => void;
}

export function GardenView({ tree, onOpen, onChanged, notify }: Props) {
  const [data, setData] = useState<GardenViewData | null>(null);
  const [filter, setFilter] = useState<"all" | "attention" | "thriving">("all");
  const [picked, setPicked] = useState<Plant | null>(null);
  const [hover, setHover] = useState<{ p: Plant; x: number; y: number } | null>(null);
  const [logOpen, setLogOpen] = useState(true);
  const scrollRef = useRef<HTMLDivElement>(null);
  const [aspect, setAspect] = useState(2);

  // The scene fills the height; work out how wide it must be to fill the width too.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setAspect(el.clientWidth / Math.max(el.clientHeight, 1)));
    ro.observe(el);
    return () => ro.disconnect();
  }, [data === null]);

  const load = () => api.gardenView().then(setData).catch((e) => notify(`Couldn't walk the garden: ${e}`));
  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tree]);

  const nudges = useMemo(() => new Map((data?.nudges ?? []).map((n) => [n.seed_id, n])), [data]);

  const fields: Field[] = useMemo(() => {
    if (!data) return [];
    const byPlot = new Map<string, Map<string, Plant[]>>();
    for (const p of data.plants) {
      const plot = p.bed ? (p.plot ?? "topics") : "nursery";
      const bed = p.bed ?? "seedbed";
      if (!byPlot.has(plot)) byPlot.set(plot, new Map());
      byPlot.get(plot)!.set(bed, [...(byPlot.get(plot)!.get(bed) ?? []), p]);
    }
    const bedTitle = (plot: string, bed: string) =>
      tree?.plots.find((x) => x.slug === plot)?.beds.find((b) => b.slug === bed)?.title ?? bed.replace(/-/g, " ");
    const plotTitle = (plot: string) =>
      plot === "nursery" ? "Nursery" : (tree?.plots.find((x) => x.slug === plot)?.title ?? plot.replace(/-/g, " "));
    const out: Field[] = [...byPlot.entries()].map(([plot, beds]) => ({
      key: plot,
      title: plotTitle(plot),
      beds: [...beds.entries()].map(([bed, plants]) => ({
        key: bed,
        title: plot === "nursery" ? "Not sorted yet" : bedTitle(plot, bed),
        plants: [...plants].sort((a, b) => STAGE_ORDER.indexOf(a.stage) - STAGE_ORDER.indexOf(b.stage)),
      })),
    }));
    // The nursery sits at the far end.
    return out.sort((a, b) => (a.key === "nursery" ? 1 : b.key === "nursery" ? -1 : 0));
  }, [data, tree]);

  if (!data) return <div className="page muted">Walking the garden…</div>;

  const needsYou = (p: Plant) => vitality(p) < 0.5 || nudges.has(p.id);
  const dimmed = (p: Plant) => (filter === "attention" ? !needsYou(p) : filter === "thriving" ? needsYou(p) : false);

  const act = async (n: Nudge | undefined, id: string, action: NudgeAction) => {
    try {
      if (action === "open") return onOpen(id);
      if (action === "compost") {
        await api.compostSeed(id);
        notify("Pulled from the garden. It's in 🍂 Compost if you need it.");
      }
      if (action === "snooze") {
        await api.snooze(id, 7);
        notify("I'll remind you next week.");
      }
      if (action === "prune-split") notify(`Pruned into ${(await api.pruneSplit(id)).length} seeds.`);
      if (action === "prune-bloomed") {
        await api.pruneBloomed(id);
        notify("Picked the fruit: finished sprouts cleared (git history keeps them).");
      }
      void n;
      setPicked(null);
      onChanged();
      load();
    } catch (e) {
      notify(String(e));
    }
  };

  const total = data.plants.length;
  const attention = data.plants.filter(needsYou).length;
  const fruit = data.plants.reduce((n, p) => n + p.done_sprouts, 0);
  const flowers = data.plants.filter((p) => p.stage === "bloomed").length;
  const pickedNudge = picked ? nudges.get(picked.id) : undefined;

  return (
    <div className="farm-page">
      <div className="farm-hud">
        <div className="farm-hud-title">
          <h1>🌻 Garden</h1>
          <div className="farm-stats">
            <span title="Seeds in the garden">🌱 {total}</span>
            <span title="Bloomed seeds">🌸 {flowers}</span>
            <span title="Finished sprouts (fruit)">🍎 {fruit}</span>
            <span title="Plants that need you" className={attention ? "warn" : ""}>
              🟤 {attention}
            </span>
          </div>
        </div>
        <div className="segmented">
          {(["all", "attention", "thriving"] as const).map((f) => (
            <button key={f} className={filter === f ? "on" : ""} onClick={() => setFilter(f)}>
              {f === "all" ? "Everything" : f === "attention" ? "Needs attention" : "Flourishing"}
            </button>
          ))}
        </div>
      </div>

      <div className="farm-stage">
        <div
          className="farm-scroll"
          ref={scrollRef}
          onWheel={(e) => {
            // A plain scroll wheel pans across the farm.
            if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) e.currentTarget.scrollLeft += e.deltaY;
          }}
        >
          {total === 0 ? (
            <div className="farm-empty">Nothing planted yet. Start a seed and it will sprout here.</div>
          ) : (
            <FarmScene
              fields={fields}
              nudges={nudges}
              highlight={picked?.id ?? null}
              dimmed={dimmed}
              onPick={(p) => setPicked(p)}
              onHover={(p, x, y) => setHover(p ? { p, x, y } : null)}
              aspect={aspect}
            />
          )}
        </div>

        <aside className={`quest-log ${logOpen ? "open" : ""}`}>
          <button className="quest-toggle" onClick={() => setLogOpen(!logOpen)}>
            🪴 To tend {data.nudges.length > 0 && <span className="count attention">{data.nudges.length}</span>}
          </button>
          {logOpen && (
            <div className="quest-list">
              {data.nudges.length === 0 && <p className="muted">Everything's thriving. Nice work, gardener.</p>}
              {data.nudges.map((n) => (
                <div key={n.seed_id} className={`quest quest-${n.condition}`} onMouseEnter={() => setPicked(data.plants.find((p) => p.id === n.seed_id) ?? null)}>
                  <p>{n.message}</p>
                  <div className="nudge-actions">
                    {n.actions.map((a) => (
                      <button key={a} className={a === "snooze" ? "ghost small" : "small"} onClick={() => act(n, n.seed_id, a)}>
                        {ACTION_LABEL[a]}
                      </button>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}
        </aside>

        {picked && (
          <div className="plant-card">
            <button className="ghost small close" onClick={() => setPicked(null)}>
              ✕
            </button>
            <h3 className="plant-card-title">{picked.title || "Untitled seed"}</h3>
            <div className="plant-card-meta">
              <span className="pill">{STAGE_LABEL[picked.stage]}</span>
              <span className={`pill cond cond-${picked.condition}`}>{CONDITION_LABEL[picked.condition]}</span>
            </div>
            <div className="meters">
              <Meter label="☀️ Sunlight" value={picked.sunlight} hint={`opened ${ago(picked.days_since_visit)}`} />
              <Meter label="💧 Water" value={picked.water} hint={`edited ${ago(picked.days_since_edit)}`} />
            </div>
            {picked.open_sprouts + picked.done_sprouts > 0 && (
              <p className="small-text">
                🍎 {picked.done_sprouts} fruit · 🌱 {picked.open_sprouts} still growing
                {picked.overdue_sprouts > 0 && ` · ⏰ ${picked.overdue_sprouts} overdue`}
              </p>
            )}
            {pickedNudge && <p className="plant-card-nudge">{pickedNudge.message}</p>}
            <div className="nudge-actions">
              {(pickedNudge?.actions ?? ["open"]).map((a) => (
                <button key={a} className={a === "snooze" ? "ghost small" : "small"} onClick={() => act(pickedNudge, picked.id, a)}>
                  {ACTION_LABEL[a]}
                </button>
              ))}
              {!pickedNudge && (
                <button className="ghost small" onClick={() => act(undefined, picked.id, "compost")}>
                  {ACTION_LABEL.compost}
                </button>
              )}
            </div>
          </div>
        )}

        {hover && !picked && (
          <div className="farm-tooltip" style={{ left: hover.x + 14, top: hover.y + 14 }}>
            <strong>{hover.p.title || "Untitled seed"}</strong>
            <span>
              {STAGE_LABEL[hover.p.stage]} · {CONDITION_LABEL[hover.p.condition]}
            </span>
          </div>
        )}
      </div>

      <div className="farm-legend">
        <span>
          <i className="swatch" style={{ background: "#4fae5c" }} /> recently looked after
        </span>
        <span>
          <i className="swatch" style={{ background: "#b39a3e" }} /> getting dry
        </span>
        <span>
          <i className="swatch" style={{ background: "#8a5a2b" }} /> needs attention
        </span>
        <span>Underground: new seeds still taking root · 🌸 bloomed · 🍎 a finished sprout · ❗ the Gardener has a suggestion</span>
      </div>
    </div>
  );
}

function Meter({ label, value, hint }: { label: string; value: number; hint: string }) {
  return (
    <div className="meter">
      <div className="meter-label">
        <span>{label}</span>
        <span className="muted">{hint}</span>
      </div>
      <div className="meter-bar">
        <div style={{ width: `${Math.round(value * 100)}%` }} />
      </div>
    </div>
  );
}
