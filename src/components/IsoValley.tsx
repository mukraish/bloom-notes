// The farm: an isometric valley where each field is a plot of tilled rows
// (one per bed) and each note a plant on its tile. Ties show as arcs for the
// plant in focus, each with a label you can click to say what it's about.
// Wildlife (ValleyLife) visits now and then; it means nothing, it's just nice.

import { useMemo } from "react";
import type { Nudge, Plant } from "../lib/types";
import type { Effect, Field } from "./FarmScene";
import { ValleyLife, type Perch, type Season, type Watch } from "./ValleyLife";

/** The farm's season and hour. For a look at others: localStorage bloom-farm-month (1–12) / bloom-farm-hour (0–23). */
export function farmClock(now = new Date()) {
  const m = Number(localStorage.getItem("bloom-farm-month")) || now.getMonth() + 1;
  const hs = localStorage.getItem("bloom-farm-hour");
  const hour = hs !== null && hs !== "" ? Number(hs) : now.getHours() + now.getMinutes() / 60;
  const season: Season = m >= 3 && m <= 5 ? "spring" : m >= 6 && m <= 8 ? "summer" : m >= 9 && m <= 11 ? "autumn" : "winter";
  return { season, hour };
}
const AUTUMN = ["#d9822b", "#c9a23a", "#c4552d", "#e0a33a"];

const HW = 32; // half a tile's width
const HH = 16; // half a tile's height
const SIDE = 18; // how thick the ground is at the edge
const PER_ROW = 6; // plants per tilled row before a bed wraps
const PAD = 110; // water around the island

const FIELD_COLORS = ["#f2a93b", "#e8708f", "#e5533d", "#8d84d8", "#4fb0c6", "#7cb342", "#c77dd8"];
const FONT = "ui-rounded, -apple-system, BlinkMacSystemFont, 'SF Pro Rounded', system-ui, sans-serif";

export type Look = "ok" | "dry" | "wilt";
export function look(p: Plant): Look {
  if (p.condition === "wilting" || p.condition === "rotting") return "wilt";
  if (p.condition === "thriving" || p.condition === "dormant") return "ok";
  return "dry";
}
const LEAF: Record<Look, string> = { ok: "#4e9f3d", dry: "#b39a3c", wilt: "#8f6a3a" };

/** What a plant looks like: a hub is a tree; otherwise how far it has grown. */
export function shape(p: Plant): "tree" | "flower" | "bud" | "sprout" {
  if (p.form === "tree") return "tree";
  if (p.stage === "bloomed") return "flower";
  if (p.stage === "budding" || p.stage === "growing") return "bud";
  return "sprout";
}

export interface Tie {
  a: string;
  b: string;
  manual: boolean;
  kind: string | null;
  why: string | null;
  /** What the two have in common, for a tie the Gardener found. */
  because: string | null;
}

/** Each pair of tied plants once, with what was said about it. */
export function tiePairs(plants: Plant[]): Tie[] {
  const ids = new Set(plants.map((p) => p.id));
  const seen = new Map<string, Tie>();
  for (const p of plants)
    for (const l of p.links) {
      if (!ids.has(l.id)) continue;
      const k = [p.id, l.id].sort().join("|");
      const t = seen.get(k);
      if (t) {
        t.manual ||= l.manual;
        t.kind ??= l.kind ?? null;
        t.why ??= l.why ?? null;
        t.because ??= l.because ?? null;
      } else seen.set(k, { a: p.id, b: l.id, manual: l.manual, kind: l.kind ?? null, why: l.why ?? null, because: l.because ?? null });
    }
  return [...seen.values()];
}

/** What a tie is, in a word or two. */
export function tieLabel(t: Tie): string {
  if (t.kind) return t.kind;
  return t.manual ? "linked" : "similar topic";
}

function hash(s: string) {
  let h = 2166136261;
  for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return h >>> 0;
}

/** Lighter (amt > 0) or darker (amt < 0). */
function shade(hex: string, amt: number) {
  const n = parseInt(hex.slice(1), 16);
  const f = (c: number) => Math.round(amt > 0 ? c + (255 - c) * amt : c * (1 + amt));
  const r = f(n >> 16);
  const g = f((n >> 8) & 255);
  const b = f(n & 255);
  return `#${((1 << 24) | (r << 16) | (g << 8) | b).toString(16).slice(1)}`;
}

/** A leafy tree: tapered trunk with branches, a canopy of shaded clumps. */
export function LeafyTree({ seed, leaf: green, blossom, scale = 1, fruit = 0, season = "summer" }: { seed: string; leaf: string; blossom?: string; scale?: number; fruit?: number; season?: Season }) {
  const h = hash(seed);
  const leaf = season === "autumn" && green === LEAF.ok ? AUTUMN[h % AUTUMN.length] : season === "winter" && green === LEAF.ok ? "#4d8a55" : green;
  const j = (k: number, amt: number) => (((h >> (k * 3)) & 7) / 7 - 0.5) * amt;
  const clumps = [
    [-17, -44, 15],
    [17, -45, 15],
    [0, -60, 20],
    [-13, -70, 13],
    [13, -69, 14],
    [0, -46, 16],
    [-23, -56, 11],
    [23, -57, 11],
    [0, -78, 11],
  ].map(([x, y, r], i) => [x + j(i, 6), y + j(i + 3, 5), r + j(i + 5, 3)] as const);
  const dark = shade(leaf, -0.35);
  const light = shade(leaf, 0.28);
  const bark = "#6e4a2c";
  return (
    <g transform={`scale(${scale})`}>
      <ellipse cx={4} cy={4} rx={26} ry={9} fill="rgba(0,0,0,0.22)" />
      <path d="M-7 3 C -5 -6, -4 -18, -3 -36 L 3 -36 C 4 -18, 5 -6, 8 3 Z" fill={bark} stroke="#3b2412" strokeWidth={1.4} />
      <path d="M-1 -30 C -6 -36, -10 -40, -15 -44 M1 -28 C 6 -34, 11 -38, 16 -44 M0 -36 L 0 -52" stroke={bark} strokeWidth={3} fill="none" strokeLinecap="round" />
      <path d="M-2 -6 C -2 -14, -1 -22, -1 -30" stroke="#8b6240" strokeWidth={1.5} fill="none" />
      {clumps.map(([x, y, r], i) => (
        <circle key={`d${i}`} cx={x + 2} cy={y + 3} r={r + 1.5} fill={dark} />
      ))}
      {clumps.map(([x, y, r], i) => (
        <circle key={`m${i}`} cx={x} cy={y} r={r} fill={leaf} />
      ))}
      {clumps.map(([x, y, r], i) => (
        <circle key={`l${i}`} cx={x - r * 0.3} cy={y - r * 0.35} r={r * 0.5} fill={light} opacity={0.55} />
      ))}
      {clumps.slice(0, 6).map(([x, y], i) => (
        <path key={`s${i}`} d={`M${x - 3} ${y + 4} q 2 -2 4 0`} stroke={dark} strokeWidth={1.2} fill="none" opacity={0.7} />
      ))}
      {season === "spring" &&
        clumps.map(([x, y, r], i) => (
          <g key={`b${i}`}>
            <circle cx={x - r * 0.4} cy={y - r * 0.1} r={2.2} fill="#fbd3e4" />
            <circle cx={x + r * 0.3} cy={y + r * 0.3} r={1.8} fill="#f7b6d2" />
          </g>
        ))}
      {season === "winter" &&
        clumps
          .filter(([, y]) => y < -55)
          .map(([x, y, r], i) => <ellipse key={`w${i}`} cx={x - 1} cy={y - r * 0.62} rx={r * 0.8} ry={r * 0.38} fill="#f7fbff" stroke="#c9d9e6" strokeWidth={0.8} />)}
      {Array.from({ length: Math.min(8, fruit) }).map((_, i) => {
        const [x, y, r] = clumps[(i * 4) % clumps.length];
        return <circle key={`f${i}`} cx={x + r * 0.35} cy={y + r * 0.2} r={2.8} fill={blossom ?? "#e5533d"} stroke="#3b2412" strokeWidth={0.8} />;
      })}
    </g>
  );
}


interface Props {
  fields: Field[];
  nudges: Map<string, Nudge>;
  highlight: string | null;
  focus: string | null;
  dimmed: (p: Plant) => boolean;
  roots: "mine" | "all";
  names: boolean;
  effect: Effect | null;
  mulchCount: number;
  onMulchPile: () => void;
  suggested: Set<string>;
  /** Zoomed in: the drawing's size in px. Null fits it to the space. */
  size: { w: number; h: number } | null;
  onPick: (p: Plant) => void;
  onHover: (p: Plant | null, x: number, y: number) => void;
  onFieldPick?: (key: string) => void;
  onLinkPick?: (a: string, b: string) => void;
  /** Harvests (summaries) so far: a cart takes the fruit away when one runs. */
  harvests?: { count: number; newest: string | null };
}

export function IsoValley({ fields, nudges, harvests, highlight, focus, dimmed, roots, names, effect, mulchCount, onMulchPile, suggested, size, onPick, onHover, onFieldPick, onLinkPick }: Props) {
  const clock = farmClock();
  const season = clock.season;
  const layout = useMemo(() => {
    // Each field: its tilled rows (a bed may wrap onto several). Rows run
    // back to front, so the most relevant bed is the front row, and in a row
    // the most relevant plant is at the front-right end.
    const plots = fields.map((f, k) => {
      const rows: { bed: string; title: string; plants: Plant[]; first: boolean }[] = [];
      for (const b of [...f.beds].reverse()) for (let i = 0; i < Math.max(1, b.plants.length); i += PER_ROW) rows.push({ bed: b.key, title: b.title, plants: b.plants.slice(i, i + PER_ROW).reverse(), first: i === 0 });
      const cols = 1 + Math.max(3, ...rows.map((r) => r.plants.length));
      return { field: f, color: FIELD_COLORS[k % FIELD_COLORS.length], rows, cols, depth: rows.length * 2 - 1, c0: 0, r0: 0 };
    });
    // Fields sit by relevance in the corners of the screen: se (front right)
    // for what's shipping now, ne behind it for what's next, sw for parked,
    // nw for the nursery. The grid is laid out in screen space (u = c−r runs
    // right, v = c+r runs down), so a corner is a corner, not a diamond's tip.
    const CELL: Record<string, [number, number]> = { nw: [0, 0], n: [1, 0], ne: [2, 0], w: [0, 1], c: [1, 1], e: [2, 1], sw: [0, 2], s: [1, 2], se: [2, 2] };
    const taken = new Set(plots.map((p) => p.field.place).filter((x): x is string => !!x && x in CELL));
    const free = ["s", "n", "w", "e", "c", "sw", "ne", "nw", "se"].filter((x) => !taken.has(x));
    const used = new Set<string>();
    let extra = 0;
    const cells = plots.map((p) => {
      const want = p.field.place;
      const place = want && want in CELL && !used.has(want) ? want : free.shift();
      if (place) used.add(place);
      // Past nine fields, more go in rows of their own at the back.
      const [gx, gy] = place ? CELL[place] : [extra % 3, -1 - Math.floor(extra++ / 3)];
      return { p, gx, gy, span: p.cols + p.depth };
    });
    const GAP = 3;
    const centres = (pick: (x: (typeof cells)[number]) => number) => {
      const sizes = new Map<number, number>();
      for (const x of cells) sizes.set(pick(x), Math.max(sizes.get(pick(x)) ?? 0, x.span));
      const mid = new Map<number, number>();
      let o = 0;
      for (const k of [...sizes.keys()].sort((a, b) => a - b)) {
        mid.set(k, o + sizes.get(k)! / 2);
        o += sizes.get(k)! + GAP;
      }
      return { mid, total: Math.max(12, o - GAP) };
    };
    const across = centres((x) => x.gx);
    const down = centres((x) => x.gy);
    for (const { p, gx, gy } of cells) {
      const u = across.mid.get(gx)!;
      const v = down.mid.get(gy)!;
      p.c0 = Math.round((u + v - p.cols + 1) / 2);
      p.r0 = Math.round((v - u - p.depth + 1) / 2);
    }
    // The land: every tile inside the rectangle, with a margin of grass.
    const [u0, u1, v0, v1] = [-3, Math.ceil(across.total) + 3, -3, Math.ceil(down.total) + 3];
    const ground: [number, number][] = [];
    for (let v = v0; v <= v1; v++) for (let u = u0; u <= u1; u++) if ((u + v) % 2 === 0) ground.push([(u + v) / 2, (v - u) / 2]);
    const where = (c: number, r: number) => {
      for (const p of plots) {
        if (c >= p.c0 && c < p.c0 + p.cols && r >= p.r0 && r < p.r0 + p.depth) return (r - p.r0) % 2 === 0 && c > p.c0 ? "soil" : "path";
      }
      return "grass";
    };
    const OX = -u0 * HW + HW + PAD;
    const OY = 150 - v0 * HH;
    const at = (c: number, r: number) => ({ x: OX + (c - r) * HW, y: OY + (c + r) * HH });
    const tiles: { key: string; d: number; top: string; left: string; right: string; fill: string }[] = [];
    for (const [c, r] of ground) {
        const { x, y } = at(c, r);
        const k = where(c, r);
        const h = (((c * 7 + r * 13) % 3) + 3) % 3;
        tiles.push({
          key: `${c},${r}`,
          d: c + r,
          top: `${x},${y - HH} ${x + HW},${y} ${x},${y + HH} ${x - HW},${y}`,
          left: `${x - HW},${y} ${x},${y + HH} ${x},${y + HH + SIDE} ${x - HW},${y + SIDE}`,
          right: `${x + HW},${y} ${x},${y + HH} ${x},${y + HH + SIDE} ${x + HW},${y + SIDE}`,
          fill:
            k === "soil"
              ? ["#8a5a34", "#93613a", "#845331"][h]
              : k === "path"
                ? ["#e2cc96", "#dcc58f", "#e6d19c"][h]
                : season === "winter"
                  ? ["#c9ddc6", "#d6e6d3", "#bfd6bb"][h]
                  : season === "autumn"
                    ? ["#9fbf5a", "#a8c25e", "#95b854"][h]
                    : ["#7cc35a", "#75bc54", "#83c962"][h],
        });
      }
    tiles.sort((a, b) => a.d - b.d);
    const placed: { p: Plant; x: number; y: number; color: string; c: number; r: number }[] = [];
    const stakes: { x: number; y: number; title: string }[] = [];
    for (const pl of plots)
      pl.rows.forEach((row, ri) => {
        const r = pl.r0 + ri * 2;
        if (row.first) stakes.push({ ...at(pl.c0 + 0.55, r - 0.62), title: row.title });
        row.plants.forEach((p, j) => placed.push({ p, ...at(pl.c0 + 1 + j, r), color: pl.color, c: pl.c0 + 1 + j, r }));
      });
    const signs = plots.map((pl) => {
      const f = pl.field;
      const crowded = f.limit != null && (f.size ?? 0) > f.limit;
      return { key: f.key, title: crowded ? `${f.title} · ${f.size}/${f.limit}` : f.title, crowded, color: pl.color, ...at(pl.c0 - 0.75, pl.r0 - 1.1) };
    });
    // Open grass, for visitors to wander. Nothing grows there but your notes.
    const grass: { x: number; y: number }[] = [];
    for (const [c, r] of ground) {
        if (where(c, r) !== "grass") continue;
        const free = where(c + 1, r) === "grass" && where(c, r + 1) === "grass" && where(c - 1, r) === "grass" && where(c, r - 1) === "grass";
        if (free) grass.push(at(c, r));
      }
    const heap = mulchCount > 0 ? grass.splice(Math.max(0, grass.length - 3), 1)[0] ?? null : null;
    const width = (u1 - u0) * HW + (HW + PAD) * 2;
    const height = 150 + (v1 - v0) * HH + SIDE + 90;
    // The land's edges, for the water and its visitors.
    const edge = { x0: PAD, y0: 150 - HH, x1: width - PAD, y1: 150 + (v1 - v0) * HH + HH };
    const island = { top: { x: edge.x0, y: edge.y0 }, left: { x: edge.x0, y: edge.y1 }, bottom: { x: (edge.x0 + edge.x1) / 2, y: edge.y1 }, right: { x: edge.x1, y: edge.y1 } };
    return { tiles, placed, stakes, signs, grass, heap, width, height, edge, island, at };
  }, [fields, mulchCount, season]);

  const pos = useMemo(() => new Map(layout.placed.map((x) => [x.p.id, x])), [layout]);
  const ties = useMemo(() => tiePairs(layout.placed.map((x) => x.p)), [layout]);
  // Ties are roots in the ground: from one plant down to the path beside
  // its row, along the paths and grass, and up to the other plant.
  const arcs = useMemo(() => {
    // Roots show only for the plant you've picked; "Yours" keeps to the ties you made.
    if (!focus) return [];
    const shown = ties.filter((t) => (t.a === focus || t.b === focus) && (roots === "all" || t.manual));
    return shown.map((t, i) => {
      const a = pos.get(t.a)!;
      const b = pos.get(t.b)!;
      // Run along the path row just past the plant (offset a little per root so
      // several from one plant don't sit on top of each other).
      const lane = (a.r <= b.r ? a.r + 1 : a.r - 1) + ((i % 3) - 1) * 0.18;
      const pts = [
        { x: a.x, y: a.y },
        layout.at(a.c, lane),
        layout.at(b.c, lane),
        { x: b.x, y: b.y },
      ];
      const d = "M " + pts.map((q) => `${q.x} ${q.y}`).join(" L ");
      // The label sits near the far end, so labels for one plant's roots spread out.
      const mid = { x: pts[1].x + (pts[2].x - pts[1].x) * 0.8, y: pts[1].y + (pts[2].y - pts[1].y) * 0.8 };
      // Little rootlets along the way.
      const rootlets: string[] = [];
      for (let k = 0; k < 3; k++) {
        const s0 = pts[k];
        const s1 = pts[k + 1];
        const len = Math.hypot(s1.x - s0.x, s1.y - s0.y);
        for (let u = 18; u < len - 10; u += 26) {
          const f = u / len;
          const x = s0.x + (s1.x - s0.x) * f;
          const y = s0.y + (s1.y - s0.y) * f;
          const side = (u / 26) % 2 < 1 ? 1 : -1;
          rootlets.push(`M ${x} ${y} q ${4 * side} 3 ${8 * side} 2`);
        }
      }
      return { tie: t, key: `${t.a}|${t.b}`, d, rootlets: rootlets.join(" "), mx: mid.x, my: mid.y, on: !!focus };
    });
  }, [ties, pos, focus, roots, layout]);

  // With a plant picked: a callout per tie, right by the plant it names:
  // above it if it sits higher than the one you picked, below if lower,
  // nudged apart so none overlap.
  const callouts = useMemo(() => {
    if (!focus) return [];
    const me = pos.get(focus);
    if (!me) return [];
    const items = arcs
      .map((a) => {
        const other = a.tie.a === focus ? a.tie.b : a.tie.a;
        const at = pos.get(other);
        if (!at) return null;
        const name = at.p.label.length > 26 ? at.p.label.slice(0, 25) + "…" : at.p.label;
        const kind = tieLabel(a.tie);
        const why = a.tie.why ? (a.tie.why.length > 30 ? a.tie.why.slice(0, 29) + "…" : a.tie.why) : null;
        const because = a.tie.because ? (a.tie.because.length > 34 ? a.tie.because.slice(0, 33) + "…" : a.tie.because) : null;
        const line2 = why ? `${kind} · ${why}` : because ? `${kind}: ${because}` : `${kind} · ✎ say why`;
        const w = Math.max(name.length * 9.6, line2.length * 7.8, 100) + 26;
        const top = shape(at.p) === "tree" ? 100 : 60;
        const up = at.y < me.y || (at.y === me.y && at.x < me.x);
        return { tie: a.tie, other, p: at.p, x: at.x, y: at.y, name, line2, w, up, ly: up ? at.y - top : at.y + 10, cx: at.x, cy: up ? at.y - top - 30 : at.y + 40 };
      })
      .filter((x): x is NonNullable<typeof x> => !!x);
    const H = 48;
    // Above: settle from the bottom up; below: from the top down.
    for (const up of [true, false]) {
      const side = items.filter((i) => i.up === up).sort((a, b) => (up ? b.cy - a.cy : a.cy - b.cy));
      // the picked plant's own name sits just below it
      const done: { cx: number; cy: number; w: number }[] = up ? [] : [{ cx: me.x, cy: me.y + 23, w: Math.min(20, me.p.label.length) * 8.2 + 14 }];
      for (const it of side) {
        for (let tries = 0; tries < 30; tries++) {
          const hit = done.find((d) => Math.abs(d.cx - it.cx) < (d.w + it.w) / 2 + 8 && Math.abs(d.cy - it.cy) < H + 6);
          if (!hit) break;
          it.cy += up ? -(H + 6) : H + 6;
        }
        done.push(it);
      }
    }
    return items;
  }, [arcs, pos, focus]);

  // Everything that stands on the ground, back to front.
  const standing = useMemo(
    () =>
      [
        ...layout.placed.map((x) => ({ kind: "plant" as const, y: x.y, x })),
        ...layout.signs.map((s) => ({ kind: "sign" as const, y: s.y, s })),
      ].sort((a, b) => a.y - b.y),
    [layout],
  );

  const perches: Perch[] = useMemo(
    () =>
      layout.placed
        .filter(({ p }) => shape(p) !== "sprout")
        .map(({ p, x, y }) => ({ id: p.id, x, y: y + ({ tree: -82, flower: -46, bud: -38, sprout: -14 } as const)[shape(p)], tree: shape(p) === "tree", flower: shape(p) === "flower", wilting: look(p) === "wilt", gy: y })),
    [layout],
  );

  const watch: Watch[] = useMemo(
    () =>
      layout.placed.map(({ p, x, y }) => {
        const big = Math.min(1.25, 0.85 + p.connections * 0.05);
        return { id: p.id, x, y, done: p.done_sprouts, top: y + ({ tree: -70, flower: -40, bud: -30, sprout: -14 } as const)[shape(p)], nest: shape(p) === "tree" ? { x: x + 14 * big, y: y - 62 * big } : null, thirsty: look(p) !== "ok" };
      }),
    [layout],
  );
  const pond = layout.signs.find((s) => /block|stuck|wait/i.test(s.title)) ?? null;
  const scarecrow = layout.grass.length ? layout.grass[Math.floor(layout.grass.length / 2)] : null;



  const style = size ? { width: size.w, height: size.h } : { width: "100%", height: "100%" };

  return (
    <svg className="valley-svg" viewBox={`0 0 ${layout.width} ${layout.height}`} preserveAspectRatio="xMidYMid meet" style={style} role="img" aria-label="Your farm">
      <rect x={-3000} y={-3000} width={layout.width + 6000} height={layout.height + 6000} fill="#5fb6d0" />
      {/* the island's reflection in the water */}
      <rect
        x={layout.edge.x0 - 6}
        y={layout.edge.y0}
        width={layout.edge.x1 - layout.edge.x0 + 12}
        height={layout.edge.y1 - layout.edge.y0 + SIDE + 14}
        rx={10}
        fill="#4fa6c2"
      />
      {layout.tiles.map((t) => (
        <g key={t.key}>
          <polygon points={t.left} fill="#8a5a34" />
          <polygon points={t.right} fill="#6f4628" />
          <polygon points={t.top} fill={t.fill} stroke="rgba(0,0,0,0.06)" />
        </g>
      ))}
      {/* Each bed's name, painted on the ground along its row. */}
      {layout.stakes.map((s, i) => (
        <text
          key={i}
          transform={`matrix(0.894 0.447 -0.894 0.447 ${s.x} ${s.y})`}
          fontSize={15}
          fontWeight={700}
          fill="#4a2e17"
          opacity={0.85}
          fontFamily={FONT}
          aria-hidden="true"
        >
          {s.title.length > 26 ? s.title.slice(0, 25) + "…" : s.title}
        </text>
      ))}
      {/* With a plant in focus the ground goes dim so its roots stand out. */}
      {focus && (
        <rect
          className="valley-dusk"
          pointerEvents="none"
          x={layout.edge.x0}
          y={layout.edge.y0}
          width={layout.edge.x1 - layout.edge.x0}
          height={layout.edge.y1 - layout.edge.y0}
          fill="#1d2a14"
          opacity={0.42}
        />
      )}
      {/* Roots between tied plants, on the ground under everything that stands. */}
      {arcs.map((a) =>
        a.on ? (
          <g key={a.key} className="valley-root on" onClick={() => onLinkPick?.(a.tie.a, a.tie.b)}>
            <path d={a.d} fill="none" stroke="transparent" strokeWidth={16} />
            <path d={a.d} fill="none" stroke="#2b1a0c" strokeWidth={10} strokeLinecap="round" strokeLinejoin="round" pointerEvents="none" />
            <path d={a.d} fill="none" stroke={a.tie.manual ? "#ffd166" : "#f4e6c0"} strokeWidth={5} strokeLinecap="round" strokeLinejoin="round" strokeDasharray={a.tie.manual ? undefined : "10 6"} pointerEvents="none" />
            <path className="valley-sap" d={a.d} fill="none" stroke="#ffffff" strokeWidth={2} strokeDasharray="3 14" strokeLinecap="round" pointerEvents="none" />
          </g>
        ) : (
          <g key={a.key} className="valley-root" onClick={() => onLinkPick?.(a.tie.a, a.tie.b)} opacity={0.55}>
            <path d={a.d} fill="none" stroke="transparent" strokeWidth={12} />
            <path d={a.d} fill="none" stroke="#6b4226" strokeWidth={3} strokeLinecap="round" strokeLinejoin="round" strokeDasharray={a.tie.manual ? undefined : "6 5"} pointerEvents="none" />
          </g>
        ),
      )}
      {layout.heap && (
        <g transform={`translate(${layout.heap.x} ${layout.heap.y})`} className="valley-heap" role="button" tabIndex={0} aria-label={`${mulchCount} resting under mulch`} onClick={onMulchPile} onKeyDown={(e) => e.key === "Enter" && onMulchPile()}>
          <ellipse cx={0} cy={2} rx={26} ry={10} fill="rgba(0,0,0,0.2)" />
          <path d="M-24 0 C -20 -16, -6 -24, 0 -24 C 8 -24, 20 -16, 24 0 Z" fill="#c9a24e" stroke="#7a5a26" strokeWidth={1.5} />
          {[-14, -6, 2, 10].map((x, i) => (
            <path key={i} d={`M${x} -4 l 4 -14`} stroke="#e3c06a" strokeWidth={1.4} />
          ))}
          <title>{`${mulchCount} resting under mulch: click to see them`}</title>
        </g>
      )}
      {standing.map((item) => {
        if (item.kind === "sign") {
          const s = item.s;
          return (
        <g
          key={`sign${s.key}`}
          transform={`translate(${s.x} ${s.y - 30})`}
          className="valley-sign"
          role="button"
          tabIndex={0}
          aria-label={`${s.title}${s.crowded ? " (crowded)" : ""}: open the field`}
          onClick={() => onFieldPick?.(s.key)}
          onKeyDown={(e) => e.key === "Enter" && onFieldPick?.(s.key)}
        >
          <rect x={-4} y={0} width={8} height={34} fill="#6b4226" stroke="#3b2412" strokeWidth={2} />
          <rect x={-(s.title.length * 12 + 30) / 2} y={-34} width={s.title.length * 12 + 30} height={34} rx={4} fill={s.crowded ? "#f0b25a" : "#d8a464"} stroke={s.crowded ? "#b5471b" : "#5a3a1e"} strokeWidth={3}>
            {s.crowded && <title>More beds than this field holds comfortably</title>}
          </rect>
          <rect x={-(s.title.length * 12 + 30) / 2 + 7} y={-27} width={12} height={12} rx={2} fill={s.color} stroke="#5a3a1e" strokeWidth={1.5} />
          <text x={8} y={-10} textAnchor="middle" fontSize={20} fontWeight={700} fill="#3b2412" fontFamily={FONT}>
            {s.title}
          </text>
        </g>
          );
        }
        const { p, x, y, color } = item.x;
        const s = shape(p);
        const lk = look(p);
        const leaf = LEAF[lk];
        const top = { sprout: -26, bud: -42, flower: -54, tree: -92 }[s];
        const big = Math.min(1.25, 0.85 + p.connections * 0.05);
        return (
          <g
            key={p.id}
            className={`valley-plant ${focus && dimmed(p) ? "gray" : ""}`}
            transform={`translate(${x} ${y})`}
            opacity={focus && dimmed(p) ? 0.28 : dimmed(p) ? 0.35 : suggested.has(p.id) ? 0.55 : 1}
            role="button"
            tabIndex={0}
            aria-label={`${p.title}: ${p.condition}`}
            onClick={() => onPick(p)}
            onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && onPick(p)}
            onMouseEnter={(e) => onHover(p, e.clientX, e.clientY)}
            onMouseMove={(e) => onHover(p, e.clientX, e.clientY)}
            onMouseLeave={(e) => onHover(null, e.clientX, e.clientY)}
          >
            <rect x={-26} y={top - 8} width={52} height={-top + 22} fill="transparent" />
            <ellipse className="valley-hit" cx={0} cy={4} rx={16} ry={7} fill="rgba(0,0,0,0.22)" />
            {highlight === p.id && <ellipse cx={0} cy={2} rx={30} ry={14} fill="none" stroke="#fff6b0" strokeWidth={3} />}
            {suggested.has(p.id) && <ellipse cx={0} cy={2} rx={26} ry={12} fill="none" stroke="#fff" strokeWidth={2} strokeDasharray="4 4" />}
            {s === "sprout" && (
              <>
                <path d="M0 3 V-10" stroke="#3e6f2a" strokeWidth={3} />
                <ellipse cx={-7} cy={-13} rx={8} ry={4.5} fill={leaf} stroke="#263815" strokeWidth={1.5} transform="rotate(-28 -7 -13)" />
                <ellipse cx={7} cy={-13} rx={8} ry={4.5} fill={leaf} stroke="#263815" strokeWidth={1.5} transform="rotate(28 7 -13)" />
              </>
            )}
            {s === "bud" && (
              <>
                <path d="M0 3 V-22" stroke="#3e6f2a" strokeWidth={3} />
                <ellipse cx={-7} cy={-10} rx={8} ry={4} fill={leaf} stroke="#263815" strokeWidth={1.5} transform="rotate(-20 -7 -10)" />
                <ellipse cx={7} cy={-14} rx={8} ry={4} fill={leaf} stroke="#263815" strokeWidth={1.5} transform="rotate(20 7 -14)" />
                <ellipse cx={0} cy={-28} rx={6.5} ry={8.5} fill={color} stroke="#3b2412" strokeWidth={1.5} />
                <path d="M-4 -24 Q 0 -20 4 -24" stroke={shade(leaf, -0.2)} strokeWidth={2} fill="none" />
              </>
            )}
            {s === "flower" && (
              <>
                <path d="M0 3 V-28" stroke="#3e6f2a" strokeWidth={3} />
                <ellipse cx={-8} cy={-11} rx={9} ry={4.5} fill={leaf} stroke="#263815" strokeWidth={1.5} transform="rotate(-20 -8 -11)" />
                <ellipse cx={8} cy={-17} rx={9} ry={4.5} fill={leaf} stroke="#263815" strokeWidth={1.5} transform="rotate(20 8 -17)" />
                {[[0, -43], [7.6, -37.5], [4.7, -28.6], [-4.7, -28.6], [-7.6, -37.5]].map(([cx, cy], i) => (
                  <circle key={i} cx={cx} cy={cy} r={6.5} fill={color} stroke="#3b2412" strokeWidth={1.2} />
                ))}
                <circle cx={0} cy={-35} r={5} fill="#ffd85a" stroke="#3b2412" strokeWidth={1.2} />
              </>
            )}
            {s === "tree" && (
              <>
                <LeafyTree seed={p.id} leaf={leaf} blossom={color} scale={big} fruit={p.done_sprouts} season={season} />
                {p.done_sprouts >= 3 && lk !== "wilt" && (
                  <g transform={`translate(${14 * big} ${-62 * big})`}>
                    <ellipse cx={0} cy={0} rx={9} ry={4.5} fill="#7a5530" stroke="#3b2412" strokeWidth={1} />
                    <path d="M-8 -1 q 4 3 8 0 q 4 3 8 0" stroke="#a37a48" strokeWidth={1} fill="none" />
                    {p.done_sprouts >= 6 ? (
                      <g className="valley-chick">
                        <circle cx={0} cy={-4} r={3.6} fill="#f6d65a" stroke="#3b2412" strokeWidth={0.8} />
                        <path d="M3 -4 l 3 1 l -3 1 z" fill="#e8892f" />
                      </g>
                    ) : (
                      <>
                        <ellipse cx={-2.5} cy={-2.5} rx={2.4} ry={3} fill="#bfe3f0" stroke="#3b2412" strokeWidth={0.6} />
                        <ellipse cx={2.5} cy={-2.5} rx={2.4} ry={3} fill="#bfe3f0" stroke="#3b2412" strokeWidth={0.6} />
                      </>
                    )}
                  </g>
                )}
              </>
            )}
            {lk !== "ok" && (
              <g transform={`translate(${s === "tree" ? 26 : 14} ${top})`}>
                <circle r={10} fill={lk === "wilt" ? "#d9542f" : "#3d8fd1"} stroke="#fff" strokeWidth={2} />
                <path d="M0 -6 C 4 -1, 5 2, 0 6 C -5 2, -4 -1, 0 -6 Z" fill="#fff" />
              </g>
            )}
            {effect?.id === p.id && (
              <g className="valley-poof" pointerEvents="none">
                <circle cx={0} cy={-20} r={18} fill="none" stroke="#fff6b0" strokeWidth={3} />
                <circle cx={0} cy={-20} r={28} fill="none" stroke="#fff" strokeWidth={2} />
              </g>
            )}
          </g>
        );
      })}

      <ValleyLife
        watch={watch}
        effect={effect}
        season={season}
        hour={clock.hour}
        pond={pond ? { x: pond.x - 34, y: pond.y + 4 } : null}
        scarecrow={scarecrow}
        calm={nudges.size === 0}
        harvests={harvests ?? null}
        perches={perches} grass={layout.grass} island={layout.island} width={layout.width} height={layout.height} arcs={arcs.filter((a) => a.on).map((a) => a.d)} />



      {/* Names and tie labels sit on top of everything, so nothing hides them. */}
      {layout.placed
        .filter(({ p }) => names || highlight === p.id || focus === p.id)
        .map(({ p, x, y }) => {
          const t = p.label.length > 20 ? p.label.slice(0, 19) + "…" : p.label;
          const w = t.length * 8.2 + 14;
          return (
            <g key={`n${p.id}`} transform={`translate(${x} ${y + 12})`} pointerEvents="none">
              <rect x={-w / 2} y={0} width={w} height={22} rx={4} fill={p.id === focus ? "#ffd166" : "rgba(255,246,222,0.97)"} stroke="#5a3a1e" strokeWidth={p.id === focus ? 2 : 1.2} />
              <text y={16} textAnchor="middle" fontSize={15} fill="#3b2412" fontFamily={FONT}>
                {t}
              </text>
            </g>
          );
        })}
      {callouts.map((c) => {
        const edge = c.up ? c.cy + 21 : c.cy - 21;
        return (
          <g key={`c${c.other}`} className="valley-callout" role="button" tabIndex={0} onClick={() => onLinkPick?.(c.tie.a, c.tie.b)} onKeyDown={(e) => e.key === "Enter" && onLinkPick?.(c.tie.a, c.tie.b)}>
            <title>{c.tie.why ? `${tieLabel(c.tie)}: ${c.tie.why}` : c.tie.because ? `The Gardener tied these because they're ${c.tie.because}. Click to say how they're really connected, or to untie them.` : "Click to say how these two are connected"}</title>
            <path d={`M ${c.x} ${c.ly} L ${c.cx} ${edge}`} stroke="#3b2412" strokeWidth={4} opacity={0.35} fill="none" />
            <path d={`M ${c.x} ${c.ly} L ${c.cx} ${edge}`} stroke="#fff6b0" strokeWidth={2} fill="none" />
            <circle cx={c.x} cy={c.ly} r={4} fill="#ffd166" stroke="#3b2412" strokeWidth={1.2} />
            <g transform={`translate(${c.cx - c.w / 2} ${c.cy - 21})`}>
              <rect x={0} y={0} width={c.w} height={42} rx={7} fill="#fff8e6" stroke="#5a3a1e" strokeWidth={1.6} />
              <rect x={0} y={0} width={6} height={42} rx={2} fill={c.tie.manual ? "#ffd166" : "#e8dcc0"} />
              <text x={14} y={18} fontSize={17} fill="#3b2412" fontFamily={FONT}>
                {c.name}
              </text>
              <text x={14} y={35} fontSize={14} fill="#7a5a3a" fontFamily={FONT}>
                {c.line2}
              </text>
            </g>
          </g>
        );
      })}

      {effect?.label &&
        (() => {
          const at = pos.get(effect.id);
          if (!at) return null;
          return (
            <g className="valley-pop" transform={`translate(${at.x} ${at.y - 70})`} pointerEvents="none">
              <rect x={-(effect.label.length * 3.6 + 10)} y={-14} width={effect.label.length * 7.2 + 20} height={24} rx={12} fill="#2f4a33" />
              <text y={3} textAnchor="middle" fontSize={13} fill="#fff" fontFamily={FONT}>
                {effect.label}
              </text>
            </g>
          );
        })()}
    </svg>
  );
}
