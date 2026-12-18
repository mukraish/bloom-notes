// Visitors to the farm. Birds fly in, perch on a plant, peck about and fly
// off (sometimes to another plant). Butterflies dance over flowers, bees
// carry pollen along the roots of the plant you've picked, a rabbit hops
// about the grass, ducks paddle round the island, a fish jumps now and then,
// cloud shadows drift over, wilting trees drop leaves and a snail visits
// them. Some of it answers what you do: tick off a sprout and butterflies
// burst out; at six done the eggs in a tree's nest hatch; mulch something and
// a squirrel buries an acorn there; compost it and a mole pulls it under; a
// harvest sends a cart of fruit off the farm. The sky follows your clock
// (fireflies at night), it rains when much of the farm is thirsty, the
// seasons turn, a frog keeps the Blocked field company, and the scarecrow
// waves when nothing needs you. With Reduce Motion on, they sit still.

import { useEffect, useRef, useState } from "react";
import type { Effect } from "./FarmScene";

export type Season = "spring" | "summer" | "autumn" | "winter";
/** Every plant, for the things that answer what you do. */
export interface Watch {
  id: string;
  x: number;
  y: number;
  top: number;
  done: number;
  nest: Pt | null;
  thirsty: boolean;
}
type Scene = { key: number; kind: "burst" | "hatch" | "squirrel" | "mole" | "cart"; x: number; y: number };

export interface Perch {
  id: string;
  x: number;
  y: number;
  tree: boolean;
  flower: boolean;
  wilting: boolean;
  /** Where the plant meets the ground. */
  gy: number;
}
interface Pt {
  x: number;
  y: number;
}

const BIRDS = [
  { back: "#7a4e33", breast: "#e2763a", head: "#5c3a26" }, // robin-ish
  { back: "#3f6fb5", breast: "#e6a36a", head: "#335c99" }, // bluebird-ish
  { back: "#8c7a55", breast: "#d9c79a", head: "#6e5f42" }, // sparrow-ish
  { back: "#2f2f35", breast: "#f2c230", head: "#2f2f35" }, // goldfinch-ish
];
const BUTTERFLIES = ["#f29e38", "#8fc7f2", "#f2e15b", "#e98ad6"];

function useReducedMotion() {
  const [reduce, setReduce] = useState(() => typeof matchMedia !== "undefined" && matchMedia("(prefers-reduced-motion: reduce)").matches);
  useEffect(() => {
    const m = matchMedia("(prefers-reduced-motion: reduce)");
    const on = () => setReduce(m.matches);
    m.addEventListener("change", on);
    return () => m.removeEventListener("change", on);
  }, []);
  return reduce;
}

const rand = (a: number, b: number) => a + Math.random() * (b - a);
const pick = <T,>(xs: T[]) => xs[Math.floor(Math.random() * xs.length)];

interface Bird {
  id: number;
  look: number;
  x: number;
  y: number;
  facing: 1 | -1;
  dur: number;
  phase: "fly" | "perch";
}

function BirdSprite({ look, flying }: { look: number; flying: boolean }) {
  const c = BIRDS[look % BIRDS.length];
  return (
    <g className={flying ? "bird flying" : "bird perched"}>
      <path d="M-9 -2 L -15 -5 L -14 0 Z" fill={c.back} stroke="#2b1d12" strokeWidth={0.8} />
      <ellipse cx={0} cy={-3} rx={8} ry={5} fill={c.back} stroke="#2b1d12" strokeWidth={0.9} />
      <ellipse cx={2} cy={-1.5} rx={5} ry={3.2} fill={c.breast} />
      <circle cx={6.5} cy={-7} r={3.8} fill={c.head} stroke="#2b1d12" strokeWidth={0.9} />
      <circle cx={7.6} cy={-7.8} r={0.9} fill="#fff" />
      <path d="M10 -7 L 13.5 -6 L 10 -5 Z" fill="#e3a23a" />
      {!flying && <path d="M-1 2 v 3 M2 2 v 3" stroke="#6b4a2a" strokeWidth={1} />}
      <path className="bird-wing" d="M-3 -5 C -6 -14, 2 -16, 4 -6 Z" fill={c.back} stroke="#2b1d12" strokeWidth={0.8} />
    </g>
  );
}

interface LifeProps {
  perches: Perch[];
  grass: Pt[];
  island: { top: Pt; right: Pt; bottom: Pt; left: Pt };
  width: number;
  height: number;
  arcs: string[];
  watch: Watch[];
  effect: Effect | null;
  season: Season;
  hour: number;
  pond: Pt | null;
  scarecrow: Pt | null;
  calm: boolean;
  harvests: { count: number; newest: string | null } | null;
}

/** How dark the sky is (0 day … 1 night), and whether it's dawn or dusk. */
function sky(hour: number) {
  const h = ((hour % 24) + 24) % 24;
  if (h >= 7 && h < 18) return { dark: 0, glow: 0 };
  if (h >= 18 && h < 20) return { dark: (h - 18) / 2, glow: 1 - Math.abs(h - 19) };
  if (h >= 5 && h < 7) return { dark: (7 - h) / 2, glow: 1 - Math.abs(h - 6) };
  return { dark: 1, glow: 0 };
}

export function ValleyLife(props: LifeProps) {
  const { perches, grass, island, width, height, arcs } = props;
  const reduce = useReducedMotion();
  const [birds, setBirds] = useState<Bird[]>([]);
  const [rabbit, setRabbit] = useState<{ x: number; y: number; facing: 1 | -1; moving: boolean } | null>(null);
  const [fish, setFish] = useState<{ key: number; x: number; y: number } | null>(null);
  const perchRef = useRef(perches);
  perchRef.current = perches;
  const grassRef = useRef(grass);
  grassRef.current = grass;
  const next = useRef(1);

  // Birds: come, perch, sometimes hop to another plant, leave.
  useEffect(() => {
    if (reduce) {
      const t = perchRef.current.find((p) => p.tree) ?? perchRef.current[0];
      setBirds(t ? [{ id: 0, look: 0, x: t.x, y: t.y, facing: 1, dur: 0, phase: "perch" }] : []);
      return;
    }
    const timers = new Set<number>();
    const later = (ms: number, f: () => void) => {
      const t = window.setTimeout(() => {
        timers.delete(t);
        f();
      }, ms);
      timers.add(t);
    };
    const move = (id: number, x: number, y: number, dur: number, phase: Bird["phase"]) =>
      setBirds((bs) => bs.map((b) => (b.id === id ? { ...b, facing: x >= b.x ? 1 : -1, x, y, dur, phase } : b)));
    const visit = (id: number) => {
      const ps = perchRef.current;
      if (!ps.length) return;
      const trees = ps.filter((p) => p.tree);
      const to = trees.length && Math.random() < 0.6 ? pick(trees) : pick(ps);
      move(id, to.x + rand(-6, 6), to.y, 3.6, "fly");
      later(3700, () => setBirds((bs) => bs.map((b) => (b.id === id ? { ...b, phase: "perch" } : b))));
      later(3700 + rand(5000, 12000), () => {
        if (Math.random() < 0.35) visit(id);
        else {
          const right = Math.random() < 0.5;
          move(id, right ? width + 60 : -60, rand(20, height * 0.3), 4, "fly");
          later(4200, () => setBirds((bs) => bs.filter((b) => b.id !== id)));
        }
      });
    };
    const spawn = () => {
      setBirds((bs) => {
        if (bs.length >= 2 || !perchRef.current.length) return bs;
        const id = next.current++;
        const left = Math.random() < 0.5;
        later(60, () => visit(id));
        return [...bs, { id, look: Math.floor(Math.random() * BIRDS.length), x: left ? -60 : width + 60, y: rand(10, height * 0.35), facing: left ? 1 : -1, dur: 0, phase: "fly" }];
      });
    };
    later(1500, spawn);
    const every = window.setInterval(() => Math.random() < 0.55 && spawn(), 7000);
    return () => {
      window.clearInterval(every);
      timers.forEach((t) => window.clearTimeout(t));
    };
  }, [reduce, width, height]);

  // A rabbit hopping about the grass.
  useEffect(() => {
    const g = grassRef.current;
    if (!g.length) return;
    const start = pick(g);
    setRabbit({ ...start, facing: 1, moving: false });
    if (reduce) return;
    const every = window.setInterval(() => {
      setRabbit((r) => {
        if (!r) return r;
        const near = grassRef.current.filter((p) => Math.hypot(p.x - r.x, p.y - r.y) < 160 && Math.hypot(p.x - r.x, p.y - r.y) > 20);
        const to = near.length ? pick(near) : pick(grassRef.current);
        window.setTimeout(() => setRabbit((q) => (q ? { ...q, moving: false } : q)), 1700);
        return { x: to.x, y: to.y, facing: to.x >= r.x ? 1 : -1, moving: true };
      });
    }, 6500);
    return () => window.clearInterval(every);
  }, [reduce, grass.length]);

  // Now and then a fish jumps.
  const water = (() => {
    const lerp = (a: Pt, b: Pt, t: number) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
    return {
      duckA: [lerp(island.left, island.bottom, 0.15), lerp(island.left, island.bottom, 0.7)].map((p) => ({ x: p.x - 52, y: p.y + 58 })),
      duckB: [lerp(island.bottom, island.right, 0.3), lerp(island.bottom, island.right, 0.85)].map((p) => ({ x: p.x + 52, y: p.y + 58 })),
      spots: [lerp(island.left, island.bottom, 0.45), lerp(island.bottom, island.right, 0.55), lerp(island.top, island.left, 0.5)].map((p, i) => ({ x: p.x + (i === 1 ? 70 : -70), y: p.y + (i === 2 ? -30 : 70) })),
    };
  })();
  useEffect(() => {
    if (reduce) return;
    const every = window.setInterval(() => Math.random() < 0.5 && setFish({ key: Date.now(), ...pick(water.spots) }), 9000);
    return () => window.clearInterval(every);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reduce, island.left.x, island.bottom.y]);

  // Scenes that answer what you do.
  const [scenes, setScenes] = useState<Scene[]>([]);
  const addScene = (sc: Omit<Scene, "key">, ms: number) => {
    if (reduce) return;
    const key = next.current++;
    setScenes((xs) => [...xs, { ...sc, key }]);
    window.setTimeout(() => setScenes((xs) => xs.filter((x) => x.key !== key)), ms);
  };
  const before = useRef<Map<string, number> | null>(null);
  useEffect(() => {
    const now = new Map(props.watch.map((w) => [w.id, w.done]));
    const was = before.current;
    before.current = now;
    if (!was) return;
    for (const w of props.watch) {
      const old = was.get(w.id);
      if (old === undefined || w.done <= old) continue;
      addScene({ kind: "burst", x: w.x, y: w.top }, 2600);
      if (w.nest && old < 6 && w.done >= 6) addScene({ kind: "hatch", x: w.nest.x, y: w.nest.y }, 2200);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.watch]);
  const lastFx = useRef<Effect | null>(null);
  useEffect(() => {
    const fx = props.effect;
    if (!fx || fx === lastFx.current) return;
    lastFx.current = fx;
    const w = props.watch.find((x) => x.id === fx.id);
    if (!w) return;
    if (fx.kind === "mulch") addScene({ kind: "squirrel", x: w.x, y: w.y }, 3200);
    if (fx.kind === "compost") addScene({ kind: "mole", x: w.x, y: w.y }, 2600);
    if (fx.kind === "harvest") addScene({ kind: "burst", x: w.x, y: w.top }, 2600);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.effect]);
  // A harvest (summary) ran: a cart takes the fruit off the farm. One made in
  // the last hour plays when the farm opens, too.
  const lastHarvest = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    const hv = props.harvests;
    if (!hv) return;
    const first = lastHarvest.current === undefined;
    const changed = !first && hv.newest !== lastHarvest.current;
    lastHarvest.current = hv.newest;
    const fresh = first && hv.newest && Date.now() - Date.parse(hv.newest) < 3600_000;
    if (changed || fresh) {
      const t = window.setTimeout(() => addScene({ kind: "cart", x: 0, y: 0 }, 9500), first ? 2500 : 300);
      return () => window.clearTimeout(t);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.harvests?.newest]);

  // Weather and light.
  const thirstShare = props.watch.length ? props.watch.filter((w) => w.thirsty).length / props.watch.length : 0;
  const forced = localStorage.getItem("bloom-farm-weather");
  const wet = forced ? forced === "rain" : thirstShare >= 0.3;
  const { dark, glow } = sky(props.hour);
  const night = dark > 0.5;
  const drops = Array.from({ length: wet ? 110 : props.season === "winter" ? 60 : 0 }, (_, i) => ({ x: -width * 0.3 + (((i * 7919) % 1000) / 1000) * width * 1.6, d: ((i * 37) % 100) / 100, s: 0.6 + ((i * 13) % 10) / 20 }));
  const snow = props.season === "winter";
  const flies = night || (dark > 0.3 && props.season !== "winter") ? Array.from({ length: 14 }, (_, i) => grass[(i * 7) % Math.max(1, grass.length)]).filter(Boolean) : [];
  const front = { a: island.left, b: island.bottom };

  const flowers = perches.filter((p) => p.flower).slice(0, 3);
  const wilting = props.season === "autumn" ? [...perches.filter((p) => p.wilting), ...perches.filter((p) => p.tree && !p.wilting).slice(0, 3)] : perches.filter((p) => p.wilting);
  const anim = reduce ? "still" : "";

  return (
    <g className={`valley-life ${anim}`} pointerEvents="none" aria-hidden="true">
      {/* cloud shadows */}
      {!reduce &&
        [0, 1].map((i) => (
          <ellipse key={i} className="cloud-shadow" style={{ animationDelay: `${-i * 38}s`, ["--w" as string]: `${width}px` }} cx={0} cy={height * (0.35 + i * 0.3)} rx={150} ry={55} fill="#000" opacity={0.07} />
        ))}

      {/* ducks */}
      {[water.duckA, water.duckB].map(([a, b], i) => (
        <g key={i} className="duck" style={{ ["--x0" as string]: `${a.x}px`, ["--y0" as string]: `${a.y}px`, ["--x1" as string]: `${b.x}px`, ["--y1" as string]: `${b.y}px`, animationDelay: `${-i * 11}s`, transform: `translate(${a.x}px, ${a.y}px)` }}>
          <ellipse className="ripple" cx={0} cy={2} rx={14} ry={4} fill="none" stroke="#bfe6f2" strokeWidth={1.2} />
          <g className="duck-turn" style={{ animationDelay: `${-i * 11}s` }}>
          <g className="duck-body">
            <ellipse cx={0} cy={-3} rx={10} ry={5.5} fill="#f4f1e8" stroke="#2b1d12" strokeWidth={0.9} />
            <path d="M-9 -4 L -14 -8 L -10 -1 Z" fill="#f4f1e8" stroke="#2b1d12" strokeWidth={0.8} />
            <circle cx={7} cy={-9} r={4.2} fill={i ? "#2f7a45" : "#f4f1e8"} stroke="#2b1d12" strokeWidth={0.9} />
            <path d="M10.5 -9 L 15 -8 L 10.5 -7 Z" fill="#e8892f" />
            <circle cx={8} cy={-10} r={0.8} fill="#2b1d12" />
          </g>
          </g>
        </g>
      ))}

      {/* a jumping fish */}
      {fish && (
        <g key={fish.key} transform={`translate(${fish.x} ${fish.y})`}>
          <ellipse className="splash" cx={0} cy={0} rx={10} ry={3.5} fill="none" stroke="#e6f6fb" strokeWidth={1.5} />
          <g className="fish">
            <path d="M-7 0 C -3 -5, 4 -5, 7 0 C 4 5, -3 5, -7 0 Z M7 0 L 12 -4 L 12 4 Z" fill="#e8a04a" stroke="#7a4a1e" strokeWidth={0.8} />
          </g>
        </g>
      )}

      {/* rabbit */}
      {rabbit && (
        <g className={`rabbit ${rabbit.moving ? "hopping" : ""}`} style={{ transform: `translate(${rabbit.x}px, ${rabbit.y}px)` }}>
          <g transform={`scale(${rabbit.facing} 1)`}>
            <ellipse cx={0} cy={2} rx={9} ry={3} fill="rgba(0,0,0,0.2)" />
            <g className="rabbit-body">
              <ellipse cx={-1} cy={-5} rx={8} ry={6} fill="#c8a27c" stroke="#2b1d12" strokeWidth={0.9} />
              <circle cx={-8} cy={-6} r={2.6} fill="#f6efe4" />
              <circle cx={6} cy={-9} r={4.2} fill="#c8a27c" stroke="#2b1d12" strokeWidth={0.9} />
              <ellipse cx={4.5} cy={-17} rx={1.8} ry={5.5} fill="#c8a27c" stroke="#2b1d12" strokeWidth={0.8} transform="rotate(-12 4.5 -17)" />
              <ellipse cx={7.5} cy={-16.5} rx={1.8} ry={5.5} fill="#c8a27c" stroke="#2b1d12" strokeWidth={0.8} transform="rotate(10 7.5 -16.5)" />
              <circle cx={8} cy={-10} r={0.9} fill="#2b1d12" />
              <circle cx={10} cy={-8.5} r={0.9} fill="#e88a8a" />
            </g>
          </g>
        </g>
      )}

      {/* falling leaves and a snail where things are wilting */}
      {wilting.slice(0, 2).map((p, i) => (
        <g key={p.id}>
          {!reduce && p.tree &&
            [0, 1, 2].map((k) => (
              <g key={k} transform={`translate(${p.x + k * 12 - 12} ${p.y + 20})`}>
                <path className="leaf-fall" style={{ animationDelay: `${k * 2.3 + i}s`, ["--fall" as string]: `${p.gy - p.y - 20}px` }} d="M0 0 C 3 -3, 6 -1, 6 2 C 3 4, 0 2, 0 0 Z" fill="#b07a32" />
              </g>
            ))}
          <g transform={`translate(${p.x - 26} ${p.gy + 6})`} opacity={p.wilting ? 1 : 0}>
          <g className="snail">
            <path d="M-8 0 H 8 C 10 0, 11 -3, 9 -4" fill="#c9b89a" stroke="#5a4a32" strokeWidth={0.8} />
            <circle cx={1} cy={-5} r={5} fill="#b5743a" stroke="#5a3a1e" strokeWidth={0.8} />
            <path d="M1 -5 m -2.5 0 a 2.5 2.5 0 1 0 2.5 -2.5" stroke="#5a3a1e" fill="none" strokeWidth={0.8} />
          </g>
          </g>
        </g>
      ))}

      {/* butterflies over flowers */}
      {flowers.map((f, i) => (
        <g key={f.id} transform={`translate(${f.x} ${f.y - 12})`}>
          <g className="butterfly" style={{ animationDelay: `${-i * 1.7}s` }}>
            <g className="bf-wings">
              <ellipse cx={-3.5} cy={-1} rx={3.5} ry={4.5} fill={BUTTERFLIES[i % BUTTERFLIES.length]} stroke="#2b1d12" strokeWidth={0.6} />
              <ellipse cx={3.5} cy={-1} rx={3.5} ry={4.5} fill={BUTTERFLIES[i % BUTTERFLIES.length]} stroke="#2b1d12" strokeWidth={0.6} />
            </g>
            <rect x={-0.6} y={-4} width={1.2} height={7} fill="#2b1d12" />
          </g>
        </g>
      ))}

      {/* bees carry pollen along the picked plant's roots */}
      {!reduce &&
        arcs.slice(0, 6).map((d, i) => (
          <g key={d}>
            <g>
              <circle r={3.2} fill="#f2c230" stroke="#2b1d12" strokeWidth={0.8} />
              <path d="M-1 -3 v 6 M1.2 -3 v 6" stroke="#2b1d12" strokeWidth={0.9} />
              <ellipse cx={0} cy={-4} rx={2.6} ry={1.6} fill="#fff" opacity={0.8} />
              <animateMotion dur={`${2.6 + (i % 3) * 0.4}s`} repeatCount="indefinite" path={d} rotate="auto" />
            </g>
          </g>
        ))}

      {/* a frog by the Blocked field */}
      {props.pond && (
        <g transform={`translate(${props.pond.x} ${props.pond.y})`}>
          <ellipse cx={0} cy={4} rx={24} ry={10} fill={snow ? "#cfe4ee" : "#5fb6d0"} stroke="#3f7f95" strokeWidth={1.5} />
          {!snow && <ellipse className="ripple" cx={8} cy={5} rx={6} ry={2} fill="none" stroke="#d8f0f8" strokeWidth={1} />}
          <ellipse cx={-6} cy={4} rx={9} ry={4} fill="#4f9a45" stroke="#2c5a26" strokeWidth={0.8} />
          <g className={`frog ${snow ? "" : "croak"}`} transform="translate(-6 0)">
            <ellipse cx={0} cy={-2} rx={6} ry={4.5} fill="#6dbb4f" stroke="#264a1c" strokeWidth={0.9} />
            <circle cx={-3} cy={-6} r={2} fill="#6dbb4f" stroke="#264a1c" strokeWidth={0.8} />
            <circle cx={3} cy={-6} r={2} fill="#6dbb4f" stroke="#264a1c" strokeWidth={0.8} />
            <circle cx={-3} cy={-6.3} r={0.8} fill="#1b1b1b" />
            <circle cx={3} cy={-6.3} r={0.8} fill="#1b1b1b" />
            <ellipse className="frog-throat" cx={0} cy={0.5} rx={3.5} ry={2.2} fill="#e8f2b8" />
          </g>
        </g>
      )}

      {/* the scarecrow: waves when nothing needs you, else a crow keeps it company */}
      {props.scarecrow && (
        <g transform={`translate(${props.scarecrow.x} ${props.scarecrow.y})`}>
          <ellipse cx={2} cy={2} rx={12} ry={4} fill="rgba(0,0,0,0.2)" />
          <rect x={-1.5} y={-34} width={3} height={36} fill="#6b4226" />
          <path d="M-8 -26 H 8 L 6 -10 H -6 Z" fill="#4f7fb5" stroke="#2b1d12" strokeWidth={0.9} />
          <g className={props.calm ? "scare-arm wave" : "scare-arm"}>
            <path d="M6 -24 L 17 -29" stroke="#4f7fb5" strokeWidth={3.5} strokeLinecap="round" />
            <circle cx={18} cy={-30} r={2} fill="#e6c27a" />
          </g>
          <path d="M-6 -24 L -17 -22" stroke="#4f7fb5" strokeWidth={3.5} strokeLinecap="round" />
          <circle cx={-18} cy={-22} r={2} fill="#e6c27a" />
          <circle cx={0} cy={-31} r={5.5} fill="#e6c27a" stroke="#2b1d12" strokeWidth={0.9} />
          <path d="M-9 -34 H 9 L 4 -36 L 3 -42 H -3 L -4 -36 Z" fill="#8a5a2c" stroke="#2b1d12" strokeWidth={0.9} />
          <path d="M-2 -30 h 1 M2 -30 h 1 M-2 -27 q 2 1.5 4 0" stroke="#2b1d12" strokeWidth={0.9} fill="none" />
          {!props.calm && (
            <g transform="translate(-15 -24) scale(0.7)">
              <ellipse cx={0} cy={-3} rx={7} ry={4.5} fill="#2b2b30" />
              <circle cx={5} cy={-7} r={3.4} fill="#2b2b30" />
              <path d="M8 -7 l 3 1 l -3 1 z" fill="#d9a23a" />
              <circle cx={6} cy={-7.5} r={0.7} fill="#fff" />
            </g>
          )}
        </g>
      )}

      {/* scenes that answer what you do */}
      {scenes.map((sc) => {
        if (sc.kind === "burst")
          return (
            <g key={sc.key} transform={`translate(${sc.x} ${sc.y})`}>
              {Array.from({ length: 7 }).map((_, i) => {
                const a = (i / 7) * Math.PI * 2;
                return (
                  <g key={i} className="burst-fly" style={{ ["--dx" as string]: `${Math.cos(a) * 90}px`, ["--dy" as string]: `${Math.sin(a) * 50 - 60}px`, animationDelay: `${i * 0.05}s` }}>
                    <g className="bf-wings">
                      <ellipse cx={-3.5} cy={-1} rx={3.5} ry={4.5} fill={BUTTERFLIES[i % BUTTERFLIES.length]} stroke="#2b1d12" strokeWidth={0.6} />
                      <ellipse cx={3.5} cy={-1} rx={3.5} ry={4.5} fill={BUTTERFLIES[i % BUTTERFLIES.length]} stroke="#2b1d12" strokeWidth={0.6} />
                    </g>
                  </g>
                );
              })}
            </g>
          );
        if (sc.kind === "hatch")
          return (
            <g key={sc.key} transform={`translate(${sc.x} ${sc.y - 4})`}>
              {[-1, 1, -0.5, 0.6].map((d, i) => (
                <path key={i} className="shell" style={{ ["--dx" as string]: `${d * 14}px` }} d="M-2 0 l 2 -3 l 2 3 z" fill="#bfe3f0" stroke="#3b2412" strokeWidth={0.5} />
              ))}
              <text className="peep" y={-10} textAnchor="middle" fontSize={9} fill="#3b2412" fontFamily="ui-rounded, system-ui, sans-serif">
                peep!
              </text>
            </g>
          );
        if (sc.kind === "squirrel")
          return (
            <g key={sc.key} transform={`translate(${sc.x} ${sc.y})`}>
              <g className="squirrel">
                <path d="M-8 -4 C -18 -10, -16 -24, -6 -22 C -10 -16, -6 -10, -4 -6 Z" fill="#b5652e" stroke="#4a2a12" strokeWidth={0.8} />
                <ellipse cx={0} cy={-5} rx={6} ry={5} fill="#c9743a" stroke="#4a2a12" strokeWidth={0.8} />
                <circle cx={5} cy={-10} r={3.6} fill="#c9743a" stroke="#4a2a12" strokeWidth={0.8} />
                <path d="M4 -13 l 1 -3 l 1.5 3" fill="#c9743a" stroke="#4a2a12" strokeWidth={0.6} />
                <circle cx={6.3} cy={-10.5} r={0.7} fill="#1b1b1b" />
              </g>
              <g className="acorn">
                <ellipse cx={10} cy={-2} rx={2.6} ry={3.2} fill="#a8742f" stroke="#4a2a12" strokeWidth={0.6} />
                <path d="M7.4 -3.6 h 5.2 v -1.2 h -5.2 z" fill="#6b4226" />
              </g>
              <ellipse className="dig" cx={10} cy={1} rx={5} ry={2} fill="#6b4226" />
            </g>
          );
        if (sc.kind === "mole")
          return (
            <g key={sc.key} transform={`translate(${sc.x} ${sc.y})`}>
              <ellipse cx={0} cy={2} rx={14} ry={5} fill="#6b4226" />
              <g className="mole">
                <ellipse cx={0} cy={-2} rx={7} ry={6} fill="#4a4048" stroke="#1b1b1b" strokeWidth={0.8} />
                <ellipse cx={0} cy={-4} rx={2.2} ry={1.6} fill="#e8a0a8" />
                <path d="M-3 -7 h 1 M2 -7 h 1" stroke="#1b1b1b" strokeWidth={1} />
                <path d="M-7 0 l -4 -2 M7 0 l 4 -2" stroke="#e8a0a8" strokeWidth={2} strokeLinecap="round" />
              </g>
              {[-8, -3, 4, 9].map((x, i) => (
                <circle key={i} className="clod" style={{ ["--dx" as string]: `${x}px` }} cx={0} cy={-2} r={1.8} fill="#7a5030" />
              ))}
            </g>
          );
        // the harvest cart, along the island's front edge
        return (
          <g key={sc.key} className="cart" style={{ ["--x0" as string]: `${front.a.x - 40}px`, ["--y0" as string]: `${front.a.y + 22}px`, ["--x1" as string]: `${front.b.x + 40}px`, ["--y1" as string]: `${front.b.y + 22 + 30}px` }}>
            <g transform="translate(0 -6)">
              <path d="M-16 -14 H 14 L 11 0 H -13 Z" fill="#a8743a" stroke="#4a2a12" strokeWidth={1.2} />
              {[[-9, -17, "#e5533d"], [-3, -19, "#f2a93b"], [3, -17, "#e5533d"], [8, -18, "#7cb342"], [0, -22, "#e5533d"]].map(([x, y, c], i) => (
                <circle key={i} cx={x as number} cy={y as number} r={3.6} fill={c as string} stroke="#4a2a12" strokeWidth={0.7} />
              ))}
              <path d="M14 -10 L 26 -12" stroke="#4a2a12" strokeWidth={2} />
              {[-9, 7].map((x) => (
                <g key={x} transform={`translate(${x} 1)`}>
                  <g className="wheel">
                    <circle r={5} fill="#6b4226" stroke="#2b1a0c" strokeWidth={1} />
                    <path d="M-5 0 H 5 M0 -5 V 5" stroke="#2b1a0c" strokeWidth={0.8} />
                  </g>
                </g>
              ))}
            </g>
          </g>
        );
      })}

      {/* birds */}
      {birds.map((b) => (
        <g key={b.id} className="bird-mover" style={{ transform: `translate(${b.x}px, ${b.y}px)`, transition: b.dur ? `transform ${b.dur}s cubic-bezier(.45,.05,.4,1)` : "none" }}>
          <g transform={`scale(${b.facing} 1)`}>
            <BirdSprite look={b.look} flying={b.phase === "fly"} />
          </g>
        </g>
      ))}

      {/* weather and light, over the whole scene */}
      {wet && <rect x={-3000} y={-3000} width={width + 6000} height={height + 6000} fill="#2d3a4a" opacity={0.18} />}
      {drops.map((d, i) =>
        wet && !snow ? (
          <line key={i} className="rain" x1={d.x} y1={-height * 0.4} x2={d.x - 4} y2={-height * 0.4 + 14} stroke="#d8ecf6" strokeWidth={1.3} opacity={0.7} style={{ animationDelay: `${-d.d * 0.9}s`, animationDuration: `${0.7 + d.s * 0.3}s`, ["--h" as string]: `${height * 1.8}px` }} />
        ) : (
          <circle key={i} className="snow" cx={d.x} cy={-height * 0.4} r={1.5 + d.s} fill="#fff" opacity={0.9} style={{ animationDelay: `${-d.d * 12}s`, animationDuration: `${9 + d.s * 6}s`, ["--h" as string]: `${height * 1.8}px` }} />
        ),
      )}
      {dark > 0 && <rect x={-3000} y={-3000} width={width + 6000} height={height + 6000} fill="#0d1838" opacity={dark * 0.5} />}
      {glow > 0 && <rect x={-3000} y={-3000} width={width + 6000} height={height + 6000} fill="#f29b4c" opacity={glow * 0.14} />}
      {flies.map((f, i) => (
        <circle key={i} className="firefly" cx={f.x + ((i * 17) % 30) - 15} cy={f.y - 14 - ((i * 11) % 20)} r={2.2} fill="#f6f39a" style={{ animationDelay: `${-(i * 0.7) % 4}s` }} />
      ))}
    </g>
  );
}
