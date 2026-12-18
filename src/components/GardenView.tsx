// The Garden page: a farm you play. Every seed is a plant whose kind shows how
// connected it is and whose soil shows how it's doing. Roots join related
// seeds. A garden can only hold so much: past that, mulch the quiet ones.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "../lib/api";
import type { Condition, Form, GardenTree, GardenViewData, Nudge, NudgeAction, Plant, Stage } from "../lib/types";
import { FarmScene, MOUND, SCENE_HEIGHT, fieldWidth, packFields, vitality, type Effect, type Field } from "./FarmScene";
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
  const [filter, setFilter] = useState<"all" | "attention" | "thriving">("all");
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
  const [aspect, setAspect] = useState(2);
  const [box, setBox] = useState({ w: 1000, h: 500 });
  const [scene, setScene] = useState({ w: 1000, h: 450 });
  const onSize = useCallback((w: number, h: number) => setScene((s) => (s.w === w && s.h === h ? s : { w, h })), []);
  // remembered between visits
  const [zoom, setZoomState] = useState<number | "fit">(() => {
    const z = localStorage.getItem("bloom-farm-zoom");
    return z === "fit" ? "fit" : Number(z) > 0 ? Number(z) : 1;
  });
  const setZoom = (z: number | "fit") => {
    localStorage.setItem("bloom-farm-zoom", String(z));
    setZoomState(z);
  };
  const [roots, setRootsState] = useState<"mine" | "all">(() => (localStorage.getItem("bloom-farm-roots") === "all" ? "all" : "mine"));
  const setRoots = (r: "mine" | "all") => {
    localStorage.setItem("bloom-farm-roots", r);
    setRootsState(r);
  };
  const [showMulch, setShowMulch] = useState(false);

  // The scene fills the height; work out how wide it must be to fill the width too.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      setAspect(el.clientWidth / Math.max(el.clientHeight, 1));
      setBox({ w: el.clientWidth, h: el.clientHeight });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [data === null]);

  // Zoom: 1 fills the height; "fit" shows the whole farm.
  const fit = Math.min(1, box.w / Math.max(1, (box.h * scene.w) / scene.h));
  const z = zoom === "fit" ? 1 : zoom;
  const zoomTo = (next: number, cx = box.w / 2, cy = box.h / 2) => {
    const el = scrollRef.current;
    const nz = Math.max(Math.min(fit, 0.3), Math.min(3, next));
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
  const picked = pickedId ? (byId.get(pickedId) ?? null) : null;
  const focus = hover?.p.id ?? pickedId;

  // Seeds tied to the one in focus, either way round.
  const tied = useMemo(() => {
    const out = new Set<string>();
    if (!focus || !data) return out;
    for (const p of data.plants) {
      if (p.id === focus) p.links.forEach((l) => out.add(l.id));
      else if (p.links.some((l) => l.id === focus)) out.add(p.id);
    }
    return out;
  }, [focus, data]);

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
  const dimmed = (p: Plant) => {
    if (focus && p.id !== focus && !tied.has(p.id)) return true;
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

  // "Fit": the fields wrap onto as many rows as show them largest, like a map.
  const overview = (() => {
    if (zoom !== "fit" || !fields.length) return null;
    let best = { rows: [fields], width: 1, scale: 0 };
    for (let r = 1; r <= Math.min(6, fields.length); r++) {
      const rows = packFields(fields, r);
      const width = Math.max(...rows.map((row) => row.reduce((n, f) => n + fieldWidth(f), 0))) + 60 + (data.mulch.length ? 170 : 0);
      const scale = Math.min(box.w / width, box.h / (rows.length * SCENE_HEIGHT));
      if (scale > best.scale) best = { rows, width, scale };
    }
    return best;
  })();

  const total = data.plants.length;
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

      <div className="farm-stage">
        <div className="farm-tools" onPointerDown={(e) => e.stopPropagation()}>
          <div className="farm-zoom" role="group" aria-label="Zoom">
            <button title="Zoom out (⌘ scroll or pinch)" onClick={() => zoomTo(z / 1.25)} disabled={!!overview || z <= Math.min(fit, 0.3) + 0.001}>
              −
            </button>
            <button className="farm-zoom-level" title="Back to 100%" onClick={() => zoomTo(1)}>
              {overview ? "Map" : `${Math.round(z * 100)}%`}
            </button>
            <button title="Zoom in" onClick={() => (overview ? setZoom(1) : zoomTo(z * 1.25))} disabled={z >= 3}>
              +
            </button>
            <button title="Show the whole farm" className={zoom === "fit" ? "on" : ""} onClick={() => setZoom(zoom === "fit" ? 1 : "fit")}>
              Fit
            </button>
          </div>
          <div className="farm-zoom" role="group" aria-label="Roots">
            <span className="farm-tools-label">Roots</span>
            <button className={roots === "mine" ? "on" : ""} title="Roots you made ([[links]], saved ties), and one bundle per pair of fields. Hover a plant for all of its roots." onClick={() => setRoots("mine")}>
              Yours
            </button>
            <button className={roots === "all" ? "on" : ""} title="Every root, including notes that read alike" onClick={() => setRoots("all")}>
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
          data-map={overview ? "" : undefined}
          style={{ ["--farm-h" as string]: `${Math.round(box.h * z)}px`, ["--farm-pad" as string]: `${Math.max(0, Math.round((box.h - box.h * z) / 2))}px` }}
        >
          {total === 0 && data.mulch.length === 0 ? (
            <div className="farm-empty">Nothing planted yet. Start a seed and it will sprout here.</div>
          ) : (
            overview ? (
              <div className="farm-map" style={{ width: Math.floor(overview.scale * overview.width) }}>
                {overview.rows.map((row, i) => (
                  <FarmScene
                    key={row.map((f) => f.key).join("|")}
                    fields={row}
                    mulchCount={i === overview.rows.length - 1 ? data.mulch.length : 0}
                    aspect={overview.width / SCENE_HEIGHT}
                  nudges={nudges}
                  highlight={pickedId}
                  focus={focus}
                  suggested={over > 0 && showMulch ? suggested : new Set()}
                  roots={roots}
                  effect={effect}
                  onMulchPile={() => setPileOpen(true)}
                  dimmed={dimmed}
                  onPick={(p) => {
                    setFieldOpen(null);
                    setPickedId(p.id === pickedId ? null : p.id);
                    setGraftOpen(false);
                  }}
                  onHover={(p, x, y) => setHover(p ? { p, x, y } : null)}
                  onFieldPick={(key) => {
                    setPickedId(null);
                    setLink(null);
                    setPileOpen(false);
                    setFieldOpen(key === fieldOpen ? null : key);
                  }}
                  onLinkPick={(a, b) => {
                    setFieldOpen(null);
                    setPickedId(null);
                    setPileOpen(false);
                    setLink({ a: a.id, b: b.id });
                  }}
                  />
                ))}
              </div>
            ) : (
            <FarmScene
              fields={fields}
              onSize={onSize}
              mulchCount={data.mulch.length}
              nudges={nudges}
              highlight={pickedId}
              focus={focus}
              suggested={over > 0 && showMulch ? suggested : new Set()}
              roots={roots}
              effect={effect}
              onMulchPile={() => setPileOpen(true)}
              dimmed={dimmed}
              onPick={(p) => {
                setFieldOpen(null);
                setPickedId(p.id === pickedId ? null : p.id);
                setGraftOpen(false);
              }}
              onHover={(p, x, y) => setHover(p ? { p, x, y } : null)}
              onFieldPick={(key) => {
                setPickedId(null);
                setLink(null);
                setPileOpen(false);
                setFieldOpen(key === fieldOpen ? null : key);
              }}
              onLinkPick={(a, b) => {
                setFieldOpen(null);
                setPickedId(null);
                setPileOpen(false);
                setLink({ a: a.id, b: b.id });
              }}
              aspect={aspect}
            />
            )
          )}

        </div>
          <div className="farm-counts">
            {counts.map(([c, n]) => (
              <span key={c} className={n === 0 ? "zero" : ""} onClick={() => setFilter(c === "thriving" ? "thriving" : "attention")}>
                <i style={{ background: MOUND[c] }} /> {n} {CONDITION_LABEL[c].toLowerCase()}
              </span>
            ))}
          </div>

        <aside className={`quest-log ${logOpen ? "open" : ""}`}>
          <button className="quest-toggle" onClick={() => setLogOpen(!logOpen)}>
            📜 Quests {data.nudges.length > 0 && <span className="count attention">{data.nudges.length}</span>}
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
            <div className="plant-card-head" style={{ background: `linear-gradient(135deg, ${MOUND[picked.condition]}33, transparent)` }}>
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
              <div className="plant-section">
                <div className="plant-section-label">🌱 Open sprouts</div>
                <ul className="plant-sprouts">
                  {picked.open_items.slice(0, 5).map((s, i) => (
                    <li key={i} className={s.overdue ? "overdue" : ""}>
                      <span>{s.text}</span>
                      {s.due && <span className="due">{s.overdue ? "⏰ " : ""}{shortDate(s.due)}</span>}
                    </li>
                  ))}
                </ul>
                {picked.open_items.length > 5 && <p className="muted small-text">and {picked.open_items.length - 5} more</p>}
              </div>
            )}

            <div className="plant-section">
              <div className="plant-section-label">🪢 Roots · {picked.connections} {picked.connections === 1 ? "connection" : "connections"}</div>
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
            </div>

            <div className="meters">
              <Meter label="☀️ Sunlight" value={picked.sunlight} hint={`opened ${ago(picked.days_since_visit)}`} />
              <Meter label="💧 Water" value={picked.water} hint={`edited ${ago(picked.days_since_edit)}`} />
            </div>

            <div className="plant-card-actions">
              <button className="small" disabled={busy} onClick={() => act(picked.id, "open")}>
                ☀️ Open
              </button>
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
          <b>Plants</b> 🌳 a hub · 🌷 a few ties · 🌱 a loose end · colour = its bed
        </span>
        <span>
          <b>Roots</b>: ones you made ([[links]]), a bundle between fields; hover a plant for all of its own · ⌘ scroll to zoom, drag to move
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
