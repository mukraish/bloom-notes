// The Garden page: a farm you play. Every seed is a plant whose kind shows how
// connected it is and whose soil shows how it's doing. Roots join related
// seeds. A garden can only hold so much: past that, mulch the quiet ones.

import { useEffect, useMemo, useRef, useState } from "react";
import { api } from "../lib/api";
import type { Condition, Form, GardenTree, GardenViewData, Nudge, NudgeAction, Plant, Stage } from "../lib/types";
import { FamilyTree } from "./FamilyTree";
import { IsoValley } from "./IsoValley";
import { MOUND, vitality, type Effect, type Field } from "./FarmScene";
import { ConnectionCard } from "./ConnectionCard";
import { FieldCard } from "./FieldCard";

const CONDITION_LABEL: Record<Condition, string> = {
  thriving: "Thriving",
  thirsty: "Thirsty",
  wilting: "Wilting",
  rotting: "Rotting",
  overgrown: "Overgrown",
  "gone-to-seed": "Gone to seed",
  dormant: "Dormant",
};

const FORM_ICON: Record<Form, string> = { tree: "🌳", flower: "🌸", fruit: "🍉" };
const FORM_LABEL: Record<Form, string> = { tree: "Tree · a hub", flower: "Flower · a few ties", fruit: "Sprout · a loose end" };

/** Notes waiting to be sorted before the Nursery feels crowded. */
const NURSERY_LIMIT = 10;
const STAGE_ORDER: Stage[] = ["bloomed", "budding", "growing", "sprouting", "seedling", "seed"];

const ACTION_LABEL: Record<NudgeAction, string> = {
  open: "☀️ Tend it",
  compost: "🍂 Compost",
  "prune-split": "✂️ Prune",
  "prune-bloomed": "🧺 Pick the fruit",
  snooze: "Later",
  mulch: "🌾 Mulch",
  graft: "🌿 Graft",
};

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const reduceMotion = () => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

function ago(days: number) {
  const d = Math.round(days);
  return d <= 0 ? "today" : d === 1 ? "yesterday" : d < 30 ? `${d} days ago` : `${Math.round(d / 30)} months ago`;
}

function shortDate(iso: string) {
  const d = new Date(`${iso}T12:00:00`);
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

/** 0–100: how the garden as a whole is doing. */
function gardenHealth(plants: Plant[]) {
  if (!plants.length) return 100;
  return Math.round((plants.reduce((n, p) => n + vitality(p), 0) / plants.length) * 100);
}

function mood(score: number) {
  return score >= 80 ? "🌻 Flourishing" : score >= 62 ? "🌿 Doing well" : score >= 45 ? "🍂 Needs care" : "🥀 Struggling";
}

/** Every finished sprout is fruit; fruit levels the gardener up. */
function level(fruit: number) {
  const lv = Math.floor(Math.sqrt(fruit / 2)) + 1;
  const from = 2 * (lv - 1) ** 2;
  const to = 2 * lv ** 2;
  return { lv, progress: (fruit - from) / (to - from), toNext: to - fruit };
}

interface Props {
  tree: GardenTree | null;
  onOpen: (id: string) => void;
  onChanged: () => void;
  notify: (msg: string) => void;
}

export function GardenView({ tree, onOpen, onChanged, notify }: Props) {
  const [fieldOpen, setFieldOpen] = useState<string | null>(() => new URLSearchParams(window.location.search).get("field"));
  const [data, setData] = useState<GardenViewData | null>(null);
  // The tabs at the top, or one condition from the counts under the farm ("is:wilting").
  const [filter, setFilter] = useState<"all" | "attention" | "thriving" | `is:${Plant["condition"]}`>("all");
  const [pickedId, setPickedId] = useState<string | null>(null);
  const [hover, setHover] = useState<{ p: Plant; x: number; y: number } | null>(null);
  const [logOpen, setLogOpen] = useState(true);
  const [pileOpen, setPileOpen] = useState(false);
  const [link, setLink] = useState<{ a: string; b: string } | null>(null);
  const [connectOpen, setConnectOpen] = useState(false);
  // Signs for every plant: the Gardener labels any that need one, in the background.
  useEffect(() => {
    api.labelPlants().catch(() => undefined);
  }, []);
  const [graftOpen, setGraftOpen] = useState(false);
  const [effect, setEffect] = useState<Effect | null>(null);
  const [busy, setBusy] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState({ w: 1000, h: 500 });
  // Garden (the farm) or Tree (how notes hang together, like Airflow's graph
  // view). Remembered between visits.
  const [display, setDisplayState] = useState<"garden" | "tree">(() => (localStorage.getItem("bloom-garden-display") === "lineage" || localStorage.getItem("bloom-garden-display") === "tree" ? "tree" : "garden"));
  const setDisplay = (d: "garden" | "tree") => {
    localStorage.setItem("bloom-garden-display", d);
    setDisplayState(d);
  };
  const [names, setNames] = useState(false);
  useEffect(() => {
    scrollRef.current?.scrollTo(0, 0);
  }, [display]);
  // 1 shows the whole farm; more zooms in. Remembered between visits.
  const [zoom, setZoomState] = useState<number>(() => Math.min(4, Math.max(1, Number(localStorage.getItem("bloom-farm-zoom")) || 1)));
  const setZoom = (z: number) => {
    localStorage.setItem("bloom-farm-zoom", String(z));
    setZoomState(z);
  };
  const [roots, setRootsState] = useState<"mine" | "all">(() => (localStorage.getItem("bloom-farm-roots") === "mine" ? "mine" : "all"));
  const setRoots = (r: "mine" | "all") => {
    localStorage.setItem("bloom-farm-roots", r);
    setRootsState(r);
  };
  const [showMulch, setShowMulch] = useState(false);

  // The visible area, so zooming keeps the point under the pointer still.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      const w = el.clientWidth;
      const h = el.clientHeight;
      setBox((b) => (Math.abs(b.w - w) < 2 && Math.abs(b.h - h) < 2 ? b : { w, h }));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [data === null]);

  const z = zoom;
  const zoomTo = (next: number, cx = box.w / 2, cy = box.h / 2) => {
    const el = scrollRef.current;
    const nz = Math.max(1, Math.min(4, next));
    if (!el) return setZoom(nz);
    const k = nz / z;
    const x = el.scrollLeft + cx;
    const y = el.scrollTop + cy;
    setZoom(nz);
    requestAnimationFrame(() => {
      el.scrollLeft = x * k - cx;
      el.scrollTop = y * k - cy;
    });
  };
  const zoomRef = useRef(zoomTo);
  zoomRef.current = zoomTo;

  // ⌘/Ctrl + wheel and trackpad pinch zoom around the pointer; a plain wheel pans.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const wheel = (e: WheelEvent) => {
      const r = el.getBoundingClientRect();
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        zoomRef.current(zRef.current * Math.exp(-e.deltaY * 0.01), e.clientX - r.left, e.clientY - r.top);
      } else if (Math.abs(e.deltaY) > Math.abs(e.deltaX) && el.scrollHeight <= el.clientHeight + 1) {
        e.preventDefault();
        el.scrollLeft += e.deltaY;
      }
    };
    // Safari / the desktop app's webview report pinches as gestures
    let start = 1;
    const gStart = (e: Event) => {
      e.preventDefault();
      start = zRef.current;
    };
    const gChange = (e: Event) => {
      e.preventDefault();
      const g = e as Event & { scale: number; clientX: number; clientY: number };
      const r = el.getBoundingClientRect();
      zoomRef.current(start * g.scale, g.clientX - r.left, g.clientY - r.top);
    };
    el.addEventListener("wheel", wheel, { passive: false });
    el.addEventListener("gesturestart", gStart);
    el.addEventListener("gesturechange", gChange);
    return () => {
      el.removeEventListener("wheel", wheel);
      el.removeEventListener("gesturestart", gStart);
      el.removeEventListener("gesturechange", gChange);
    };
  }, [data === null]);
  const zRef = useRef(z);
  zRef.current = z;

  // Drag the farm to move around it (a click without moving still picks).
  const drag = useRef<{ x: number; y: number; left: number; top: number; moved: boolean } | null>(null);
  const onPointerDown = (e: React.PointerEvent) => {
    const el = scrollRef.current;
    if (!el || e.button !== 0) return;
    drag.current = { x: e.clientX, y: e.clientY, left: el.scrollLeft, top: el.scrollTop, moved: false };
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const d = drag.current;
    const el = scrollRef.current;
    if (!d || !el) return;
    if (!d.moved && Math.hypot(e.clientX - d.x, e.clientY - d.y) < 5) return;
    d.moved = true;
    el.classList.add("panning");
    el.scrollLeft = d.left - (e.clientX - d.x);
    el.scrollTop = d.top - (e.clientY - d.y);
  };
  const onPointerUp = () => {
    scrollRef.current?.classList.remove("panning");
    if (drag.current?.moved) {
      // swallow the click that ends a drag
      const stop = (ev: Event) => {
        ev.stopPropagation();
        ev.preventDefault();
      };
      window.addEventListener("click", stop, { capture: true, once: true });
      setTimeout(() => window.removeEventListener("click", stop, { capture: true }), 50);
    }
    drag.current = null;
  };

  const load = () => api.gardenView().then(setData).catch((e) => notify(`Couldn't walk the garden: ${e}`));
  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tree]);

  const nudges = useMemo(() => new Map((data?.nudges ?? []).map((n) => [n.seed_id, n])), [data]);
  const byId = useMemo(() => new Map((data?.plants ?? []).map((p) => [p.id, p])), [data]);
  const suggested = useMemo(() => new Set(data?.mulch_suggestions ?? []), [data]);
  const harvestInfo = useMemo(() => {
    const hs = tree?.harvests ?? [];
    const newest = hs.reduce<string | null>((m, h) => (!m || h.created > m ? h.created : m), null);
    return { count: hs.length, newest };
  }, [tree]);
  const picked = pickedId ? (byId.get(pickedId) ?? null) : null;
  // Ties show for the plant you click, not the one under the pointer.
  const focus = pickedId;

  // Seeds tied to the one in focus, either way round.
  const tied = useMemo(() => {
    const out = new Set<string>();
    if (!focus || !data) return out;
    for (const p of data.plants) {
      if (p.id === focus) p.links.forEach((l) => (roots === "all" || l.manual) && out.add(l.id));
      else if (p.links.some((l) => l.id === focus && (roots === "all" || l.manual))) out.add(p.id);
    }
    return out;
  }, [focus, data, roots]);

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
    // Relevance: the most important plant decides a bed's place, the beds a field's.
    const weight = (ps: Plant[]) => Math.max(0, ...ps.map((p) => p.importance));
    const out: Field[] = [...byPlot.entries()].map(([plot, beds]) => {
      const def = data.fields?.find((f) => f.slug === plot);
      return {
        key: plot,
        title: plotTitle(plot),
        place: plot === "nursery" ? "nw" : def?.place,
        limit: plot === "nursery" ? NURSERY_LIMIT : (def?.limit ?? null),
        size: plot === "nursery" ? [...beds.values()].flat().length : beds.size,
        beds: [...beds.entries()]
          .map(([bed, plants]) => ({
            key: bed,
            title: plot === "nursery" ? "Not sorted yet" : bedTitle(plot, bed),
            plants: [...plants].sort((a, b) => b.importance - a.importance || STAGE_ORDER.indexOf(a.stage) - STAGE_ORDER.indexOf(b.stage)),
          }))
          .sort((a, b) => weight(b.plants) - weight(a.plants)),
      };
    });
    // Most relevant field first: the strategy's own order, the Nursery last.
    const rank = (f: Field) => (f.key === "nursery" ? 99 : (data.fields?.findIndex((x) => x.slug === f.key) ?? -1) + 1 || 50);
    return out.sort((a, b) => rank(a) - rank(b));
  }, [data, tree]);

  // Keyboard: the handler is refreshed every render, the listener set once.
  const keys = useRef<(e: KeyboardEvent) => void>(() => {});
  const [helpOpen, setHelpOpen] = useState(false);
  useEffect(() => {
    const on = (e: KeyboardEvent) => keys.current(e);
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, []);

  if (!data) return <div className="page muted">Walking the garden…</div>;

  const needsYou = (p: Plant) => vitality(p) < 0.5 || nudges.has(p.id);
  const dimmed = (p: Plant) => {
    if (focus && p.id !== focus && !tied.has(p.id)) return true;
    if (filter.startsWith("is:")) return p.condition !== filter.slice(3);
    return filter === "attention" ? !needsYou(p) : filter === "thriving" ? needsYou(p) : false;
  };

  const show = (id: string) => {
    setFieldOpen(null);
    setPickedId(id);
    setGraftOpen(false);
    document.getElementById(`plant-${id}`)?.scrollIntoView({ behavior: "smooth", inline: "center", block: "nearest" });
  };

  /** Plays the action's animation where it happens, then does it. */
  const play = async (fx: Effect | null, work: () => Promise<string | void>) => {
    if (busy) return;
    setBusy(true);
    try {
      if (fx && !reduceMotion()) {
        setEffect(fx);
        await sleep(850);
      }
      const msg = await work();
      if (msg) notify(msg);
      onChanged();
      await load();
    } catch (e) {
      notify(String(e));
    } finally {
      setEffect(null);
      setBusy(false);
    }
  };

  const name = (p: Plant | undefined) => `“${p?.title || "Untitled seed"}”`;

  const act = (id: string, action: NudgeAction, other?: string | null) => {
    const p = byId.get(id);
    switch (action) {
      case "open":
        if (!reduceMotion()) setEffect({ id, kind: "sun" });
        setTimeout(() => onOpen(id), reduceMotion() ? 0 : 450);
        return;
      case "mulch":
        setPickedId(null);
        return play({ id, kind: "mulch", label: "🌾 resting" }, async () => {
          await api.mulchSeeds([id], true);
          return `${name(p)} is resting under mulch. Write in it any time to wake it up.`;
        });
      case "compost":
        setPickedId(null);
        return play({ id, kind: "compost" }, async () => {
          await api.compostSeed(id);
          return `${name(p)} went to the compost. It's in 🍂 Compost if you need it.`;
        });
      case "graft":
        if (!other) return setGraftOpen(true);
        setPickedId(other);
        return play({ id, kind: "graft", label: "🌿 grafted" }, async () => {
          await api.graftSeed(id, other);
          return `Grafted ${name(p)} into ${name(byId.get(other))}. One place for this work now.`;
        });
      case "snooze":
        return play(null, async () => {
          await api.snooze(id, 7);
          return "I'll remind you next week.";
        });
      case "prune-split":
        return play({ id, kind: "harvest", label: "✂️" }, async () => `Pruned into ${(await api.pruneSplit(id)).length} seeds.`);
      case "prune-bloomed":
        return play({ id, kind: "harvest", label: `+${p?.done_sprouts ?? ""} 🍎` }, async () => {
          await api.pruneBloomed(id);
          return "Fruit picked: finished sprouts cleared (git history keeps them).";
        });
    }
  };

  const mulchSuggested = () => {
    const ids = data.mulch_suggestions;
    if (!ids.length) return;
    setPickedId(null);
    play({ id: ids[0], kind: "mulch", label: `🌾 ${ids.length} resting` }, async () => {
      await api.mulchSeeds(ids, true);
      return `Mulched ${ids.length} quiet seeds. The garden has room to breathe.`;
    });
  };

  const wake = (id: string) =>
    play(null, async () => {
      await api.mulchSeeds([id], false);
      return "Back in the garden.";
    });


  const pickPlant = (p: Plant) => {
    setFieldOpen(null);
    setPickedId(p.id === pickedId ? null : p.id);
    setGraftOpen(false);
  };
  const pickLink = (a: string, b: string) => {
    setFieldOpen(null);
    setPickedId(null);
    setPileOpen(false);
    setLink({ a, b });
  };
  const pickField = (key: string) => {
    setPickedId(null);
    setLink(null);
    setPileOpen(false);
    setFieldOpen(key === fieldOpen ? null : key);
  };

  // Every plant in the order you see them: field by field, bed by bed.
  const order = fields.flatMap((f) => f.beds.flatMap((b) => b.plants)).filter((p) => !dimmed(p) || p.id === pickedId);
  keys.current = (e: KeyboardEvent) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const t = e.target as HTMLElement | null;
    if (t && (t.closest("input, textarea, select, [contenteditable='true']") || t.isContentEditable)) return;
    const k = e.key;
    const handled = () => e.preventDefault();
    if (k === "Escape") {
      // Close the top-most thing that's open, one at a time.
      if (helpOpen) setHelpOpen(false);
      else if (graftOpen) setGraftOpen(false);
      else if (connectOpen) setConnectOpen(false);
      else if (link) setLink(null);
      else if (pileOpen) setPileOpen(false);
      else if (fieldOpen) setFieldOpen(null);
      else if (pickedId) setPickedId(null);
      else if (filter !== "all") setFilter("all");
      else return;
      return handled();
    }
    if (k === "ArrowRight" || k === "ArrowLeft" || k === "j" || k === "k") {
      if (!order.length) return;
      const i = order.findIndex((p) => p.id === pickedId);
      const step = k === "ArrowRight" || k === "j" ? 1 : -1;
      const next = i < 0 ? (step > 0 ? order[0] : order[order.length - 1]) : order[(i + step + order.length) % order.length];
      setFieldOpen(null);
      setLink(null);
      setGraftOpen(false);
      setPickedId(next.id);
      return handled();
    }
    if (k === "Enter" || k === "o") {
      if (!pickedId) return;
      act(pickedId, "open");
      return handled();
    }
    const map: Record<string, () => void> = {
      g: () => setDisplay("garden"),
      t: () => setDisplay("tree"),
      n: () => setNames(!names),
      l: () => setRoots(roots === "all" ? "mine" : "all"),
      a: () => setLogOpen(!logOpen),
      "1": () => setFilter("all"),
      "2": () => setFilter("attention"),
      "3": () => setFilter("thriving"),
      "+": () => display === "garden" && zoomTo(z * 1.25),
      "=": () => display === "garden" && zoomTo(z * 1.25),
      "-": () => display === "garden" && zoomTo(z / 1.25),
      "0": () => display === "garden" && zoomTo(1),
      "?": () => setHelpOpen(!helpOpen),
    };
    const f = map[k];
    if (!f) return;
    f();
    handled();
  };

  // A full Parked or Archive is fine: only the fields you work in crowd the farm.
  const total = data.plants.length - (data.resting ?? 0);
  const crowded = fields.filter((f) => f.limit != null && (f.size ?? 0) > f.limit);
  const over = total - data.capacity;
  const score = gardenHealth(data.plants);
  const fruit = data.plants.reduce((n, p) => n + p.done_sprouts, 0) + data.mulch.reduce((n, p) => n + p.done_sprouts, 0);
  const lvl = level(fruit);
  const counts = (["thriving", "thirsty", "wilting", "rotting"] as const).map((c) => [c, data.plants.filter((p) => p.condition === c).length] as const);
  const pickedNudge = picked ? nudges.get(picked.id) : undefined;

  /** The one thing to do about the picked plant. */
  const primary = (p: Plant): [NudgeAction, string | null] => {
    const n = nudges.get(p.id);
    if (n?.actions.includes("graft") && n.other_id) return ["graft", n.other_id];
    if (n?.actions.includes("prune-split")) return ["prune-split", null];
    if (n?.actions.includes("prune-bloomed")) return ["prune-bloomed", null];
    if (p.condition === "gone-to-seed") return ["compost", null];
    if (p.condition === "dormant") return ["mulch", null];
    return ["open", null];
  };

  return (
    <div className="farm-page">
      <div className="farm-hud">
        <div className="farm-hud-title">
          <h1>🌻 Garden</h1>
          <div className="hud-meter" title="How the whole garden is doing">
            <div className="hud-meter-label">
              <span>{mood(score)}</span>
              <strong>{score}</strong>
            </div>
            <div className="hud-bar">
              <div style={{ width: `${score}%`, background: score >= 62 ? "#62b851" : score >= 45 ? "#e3b53a" : "#d0602b" }} />
            </div>
          </div>
          <div className={`hud-chip ${over > 0 ? "over" : ""}`} title="Active seeds, and how many the garden holds comfortably">
            🌱 {total}
            <span className="muted"> / {data.capacity}</span>
          </div>
          <div className="hud-level" title={`${lvl.toNext} more finished sprouts to level ${lvl.lv + 1}`}>
            <span className="hud-level-badge">Lv {lvl.lv}</span>
            <div className="hud-bar small">
              <div style={{ width: `${Math.round(lvl.progress * 100)}%` }} />
            </div>
            <span className="muted">🍎 {fruit}</span>
          </div>
        </div>
        <div className="segmented">
          {(["all", "attention", "thriving"] as const).map((f) => (
            <button key={f} className={filter === f ? "on" : ""} onClick={() => setFilter(f)}>
              {f === "all" ? "Everything" : f === "attention" ? "Needs you" : "Flourishing"}
            </button>
          ))}
        </div>
      </div>

      {crowded.length > 0 && (
        <div className="farm-alert crowded">
          <span className="farm-alert-icon">🧺</span>
          <div>
            {crowded.map((f) => (
              <div key={f.key}>
                <strong>{f.title} is crowded:</strong>{" "}
                {f.key === "nursery"
                  ? `${f.size} notes are waiting to be sorted (about ${f.limit} is plenty). Tend them so they find a bed.`
                  : `${f.size} beds, where about ${f.limit} is plenty. Move the least valuable to ${data.fields?.find((x) => x.rests)?.title ?? "a resting field"} so the rest get done.`}
              </div>
            ))}
          </div>
          <button className="ghost" onClick={() => pickField(crowded[0].key)}>
            Open {crowded[0].title}
          </button>
        </div>
      )}
      {over > 0 && (
        <div className="farm-alert">
          <span className="farm-alert-icon">🌾</span>
          <div>
            <strong>The garden is overcrowded.</strong> {total} seeds are growing and it holds {data.capacity} comfortably, so the ones that
            matter get lost. Rest the {data.mulch_suggestions.length} quietest under mulch; they come back when you write in them.
          </div>
          <button onClick={mulchSuggested} disabled={busy || !data.mulch_suggestions.length}>
            Mulch {data.mulch_suggestions.length}
          </button>
          <button className={`ghost ${showMulch ? "on" : ""}`} onClick={() => setShowMulch(!showMulch)} title="Fade them on the farm, so you can see which">
            {showMulch ? "Hide them" : "Which ones?"}
          </button>
        </div>
      )}

      <div className={`farm-stage ${display === "tree" ? "lineage" : ""} ${picked ? "picked" : ""}`}>
        <div className="farm-tools" onPointerDown={(e) => e.stopPropagation()}>
          <div className="farm-zoom farm-views" role="tablist" aria-label="View">
            <button role="tab" aria-selected={display === "garden"} className={display === "garden" ? "on" : ""} title="Your work as a farm you tend" onClick={() => setDisplay("garden")}>
              🌻 Garden
            </button>
            <button role="tab" aria-selected={display === "tree"} className={display === "tree" ? "on" : ""} title="How your notes hang together: field → bed → note, with ties" onClick={() => setDisplay("tree")}>
              🌳 Tree
            </button>
          </div>
          {display === "garden" && (
            <div className="farm-zoom" role="group" aria-label="Zoom">
              <button title="Zoom out (⌘ scroll or pinch)" onClick={() => zoomTo(z / 1.25)} disabled={z <= 1}>
                −
              </button>
              <button className="farm-zoom-level" title="See the whole farm" onClick={() => setZoom(1)}>
                {z <= 1 ? "Whole farm" : `${Math.round(z * 100)}%`}
              </button>
              <button title="Zoom in (⌘ scroll or pinch)" onClick={() => zoomTo(z * 1.25)} disabled={z >= 4}>
                +
              </button>
            </div>
          )}
          {display === "garden" && (
            <div className="farm-zoom" role="group" aria-label="Names">
              <button className={names ? "on" : ""} onClick={() => setNames(!names)} title="Show every plant's name">
                Names
              </button>
            </div>
          )}
          <div className="farm-zoom" role="group" aria-label="Ties">
            <span className="farm-tools-label">Ties</span>
            <button className={roots === "mine" ? "on" : ""} title="When you pick a plant: only the ties you made ([[links]], saved connections)" onClick={() => setRoots("mine")}>
              Yours
            </button>
            <button className={roots === "all" ? "on" : ""} title="When you pick a plant: every tie, including ones the Gardener found because the notes are about similar things" onClick={() => setRoots("all")}>
              All
            </button>
          </div>
        </div>
        <div
          className="farm-scroll"
          ref={scrollRef}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerLeave={onPointerUp}
          data-lineage={display === "tree" ? "" : undefined}
          data-zoomed={display === "garden" && z > 1 ? "" : undefined}
        >
          {total === 0 && data.mulch.length === 0 ? (
            <div className="farm-empty">Nothing planted yet. Start a seed and it will sprout here.</div>
          ) : display === "tree" ? (
            <FamilyTree
              fields={fields}
              highlight={pickedId}
              focus={focus}
              dimmed={dimmed}
              roots={roots}
              onPick={pickPlant}
              onHover={(p, x, y) => setHover(p ? { p, x, y } : null)}
              onFieldPick={pickField}
              onLinkPick={pickLink}
            />
          ) : (
            <IsoValley
              fields={fields}
              nudges={nudges}
              highlight={pickedId}
              focus={focus}
              dimmed={dimmed}
              roots={roots}
              names={names}
              effect={effect}
              mulchCount={data.mulch.length}
              onMulchPile={() => setPileOpen(true)}
              suggested={over > 0 && showMulch ? suggested : new Set()}
              size={z > 1 ? { w: Math.round(box.w * z), h: Math.round(box.h * z) } : null}
              onPick={pickPlant}
              onHover={(p, x, y) => setHover(p ? { p, x, y } : null)}
              onFieldPick={pickField}
              onLinkPick={pickLink}
              harvests={harvestInfo}
            />
          )}
        </div>
          <div className="farm-counts">
            {counts.map(([c, n]) => (
              <span
                key={c}
                role="button"
                aria-pressed={filter === `is:${c}`}
                title={filter === `is:${c}` ? "Show everything again" : `Show only the ${CONDITION_LABEL[c].toLowerCase()} ones`}
                className={`${n === 0 ? "zero" : ""} ${filter === `is:${c}` ? "on" : ""}`}
                onClick={() => n > 0 && setFilter(filter === `is:${c}` ? "all" : `is:${c}`)}
              >
                <i style={{ background: MOUND[c] }} /> {n} {CONDITION_LABEL[c].toLowerCase()}
              </span>
            ))}
          </div>

        <aside className={`quest-log ${logOpen ? "open" : ""}`}>
          <button className="quest-toggle" onClick={() => setLogOpen(!logOpen)}>
            🔔 Needs attention {data.nudges.length > 0 && <span className="count attention">{data.nudges.length}</span>}
          </button>
          {logOpen && (
            <div className="quest-list">
              {data.nudges.length === 0 && <p className="quest-done">✨ Every plant is happy. Nice work, gardener.</p>}
              {data.nudges.map((n: Nudge) => (
                <div
                  key={n.seed_id}
                  className={`quest quest-${n.condition} ${pickedId === n.seed_id ? "on" : ""}`}
                  onClick={() => show(n.seed_id)}
                >
                  <p>{n.message}</p>
                  <div className="nudge-actions">
                    {n.actions.map((a) => (
                      <button
                        key={a}
                        className={`small action-${a} ${a === "snooze" ? "ghost" : ""}`}
                        disabled={busy}
                        onClick={(e) => {
                          e.stopPropagation();
                          act(n.seed_id, a, n.other_id);
                        }}
                      >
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
          <div className={`plant-card cond-${picked.condition}`}>
            <div className="plant-card-head" style={{ backgroundImage: `linear-gradient(135deg, ${MOUND[picked.condition]}33, transparent)` }}>
              <div className="plant-card-icon">{picked.stage === "seed" || picked.stage === "seedling" ? "🌰" : FORM_ICON[picked.form]}</div>
              <div className="plant-card-heading">
                <h3 className="plant-card-title">{picked.title || "Untitled seed"}</h3>
                <div className="plant-card-meta">
                  <span className="pill cond-pill" style={{ background: MOUND[picked.condition] }}>
                    {CONDITION_LABEL[picked.condition]}
                  </span>
                  <span className="pill">{FORM_LABEL[picked.form]}</span>
                  <span className="pill" title="Its sign in the garden">🪧 {picked.label}</span>
                </div>
              </div>
              <button className="ghost small close" onClick={() => setPickedId(null)} aria-label="Close">
                ✕
              </button>
            </div>

            <p className="plant-card-summary">{picked.summary}</p>

            <div className="plant-quest">
              <div className="plant-quest-label">Next step</div>
              <p>{picked.next_step}</p>
              {(() => {
                const [a, other] = primary(picked);
                return (
                  <button disabled={busy} onClick={() => act(picked.id, a, other)}>
                    {a === "graft" && other ? `🌿 Graft into ${name(byId.get(other))}` : ACTION_LABEL[a]}
                  </button>
                );
              })()}
            </div>

            {picked.open_items.length > 0 && (
              <details className="plant-fold" open={picked.open_items.some((s) => s.overdue)}>
                <summary>🌱 Open sprouts <span className="count">{picked.open_items.length}</span></summary>
                <ul className="plant-sprouts">
                  {picked.open_items.slice(0, 5).map((s, i) => (
                    <li key={i} className={s.overdue ? "overdue" : ""}>
                      <span>{s.text.replace(/\[([^\]]+)\]\((?:person|theme|jira|date):[^)]*\)/g, "$1")}</span>
                      {s.due && <span className="due">{s.overdue ? "⏰ " : ""}{shortDate(s.due)}</span>}
                    </li>
                  ))}
                </ul>
                {picked.open_items.length > 5 && <p className="muted small-text">and {picked.open_items.length - 5} more</p>}
              </details>
            )}

            <details className="plant-fold">
              <summary>🪢 Ties <span className="count">{picked.links.length + picked.tickets.length + (picked.meeting ? 1 : 0)}</span></summary>
              {picked.connections === 0 && <p className="muted small-text">Nothing connects to it yet.</p>}
              <div className="plant-roots">
                {picked.links.map((l) => {
                  const other = byId.get(l.id);
                  return (
                    <span key={l.id} className="root-link">
                      <button className="root-chip" onClick={() => show(l.id)} disabled={!other} title={other ? other.summary : "Resting under mulch"}>
                        <i style={{ background: other ? MOUND[other.condition] : "#c9b48a" }} />
                        {l.title || "Untitled seed"}
                        {l.kind && <em className="root-kind"> · {l.kind}</em>}
                      </button>
                      {!l.manual && !l.why && l.because && <span className="root-because">similar topic: {l.because}</span>}
                      <button className="link-button small-text" title={l.why || "Say why they're connected"} onClick={() => setLink({ a: picked.id, b: l.id })}>
                        {l.why || l.kind ? "🪢" : "＋ why"}
                      </button>
                    </span>
                  );
                })}
                {picked.tickets.map((t) => (
                  <span key={t} className="root-chip ticket">
                    🎫 {t}
                  </span>
                ))}
                {picked.meeting && <span className="root-chip ticket">📅 {picked.meeting}</span>}
              </div>
              <button className="link-button small-text" onClick={() => setConnectOpen(!connectOpen)}>
                🪢 Connect to another note…
              </button>
              {connectOpen && (
                <select
                  className="connect-pick"
                  value=""
                  onChange={(e) => {
                    if (!e.target.value) return;
                    setLink({ a: picked.id, b: e.target.value });
                    setConnectOpen(false);
                  }}
                >
                  <option value="">Pick a note…</option>
                  {(data?.plants ?? [])
                    .filter((o) => o.id !== picked.id && !picked.links.some((l) => l.id === o.id))
                    .sort((x, y) => (x.title || "").localeCompare(y.title || ""))
                    .map((o) => (
                      <option key={o.id} value={o.id}>
                        {o.label} · {o.title || "Untitled seed"}
                      </option>
                    ))}
                </select>
              )}
            </details>

            <details className="plant-fold">
              <summary>☀️ Care <span className="muted small-text">opened {ago(picked.days_since_visit)} · edited {ago(picked.days_since_edit)}</span></summary>
              <div className="meters">
                <Meter label="☀️ Sunlight" value={picked.sunlight} hint={`opened ${ago(picked.days_since_visit)}`} />
                <Meter label="💧 Water" value={picked.water} hint={`edited ${ago(picked.days_since_edit)}`} />
              </div>
            </details>

            <div className="plant-card-actions">
              <button className="small" disabled={busy} onClick={() => act(picked.id, "open")}>
                ☀️ Open note
              </button>
              <details className="plant-more">
                <summary>More…</summary>
                <div className="plant-more-menu">
              <button className="small" disabled={busy} onClick={() => act(picked.id, "mulch")} title="Rest it off the farm until you write in it again">
                🌾 Mulch
              </button>
              <button className="small" disabled={busy || picked.links.length === 0} onClick={() => setGraftOpen(!graftOpen)} title="Merge it into a related seed">
                🌿 Graft
              </button>
              <button className="small compost" disabled={busy} onClick={() => act(picked.id, "compost")}>
                🍂 Compost
              </button>
                </div>
              </details>
            </div>
            {graftOpen && (
              <div className="graft-picker">
                <p className="small-text">Graft {name(picked)} into…</p>
                {picked.links
                  .filter((l) => byId.has(l.id))
                  .map((l) => (
                    <button key={l.id} className="ghost small" onClick={() => act(picked.id, "graft", l.id)}>
                      🌿 {l.title || "Untitled seed"} <span className="muted">{Math.round(l.score * 100)}% alike</span>
                    </button>
                  ))}
              </div>
            )}
            {pickedNudge && <p className="plant-card-nudge">{pickedNudge.message}</p>}
          </div>
        )}

        {pileOpen && (
          <div className="plant-card pile-card">
            <div className="plant-card-head">
              <div className="plant-card-icon">🌾</div>
              <div className="plant-card-heading">
                <h3 className="plant-card-title">The mulch heap</h3>
                <p className="muted small-text">Resting seeds don't wilt or nag. Write in one, or wake it here, to bring it back.</p>
              </div>
              <button className="ghost small close" onClick={() => setPileOpen(false)} aria-label="Close">
                ✕
              </button>
            </div>
            {data.mulch.length === 0 && <p className="muted">Nothing resting.</p>}
            <ul className="pile-list">
              {data.mulch.map((p) => (
                <li key={p.id}>
                  <span>
                    {FORM_ICON[p.form]} {p.title || "Untitled seed"}
                    <span className="muted small-text"> · {p.open_sprouts} open</span>
                  </span>
                  <button className="small" disabled={busy} onClick={() => wake(p.id)}>
                    Wake up
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}

        {fieldOpen && !picked && !link && (
          <FieldCard
            plot={fieldOpen}
            onClose={() => setFieldOpen(null)}
            onPlant={(id) => {
              setFieldOpen(null);
              show(id);
            }}
            onOpen={onOpen}
            onField={setFieldOpen}
          />
        )}

        {link && (
          <ConnectionCard
            a={link.a}
            b={link.b}
            onClose={() => setLink(null)}
            onOpen={(id) => {
              setLink(null);
              show(id);
            }}
            onSaved={() => {
              load();
              onChanged();
            }}
            notify={notify}
          />
        )}

        {hover && !picked && !link && (
          <div className="farm-tooltip" style={{ left: hover.x + 14, top: hover.y + 14 }}>
            <strong>
              🪧 {hover.p.label}
            </strong>
            <span>{hover.p.title || "Untitled seed"}</span>
            <span>
              <i className="dot" style={{ background: MOUND[hover.p.condition] }} /> {CONDITION_LABEL[hover.p.condition]} · {hover.p.connections}{" "}
              {hover.p.connections === 1 ? "connection" : "connections"}
            </span>
            <span className="muted">{hover.p.next_step}</span>
          </div>
        )}
      </div>

      {helpOpen && (
        <div className="shortcut-help" role="dialog" aria-label="Keyboard shortcuts" onClick={() => setHelpOpen(false)}>
          <div className="shortcut-card" onClick={(e) => e.stopPropagation()}>
            <div className="shortcut-head">
              <strong>⌨️ Garden shortcuts</strong>
              <button className="ghost small" onClick={() => setHelpOpen(false)} aria-label="Close">
                ✕
              </button>
            </div>
            <dl>
              {(
                [
                  ["Esc", "Close what's open (one at a time), then let go of the picked plant"],
                  ["← →  or  j k", "Pick the previous / next plant"],
                  ["Enter  or  o", "Open the picked note"],
                  ["g / t", "Garden view / Tree view"],
                  ["+  −  0", "Zoom in / out / whole farm"],
                  ["n", "Show every plant's name"],
                  ["l", "Ties: yours only ↔ all"],
                  ["1  2  3", "Everything / Needs you / Flourishing"],
                  ["a", "Show or hide Needs attention"],
                  ["?", "This list"],
                ] as const
              ).map(([k, d]) => (
                <div key={k}>
                  <dt>
                    <kbd>{k}</kbd>
                  </dt>
                  <dd>{d}</dd>
                </div>
              ))}
            </dl>
          </div>
        </div>
      )}

      <div className="farm-legend">
        <span>
          <i className="swatch glow" /> <b>Glowing</b>: needs you (see the list)
        </span>
        <span>
          <b>Leaves</b> green when looked after, browning when neglected
        </span>
        <span>
          <b>Dark soil</b>: written in lately · <b>faded</b>: could rest
        </span>
        <span>
          <b>Plants</b> 🌳 a hub · 🌷 a few ties · 🌱 a loose end · colour = its field
        </span>
        <span>
          <b>Roots</b>: click a plant to see what it's tied to (the rest fades), click a label to say what the tie is about · ⌘ scroll to zoom
        </span>
        <span>
          <button className="link-button" onClick={() => setHelpOpen(true)}>
            <kbd>?</kbd> Keyboard shortcuts
          </button>
        </span>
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
