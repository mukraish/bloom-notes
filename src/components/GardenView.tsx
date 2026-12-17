// The Garden: every seed drawn as a plant in its bed, with the Gardener's
// nudges about the ones that need you.

import { useEffect, useMemo, useState } from "react";
import { api } from "../lib/api";
import type { Condition, GardenTree, GardenViewData, Nudge, NudgeAction, Plant, Stage } from "../lib/types";
import { PlantSprite } from "./PlantSprite";

const CONDITIONS: { id: Condition; label: string; hint: string }[] = [
  { id: "thriving", label: "Thriving", hint: "Looked after recently" },
  { id: "thirsty", label: "Thirsty", hint: "Open sprouts, not edited in a week" },
  { id: "wilting", label: "Wilting", hint: "Open sprouts, untouched for 3 weeks, or overdue" },
  { id: "rotting", label: "Rotting", hint: "Untouched for 2 months, or long overdue" },
  { id: "overgrown", label: "Overgrown", hint: "Too long, cluttered, or a duplicate: needs pruning" },
  { id: "gone-to-seed", label: "Gone to seed", hint: "All done: ready to compost" },
  { id: "dormant", label: "Dormant", hint: "Resting; nothing to do" },
];

const STAGE_LABEL: Record<Stage, string> = {
  seed: "Seed",
  seedling: "Seedling",
  sprouting: "Sprouting",
  growing: "Growing",
  budding: "Budding",
  bloomed: "Bloomed",
};

const ACTION_LABEL: Record<NudgeAction, string> = {
  open: "☀️ Give it sunlight",
  compost: "🍂 Pull it",
  "prune-split": "✂️ Prune into sections",
  "prune-bloomed": "✂️ Clear finished sprouts",
  snooze: "Remind me next week",
};

function hueFor(key: string) {
  let h = 0;
  for (const c of key) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return h;
}

function days(n: number) {
  const d = Math.round(n);
  return d === 0 ? "today" : d === 1 ? "yesterday" : `${d} days ago`;
}

interface Props {
  tree: GardenTree | null;
  onOpen: (id: string) => void;
  onChanged: () => void;
  notify: (msg: string) => void;
}

export function GardenView({ tree, onOpen, onChanged, notify }: Props) {
  const [data, setData] = useState<GardenViewData | null>(null);
  const [filter, setFilter] = useState<Condition | null>(null);
  const [arrange, setArrange] = useState<"beds" | "health">("beds");

  const load = () => api.gardenView().then(setData).catch((e) => notify(`Couldn't read the garden: ${e}`));
  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tree]);

  const titles = useMemo(() => {
    const m = new Map<string, string>();
    for (const p of tree?.plots ?? []) for (const b of p.beds) m.set(`${p.slug}/${b.slug}`, b.title);
    return m;
  }, [tree]);

  if (!data) return <div className="page muted">Walking the garden…</div>;

  const plants = data.plants.filter((p) => !filter || p.condition === filter);
  const counts = new Map<Condition, number>();
  for (const p of data.plants) counts.set(p.condition, (counts.get(p.condition) ?? 0) + 1);

  const act = async (n: Nudge, action: NudgeAction) => {
    try {
      if (action === "open") return onOpen(n.seed_id);
      if (action === "compost") {
        await api.compostSeed(n.seed_id);
        notify("Pulled from the garden. It's in 🍂 Compost if you need it.");
      }
      if (action === "snooze") {
        await api.snooze(n.seed_id, 7);
        notify("I'll remind you next week.");
      }
      if (action === "prune-split") {
        const parts = await api.pruneSplit(n.seed_id);
        notify(`Pruned into ${parts.length} seeds.`);
      }
      if (action === "prune-bloomed") {
        await api.pruneBloomed(n.seed_id);
        notify("Cleared the finished sprouts. Git history keeps them.");
      }
      onChanged();
      load();
    } catch (e) {
      notify(String(e));
    }
  };

  // Group plants by plot and bed, or by condition.
  type Group = { key: string; title: string; subtitle?: string; plants: Plant[] };
  const groups: Group[] = [];
  if (arrange === "beds") {
    const byPlot = new Map<string, Map<string, Plant[]>>();
    for (const p of plants) {
      const plot = p.bed ? (p.plot ?? "topics") : "seedbed";
      const bed = p.bed ?? "seedbed";
      if (!byPlot.has(plot)) byPlot.set(plot, new Map());
      const beds = byPlot.get(plot)!;
      beds.set(bed, [...(beds.get(bed) ?? []), p]);
    }
    for (const [plot, beds] of byPlot) {
      for (const [bed, list] of beds) {
        groups.push({
          key: `${plot}/${bed}`,
          title: bed === "seedbed" ? "Seedbed" : (titles.get(`${plot}/${bed}`) ?? bed),
          subtitle: bed === "seedbed" ? "Waiting to be sorted" : tree?.plots.find((x) => x.slug === plot)?.title,
          plants: list,
        });
      }
    }
  } else {
    for (const c of CONDITIONS) {
      const list = plants.filter((p) => p.condition === c.id);
      if (list.length) groups.push({ key: c.id, title: c.label, subtitle: c.hint, plants: list });
    }
  }

  return (
    <div className="page garden-page">
      <div className="page-head">
        <div>
          <h1>🌻 Garden</h1>
          <p className="muted">
            Every seed is a plant. Opening one gives it sunlight; editing waters it. Finished sprouts make it bloom.
          </p>
        </div>
        <div className="segmented">
          <button className={arrange === "beds" ? "on" : ""} onClick={() => setArrange("beds")}>
            By bed
          </button>
          <button className={arrange === "health" ? "on" : ""} onClick={() => setArrange("health")}>
            By health
          </button>
        </div>
      </div>

      {data.nudges.length > 0 && (
        <section className="nudges">
          <h2>🪴 Needs tending ({data.nudges.length})</h2>
          {data.nudges.slice(0, 6).map((n) => {
            const plant = data.plants.find((p) => p.id === n.seed_id);
            return (
              <div key={n.seed_id} className={`nudge nudge-${n.condition}`}>
                {plant && (
                  <PlantSprite stage={plant.stage} condition={plant.condition} sunlight={plant.sunlight} water={plant.water} hue={hueFor(plant.bed ?? "")} size={40} />
                )}
                <div className="nudge-body">
                  <p>{n.message}</p>
                  <div className="nudge-actions">
                    {n.actions.map((a) => (
                      <button key={a} className={a === "snooze" ? "ghost small" : "small"} onClick={() => act(n, a)}>
                        {ACTION_LABEL[a]}
                      </button>
                    ))}
                    {n.other_id && (
                      <button className="ghost small" onClick={() => onOpen(n.other_id!)}>
                        Open the other one
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
          {data.nudges.length > 6 && <p className="muted small-text">…and {data.nudges.length - 6} more. Filter by health below to see them.</p>}
        </section>
      )}

      <div className="legend">
        <button className={!filter ? "legend-item on" : "legend-item"} onClick={() => setFilter(null)}>
          All · {data.plants.length}
        </button>
        {CONDITIONS.filter((c) => counts.get(c.id)).map((c) => (
          <button
            key={c.id}
            title={c.hint}
            className={filter === c.id ? "legend-item on" : "legend-item"}
            onClick={() => setFilter(filter === c.id ? null : c.id)}
          >
            <span className={`dot dot-${c.id}`} /> {c.label} · {counts.get(c.id)}
          </button>
        ))}
      </div>

      {data.plants.length === 0 && <p className="muted">Nothing planted yet. Start a seed and it will appear here.</p>}

      <div className="beds-grid">
        {groups.map((g) => (
          <div key={g.key} className={`garden-bed ${g.key === "seedbed/seedbed" ? "nursery" : ""}`}>
            <div className="garden-bed-head">
              <strong>{g.title}</strong>
              {g.subtitle && <span className="muted small-text">{g.subtitle}</span>}
            </div>
            <div className="garden-soil">
              {g.plants.map((p) => (
                <button
                  key={p.id}
                  className={`plant plant-${p.condition}`}
                  onClick={() => onOpen(p.id)}
                  title={[
                    p.title || "Untitled seed",
                    `${STAGE_LABEL[p.stage]} · ${CONDITIONS.find((c) => c.id === p.condition)?.label}`,
                    p.open_sprouts + p.done_sprouts > 0 ? `Sprouts: ${p.done_sprouts}/${p.open_sprouts + p.done_sprouts} done` : "",
                    `Watered ${days(p.days_since_edit)} · Sunlight ${days(p.days_since_visit)}`,
                    ...p.reasons,
                  ]
                    .filter(Boolean)
                    .join("\n")}
                >
                  <PlantSprite stage={p.stage} condition={p.condition} sunlight={p.sunlight} water={p.water} hue={hueFor(p.bed ?? "")} />
                  <span className="plant-label">{p.title || "Untitled"}</span>
                </button>
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
