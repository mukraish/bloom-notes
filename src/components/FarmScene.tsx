// The farm: one animated, pixel-art landscape where every seed is a plant.
//
// The kind of plant shows how connected a seed is: a tree for a seed many
// others relate to, a flower for a few, a single fruit on the vine for one
// or none. Its size shows how far it has grown, its colour how well it's
// looked after (brown needs you, green is fine), fruit its finished sprouts.
// Each plant has a plaque saying what it is in a word or two. Roots run
// underground only between connected seeds; click one to say why they're
// connected.

import { useEffect, useMemo, useState } from "react";
import type { Nudge, Plant } from "../lib/types";
import { Grid, memo } from "./pixel";
import { bushTree, butterfly, cloud, plantSprite, sun, type Sprite } from "./pixelPlants";
import { Critters } from "./Critters";

/** A short burst of animation where something just happened to a plant. */
export type Effect = { id: string; kind: "mulch" | "compost" | "graft" | "sun" | "harvest"; label?: string };

/** The plant's health at a glance: the edge of its tilled patch (and the legend). */
export const MOUND: Record<Plant["condition"], string> = {
  thriving: "#62b851",
  overgrown: "#8aa83a",
  thirsty: "#e3b53a",
  dormant: "#b5a78c",
  "gone-to-seed": "#d8cdb0",
  wilting: "#e0782b",
  rotting: "#b23b26",
};

// ------------------------------------------------------------ layout

const BASE_GROUND = 262; // y of the ground line at the base height
const BASE_HEIGHT = 450; // smallest scene height
const SLOT: Record<Plant["form"], number> = { fruit: 132, flower: 156, tree: 260 }; // px per plant
const FIELD_PAD = 46;
const BED_GAP = 40;
const GRASS = 12; // the grass edge, seen from the side
const PLAQUE_Y = GRASS + 4; // plant plaques, set into the soil
const ROW_Y = GRASS + 30; // a marker along each bed's row, with its name
const ROOT_TOP = GRASS + 56; // roots run below them
const INK = "#3b2410";
const WOOD = "#c8925a";
const WOOD_DARK = "#4a2f17";
const FONT = "ui-rounded, -apple-system, BlinkMacSystemFont, system-ui, sans-serif";

export interface Field {
  key: string;
  title: string;
  /** Most relevant first, in both lists. */
  beds: { key: string; title: string; plants: Plant[] }[];
  /** Where it sits, as a compass point seen from the front: se is most
   * relevant (forward, right), nw least (behind, left). */
  place?: string;
  /** Beds it holds comfortably (notes, for the Nursery); null: no limit. */
  limit?: number | null;
  /** Beds (or notes) in it, for the limit. */
  size?: number;
}

/** Fields in order of relevance: the compass order, front-right first. */
export const PLACES = ["se", "ne", "e", "s", "c", "sw", "w", "n", "nw"];

interface Placed {
  plant: Plant;
  x: number;
  field: string;
}

function hash(s: string) {
  let h = 2166136261;
  for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return h >>> 0;
}

/** 0 = brown (needs attention) … 1 = green (recently looked after). */
/** How wide a field is drawn, so fields can be packed into rows. */
export function fieldWidth(f: Field): number {
  let x = Math.max(150, f.title.length * 12.8 + 60);
  f.beds.forEach((bed, bi) => {
    if (bi > 0) x += BED_GAP;
    x += 8 + bed.plants.reduce((n, p) => n + (SLOT[p.form] ?? SLOT.flower), 0);
  });
  return x + FIELD_PAD + 24;
}
export const SCENE_HEIGHT = BASE_HEIGHT;

/** Packs fields into `rows` rows of about equal width, keeping their order. */
export function packFields(fields: Field[], rows: number): Field[][] {
  const total = fields.reduce((n, f) => n + fieldWidth(f), 0);
  const target = total / rows;
  const out: Field[][] = [[]];
  let w = 0;
  for (const f of fields) {
    const fw = fieldWidth(f);
    if (out[out.length - 1].length && w + fw / 2 > target * out.length && out.length < rows) out.push([]);
    out[out.length - 1].push(f);
    w += fw;
  }
  return out;
}

export function vitality(p: Plant): number {
  const care = Math.max(p.sunlight, p.water);
  const cap: Record<Plant["condition"], number> = {
    thriving: 1,
    overgrown: 1,
    dormant: 0.55,
    "gone-to-seed": 0.6,
    thirsty: 0.45,
    wilting: 0.2,
    rotting: 0,
  };
  // A healthy plant never looks fully brown just because it's been a while.
  const floor = p.condition === "thriving" ? 0.55 : 0;
  return Math.min(cap[p.condition], Math.max(floor, care));
}

const FLOWERS = ["#f7b733", "#ef6f91", "#a487ef", "#ff8c42", "#5eb0f2", "#f45b69"];

/** Draws a sprite's paths. */
function Art({ s, className }: { s: Sprite | { paths: Sprite["paths"] }; className?: string }) {
  return (
    <g className={className}>
      {s.paths.map((p) => (
        <path key={p.fill} d={p.d} fill={p.fill} />
      ))}
    </g>
  );
}

/** A wooden board with text: signs, plaques and tags. */
function Board({ x, y, text, size = 11, pad = 6, bold = false, tone = WOOD }: { x: number; y: number; text: string; size?: number; pad?: number; bold?: boolean; tone?: string }) {
  const w = Math.round(text.length * size * 0.58 + pad * 2);
  const h = Math.round(size + pad + 2);
  return (
    <g transform={`translate(${Math.round(x - w / 2)} ${Math.round(y)})`}>
      <rect width={w} height={h} fill={tone} stroke={WOOD_DARK} strokeWidth={2} />
      <rect x={1} y={1} width={w - 2} height={2} fill="#e3b47c" />
      <rect x={1} y={h - 3} width={w - 2} height={2} fill="#a8743f" />
      <text x={w / 2} y={h / 2 + size * 0.36} textAnchor="middle" fontSize={size} fontWeight={bold ? 700 : 500} fill={INK} fontFamily={FONT}>
        {text}
      </text>
    </g>
  );
}

const shorten = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + "…" : s);

// ------------------------------------------------------------ one plant

function PlantArt({ p, nudge, dim, suggested, rustle, onPick }: { p: Plant; nudge?: Nudge; dim: boolean; suggested: boolean; rustle: boolean; onPick: () => void }) {
  const h = hash(p.id);
  const v = vitality(p);
  const s = plantSprite(p, v);
  const form = p.form ?? "flower";
  const delay = -((h % 4000) / 1000);
  const patchW = form === "tree" ? 54 : form === "fruit" ? 66 : 38;
  const wet = p.water > 0.6;
  const above = s.top;

  return (
    <g className={`farm-plant ${dim ? "dim" : ""} cond-${p.condition}`} onClick={onPick} style={{ cursor: "pointer" }}>
      {/* A generous invisible hit area. */}
      <rect x={-Math.max(s.half, 30)} y={-above - 20} width={Math.max(s.half, 30) * 2} height={above + 20 + PLAQUE_Y + 22} fill="transparent" />

      {/* Needs you: a warm glow, the only thing drawn on a plant. */}
      {nudge && <ellipse cx={0} cy={-above / 2 + 4} rx={Math.max(s.half + 18, 40)} ry={above / 2 + 22} fill="url(#farm-need)" className="farm-need" />}

      {/* The tilled patch: dark when you wrote in it lately. */}
      <rect x={-patchW / 2} y={-3} width={patchW} height={8} fill={wet ? "#5b3a22" : "#8a5e3a"} stroke="#4a2f1b" strokeWidth={2} />
      {[-patchW / 2 + 6, -patchW / 2 + 14, patchW / 2 - 14, patchW / 2 - 6].map((x) => (
        <rect key={x} x={x} y={0} width={4} height={2} fill={wet ? "#47301c" : "#6f4a2c"} />
      ))}

      <g className={`${form === "tree" ? "" : "farm-sway"} ${suggested ? "farm-fading" : ""}`} style={{ animationDelay: `${delay}s` }}>
        <g className={rustle ? "farm-rustle" : ""}>
          <Art s={s} />
        </g>
      </g>

      {/* Butterflies visit flowers in bloom. */}
      {p.stage === "bloomed" && p.condition === "thriving" && (
        <g className="farm-butterfly">
          <animateMotion dur={`${7 + (h % 5)}s`} repeatCount="indefinite" begin={`${delay}s`} path={`M 0 ${-above - 6} c 30 -30 50 10 20 30 c -30 20 -60 -10 -40 -40 c 10 -15 25 -5 20 10 z`} />
          <Art s={butterfly(FLOWERS[(h + 2) % FLOWERS.length])} className="wing" />
        </g>
      )}
    </g>
  );
}

// ------------------------------------------------------------ the scene

interface SceneProps {
  /** A field's sign was clicked. */
  onFieldPick?: (key: string) => void;
  fields: Field[];
  nudges: Map<string, Nudge>;
  highlight: string | null;
  /** The plant being looked at: its roots light up. */
  focus: string | null;
  /** Plants offered for mulching. */
  suggested: Set<string>;
  effect: Effect | null;
  /** Seeds resting under mulch. */
  mulchCount: number;
  onMulchPile: () => void;
  dimmed: (p: Plant) => boolean;
  onPick: (p: Plant, x: number, y: number) => void;
  onHover: (p: Plant | null, x: number, y: number) => void;
  /** A root between two plants was clicked. */
  onLinkPick?: (a: Plant, b: Plant, clientX: number, clientY: number) => void;
  /** The visible area's width / height, so the scene fills it. */
  aspect: number;
  /** "mine": only roots you made ([[links]], saved connections), plus one
   *  bundled root per pair of fields; "all": every root. A plant in focus
   *  always shows all of its own. */
  roots?: "mine" | "all";
  /** The scene's own size, for zooming to fit. */
  onSize?: (width: number, height: number) => void;
}

/** A hill's outline as pixel steps. */
function steppedHill(width: number, base: number, amp: number, phase: number, step = 12) {
  let d = `M0 ${base}`;
  for (let x = 0; x <= width + step; x += step) {
    const y = Math.round((base - amp * (0.55 + 0.45 * Math.sin(x / 140 + phase) * Math.cos(x / 330 + phase * 2))) / 4) * 4;
    d += ` V${y} H${x + step}`;
  }
  return `${d} V${base + 40} H0 Z`;
}

export function FarmScene({ fields, nudges, highlight, focus, suggested, effect, mulchCount, onMulchPile, dimmed, onPick, onHover, onLinkPick, onFieldPick, aspect, roots = "mine", onSize }: SceneProps) {
  const [hoverField, setHoverField] = useState<string | null>(null);
  const [hoverLink, setHoverLink] = useState<string | null>(null);
  // A visiting rabbit or bird is nibbling or perching on this plant.
  const [rustling, setRustling] = useState<string | null>(null);

  const { placed, fieldSpans, stakes, pile, width, height: HEIGHT, ground: GROUND } = useMemo(() => {
    const placed: Placed[] = [];
    const fieldSpans: { key: string; title: string; x0: number; x1: number }[] = [];
    const stakes: { x: number; x1: number; title: string }[] = [];
    let x = 30;
    for (const f of fields) {
      const x0 = x;
      x += Math.max(150, f.title.length * 12.8 + 60);
      f.beds.forEach((bed, bi) => {
        if (bi > 0) x += BED_GAP;
        const start = x;
        x += 8;
        for (const plant of bed.plants) {
          const slot = SLOT[plant.form] ?? SLOT.flower;
          placed.push({ plant, x: Math.round(x + slot / 2), field: f.key });
          x += slot;
        }
        stakes.push({ x: start, x1: x, title: bed.title });
      });
      x += FIELD_PAD;
      fieldSpans.push({ key: f.key, title: f.title, x0, x1: x });
      x += 24;
    }
    const pile = mulchCount > 0 ? x + 70 : null;
    if (pile !== null) x += 170;
    const content = x + 30;
    const width = Math.max(content, BASE_HEIGHT * aspect);
    const height = Math.min(Math.max(BASE_HEIGHT, width / aspect), BASE_HEIGHT * 1.45);
    const shift = (height - BASE_HEIGHT) * 0.7;
    return { placed, fieldSpans, stakes, pile, width: Math.max(width, height * aspect), height, ground: Math.round(BASE_GROUND + shift) };
  }, [fields, aspect, mulchCount]);

  useEffect(() => onSize?.(width, HEIGHT), [width, HEIGHT, onSize]);

  // Roots between connected plants, each pair once.
  const at = useMemo(() => new Map(placed.map((p) => [p.plant.id, p])), [placed]);
  const links = useMemo(() => {
    const seen = new Set<string>();
    const out: { a: Placed; b: Placed; score: number; kind?: string | null; manual: boolean; why?: string | null }[] = [];
    for (const p of placed) {
      for (const l of p.plant.links ?? []) {
        const o = at.get(l.id);
        const key = [p.plant.id, l.id].sort().join("|");
        if (!o || seen.has(key)) continue;
        seen.add(key);
        out.push({ a: p, b: o, score: l.score, kind: l.kind, manual: l.manual, why: l.why });
      }
    }
    return out;
  }, [placed, at]);

  // Which roots to draw: a plant in focus shows all of its own; otherwise
  // the ones you made, and (in "mine") one bundle per pair of fields for
  // the rest that cross between fields.
  const { shown, bundles } = useMemo(() => {
    const touches = (l: (typeof links)[number]) => focus !== null && (l.a.plant.id === focus || l.b.plant.id === focus);
    if (focus !== null) return { shown: links.filter(touches), bundles: [] };
    if (roots === "all") return { shown: links, bundles: [] };
    const span = new Map(fieldSpans.map((f) => [f.key, f]));
    const pairs = new Map<string, { a: (typeof fieldSpans)[number]; b: (typeof fieldSpans)[number]; n: number }>();
    for (const l of links) {
      if (l.manual || l.a.field === l.b.field) continue;
      const [fa, fb] = [l.a.field, l.b.field].sort((x, y) => (span.get(x)!.x0 < span.get(y)!.x0 ? -1 : 1));
      const k = `${fa}|${fb}`;
      const cur = pairs.get(k) ?? { a: span.get(fa)!, b: span.get(fb)!, n: 0 };
      cur.n += 1;
      pairs.set(k, cur);
    }
    return { shown: links.filter((l) => l.manual), bundles: [...pairs.values()] };
  }, [links, focus, roots, fieldSpans]);

  const hillTrees = useMemo(() => {
    const out: { x: number; shade: string }[] = [];
    for (let x = 60; x < width; x += 70 + (hash(String(x)) % 90)) out.push({ x, shade: hash(String(x)) % 3 ? "#4f9a45" : "#3f8a4a" });
    return out;
  }, [width]);

  const pileArt = useMemo(
    () =>
      memo("hay", () => {
        const g = new Grid(40, 16);
        g.ellipse(20, 14, 19, 11, "#c99b52").ellipse(19, 13, 15, 8, "#ddb26a");
        for (let i = 0; i < 22; i++) g.set(5 + ((i * 7) % 30), 6 + ((i * 5) % 8), i % 2 ? "#f1d08b" : "#a87b38");
        return g.outline("#6b4a22", true).paths(3, -60, -45);
      }),
    [],
  );

  return (
    <svg className="farm-svg pixel" style={{ aspectRatio: `${width} / ${HEIGHT}` }} viewBox={`0 0 ${width} ${HEIGHT}`} role="img" aria-label="Your garden as a farm">
      <defs>
        <radialGradient id="farm-need">
          <stop offset="0" stopColor="#ffd66b" stopOpacity="0.85" />
          <stop offset="0.55" stopColor="#ffbf3f" stopOpacity="0.35" />
          <stop offset="1" stopColor="#ffbf3f" stopOpacity="0" />
        </radialGradient>
        <radialGradient id="farm-sunlit">
          <stop offset="0" stopColor="#fff3b0" stopOpacity="0.6" />
          <stop offset="1" stopColor="#fff3b0" stopOpacity="0" />
        </radialGradient>
        <pattern id="farm-dirt" width="48" height="36" patternUnits="userSpaceOnUse">
          <rect width="48" height="36" fill="#7a5233" />
          <rect x="6" y="6" width="6" height="3" fill="#6a4529" />
          <rect x="30" y="18" width="9" height="3" fill="#6a4529" />
          <rect x="18" y="27" width="3" height="3" fill="#94683f" />
          <rect x="39" y="6" width="3" height="3" fill="#94683f" />
          <rect x="9" y="21" width="3" height="3" fill="#5b3a22" />
        </pattern>
        <pattern id="farm-dirt-deep" width="48" height="36" patternUnits="userSpaceOnUse">
          <rect width="48" height="36" fill="#5e3d25" />
          <rect x="12" y="9" width="6" height="3" fill="#523420" />
          <rect x="33" y="24" width="3" height="3" fill="#77502f" />
        </pattern>
        <pattern id="farm-grass" width="24" height={GRASS} patternUnits="userSpaceOnUse">
          <rect width="24" height={GRASS} fill="#6cbf45" />
          <rect y={GRASS - 3} width="24" height="3" fill="#4d9a36" />
          <rect x="3" y="0" width="3" height="3" fill="#8fd65a" />
          <rect x="15" y="3" width="3" height="3" fill="#8fd65a" />
          <rect x="9" y="6" width="3" height="3" fill="#57a83c" />
        </pattern>
      </defs>

      {/* Sky in bands, the sun and drifting clouds. */}
      {["#7cc6ef", "#8fd0f2", "#a5daf3", "#bce4f4", "#d3eef3"].map((c, i, all) => (
        <rect key={c} y={(GROUND * i) / all.length} width={width} height={GROUND / all.length + 1} fill={c} />
      ))}
      <g transform={`translate(${Math.min(width, HEIGHT * aspect) - 100} 76)`} className="farm-sun-rays">
        <Art s={{ paths: sun() }} />
      </g>
      {[0, 1, 2, 3].map((i) => (
        <g key={i} className="farm-cloud" style={{ animationDuration: `${80 + i * 25}s`, animationDelay: `${-i * 30}s`, ["--travel" as string]: `${width + 200}px` }}>
          <g transform={`translate(-160 ${30 + i * 36})`} opacity={0.95}>
            <Art s={{ paths: cloud(i) }} />
          </g>
        </g>
      ))}

      {/* Hills in pixel steps, with trees along the near one. */}
      <path d={steppedHill(width, GROUND - 26, 70, 1.3)} fill="#9fd27f" />
      <path d={steppedHill(width, GROUND - 6, 42, 4.1)} fill="#82c262" />
      {hillTrees.map((t) => (
        <g key={t.x} transform={`translate(${t.x} ${GROUND - 62}) scale(0.55)`} opacity={0.35}>
          <Art s={{ paths: bushTree(t.shade) }} />
        </g>
      ))}

      {/* Fields: a fence and a signpost. */}
      {fieldSpans.map((f) => (
        <g key={f.key} onMouseEnter={() => setHoverField(f.key)} onMouseLeave={() => setHoverField(null)}>
          <title>{`${f.title}: click for a summary of this field`}</title>
          {/* A short fence at each end marks the field, without hiding the plants. */}
          {[f.x0, f.x1 - 84].map((fx) => (
            <g key={fx}>
              {[GROUND - 26, GROUND - 14].map((y) => (
                <rect key={y} x={fx} y={y} width={84} height={5} fill={hoverField === f.key ? "#d39a5c" : "#c08a50"} stroke={WOOD_DARK} strokeWidth={2} />
              ))}
              {[0, 40, 80].map((dx) => (
                <g key={dx} transform={`translate(${fx + dx - 4} ${GROUND - 36})`}>
                  <rect width={9} height={36} fill="#a8743f" stroke={WOOD_DARK} strokeWidth={2} />
                  <rect x={1} y={1} width={7} height={3} fill="#d39a5c" />
                </g>
              ))}
            </g>
          ))}
          {/* the field's ground, a little darker, so you see where it starts and ends */}
          <rect x={f.x0} y={GROUND + GRASS} width={f.x1 - f.x0} height={6} fill="#5e3d25" opacity={0.5} />
          <g transform={`translate(${f.x0 + 30} ${GROUND - 128})`} className={`farm-sign ${hoverField === f.key ? "hover" : ""}`} onClick={() => onFieldPick?.(f.key)} style={{ cursor: onFieldPick ? "pointer" : undefined }}>
            <rect x={-4} y={36} width={10} height={92} fill="#8a6239" stroke={WOOD_DARK} strokeWidth={2} />
            <Board x={Math.max(60, f.title.length * 6.4 + 22)} y={0} text={f.title} size={22} pad={10} bold />
          </g>
        </g>
      ))}

      {/* The ground, seen from the side: grass on top, soil below. */}
      <rect y={GROUND + GRASS} width={width} height={(HEIGHT - GROUND) * 0.45} fill="url(#farm-dirt)" />
      <rect y={GROUND + GRASS + (HEIGHT - GROUND) * 0.45} width={width} height={HEIGHT} fill="url(#farm-dirt-deep)" />
      <rect y={GROUND} width={width} height={GRASS} fill="url(#farm-grass)" />

      {/* Each bed's row: a marker plank in the soil, with the bed's name. */}
      {stakes.map((s, i) => (
        <g key={i} transform={`translate(0 ${GROUND + ROW_Y + 8})`}>
          <title>{`Bed: ${s.title}`}</title>
          <Board x={s.x + 8 + (shorten(`▸ ${s.title}`, 26).length * 11 * 0.58 + 10) / 2} y={0} text={shorten(`▸ ${s.title}`, 26)} size={11} pad={4} bold tone="#e0b27a" />
        </g>
      ))}

      {/* Ties between fields, bundled: one root per pair, with a count. */}
      <g className="farm-bundles">
        {bundles.map(({ a, b, n }) => {
          const ax = (a.x0 + a.x1) / 2;
          const bx = (b.x0 + b.x1) / 2;
          const top = GROUND + ROOT_TOP + 26;
          const depth = Math.min(HEIGHT - 20, top + 30 + Math.abs(bx - ax) * 0.06);
          const d = `M ${ax} ${top} C ${ax} ${depth}, ${bx} ${depth}, ${bx} ${top}`;
          return (
            <g key={`${a.key}|${b.key}`} className="farm-bundle" onClick={() => onFieldPick?.(a.key)} style={{ cursor: "pointer" }}>
              <title>{`${a.title} and ${b.title} share ${n} ${n === 1 ? "tie" : "ties"}: hover a plant to see its own roots`}</title>
              <path d={d} stroke="transparent" strokeWidth={16} fill="none" />
              <path d={d} stroke="#3a2414" strokeWidth={4 + Math.min(n, 6)} fill="none" strokeDasharray="2 8" strokeLinecap="round" opacity={0.7} />
              <Board x={(ax + bx) / 2} y={top * 0.2 + depth * 0.8 - 8} text={`${n} ${n === 1 ? "tie" : "ties"}`} size={10} pad={3} tone="#d9b98c" />
            </g>
          );
        })}
      </g>

      {/* Roots: only between connected seeds. Click one to say why they're connected. */}
      <g className="farm-links">
        {shown.map(({ a, b, score, kind, manual, why }) => {
          const key = `${a.plant.id}|${b.plant.id}`;
          const lit = (focus !== null && (a.plant.id === focus || b.plant.id === focus)) || hoverLink === key;
          const faded = focus !== null && !lit;
          const dx = Math.abs(b.x - a.x);
          const top = GROUND + ROOT_TOP;
          const depth = top + Math.min(HEIGHT - top - 24, 18 + dx * 0.2);
          const d = `M ${a.x} ${GROUND + 4} V ${top} C ${a.x} ${depth}, ${b.x} ${depth}, ${b.x} ${top} V ${GROUND + 4}`;
          const colour = manual ? "#e8c170" : score > 0.8 ? "#e6c79a" : "#cfa877";
          const midY = top * 0.25 + depth * 0.75;
          return (
            <g
              key={key}
              className={`farm-link ${lit ? "lit" : ""}`}
              opacity={faded ? 0.15 : lit ? 1 : 0.75}
              onMouseEnter={() => setHoverLink(key)}
              onMouseLeave={() => setHoverLink(null)}
              onClick={(e) => onLinkPick?.(a.plant, b.plant, e.clientX, e.clientY)}
              style={{ cursor: onLinkPick ? "pointer" : undefined }}
            >
              <title>{`${a.plant.label} ↔ ${b.plant.label}${kind ? ` · ${kind}` : ""}${why ? `: ${why}` : ""} (click to say why)`}</title>
              <path d={d} stroke="transparent" strokeWidth={18} fill="none" />
              <path d={d} stroke="#3a2414" strokeWidth={lit ? 9 : 6 + score * 2} fill="none" strokeLinejoin="round" />
              <path d={d} stroke={lit ? "#ffe9a8" : colour} strokeWidth={lit ? 5 : 3 + score * 2} fill="none" strokeLinejoin="round" />
              {lit && <path d={d} stroke="#fff6cf" strokeWidth={2} fill="none" className="farm-link-flow" />}
              {(kind || why || lit) && <Board x={(a.x + b.x) / 2} y={midY - 9} text={shorten(kind || (why ? "why…" : "＋ why?"), 18)} size={10} pad={3} tone={manual ? "#f0cf8a" : "#e8c79a"} />}
            </g>
          );
        })}
      </g>

      {/* Plants, each with a plaque saying what it is. */}
      {placed.map(({ plant, x }) => (
        <g
          key={plant.id}
          id={`plant-${plant.id}`}
          transform={`translate(${x} ${GROUND})`}
          className={highlight === plant.id ? "farm-highlight" : ""}
          onMouseEnter={(e) => onHover(plant, e.clientX, e.clientY)}
          onMouseMove={(e) => onHover(plant, e.clientX, e.clientY)}
          onMouseLeave={(e) => onHover(null, e.clientX, e.clientY)}
        >
          <PlantArt p={plant} nudge={nudges.get(plant.id)} dim={dimmed(plant)} suggested={suggested.has(plant.id)} rustle={rustling === plant.id} onPick={() => onPick(plant, x, GROUND)} />
          <g className={dimmed(plant) ? "farm-plaque dim" : "farm-plaque"} onClick={() => onPick(plant, x, GROUND)} style={{ cursor: "pointer" }}>
            <Board x={0} y={PLAQUE_Y} text={shorten(plant.label || plant.title || "Note", 18)} size={12} pad={4} tone="#f3e2c0" />
          </g>
        </g>
      ))}

      {/* The mulch heap: seeds resting out of the way. */}
      {pile !== null && (
        <g transform={`translate(${pile} ${GROUND})`} className="farm-pile" onClick={onMulchPile} style={{ cursor: "pointer" }}>
          <Art s={{ paths: pileArt }} />
          <Board x={0} y={-82} text={`🌾 ${mulchCount} resting`} size={12} pad={5} bold />
        </g>
      )}

      {/* What just happened, played out where it happened. */}
      {effect && at.get(effect.id) && (
        <g key={`${effect.id}-${effect.kind}`} transform={`translate(${at.get(effect.id)!.x} ${GROUND})`} className={`farm-fx fx-${effect.kind}`}>
          {effect.kind === "mulch" &&
            Array.from({ length: 16 }).map((_, i) => (
              <rect key={i} x={-30 + i * 4} y={-130 - (i % 4) * 14} width={3} height={6} fill={i % 2 ? "#e8c27a" : "#b88a3e"} className="fx-fall" style={{ animationDelay: `${(i % 5) * 0.06}s` }} />
            ))}
          {effect.kind === "compost" &&
            Array.from({ length: 10 }).map((_, i) => (
              <rect key={i} width={6} height={3} fill={i % 2 ? "#a4692f" : "#c98f3f"} transform={`translate(${-24 + i * 5} ${-80 - (i % 3) * 20})`} className="fx-swirl" style={{ animationDelay: `${i * 0.05}s` }} />
            ))}
          {effect.kind === "graft" && <rect x={-40} y={-100} width={80} height={80} fill="none" stroke="#9be07a" strokeWidth={5} className="fx-ring" />}
          {effect.kind === "sun" && (
            <g transform="translate(0 -90)" className="fx-ring">
              <Art s={{ paths: sun() }} />
            </g>
          )}
          {effect.label && (
            <text y={-150} textAnchor="middle" fontSize={20} fontWeight={700} fill="#fff" stroke="#5b3c1e" strokeWidth={4} paintOrder="stroke" className="fx-rise" fontFamily={FONT}>
              {effect.label}
            </text>
          )}
        </g>
      )}

      {/* Rabbits and birds drop by now and then. */}
      <Critters spots={placed.map(({ plant, x }) => ({ id: plant.id, x, top: plantSprite(plant, vitality(plant)).top, half: plantSprite(plant, vitality(plant)).half }))} ground={GROUND} width={width} onVisit={setRustling} />

      {/* A worm, because every farm needs one. */}
      <g className="farm-worm" style={{ ["--travel" as string]: `${width}px` }}>
        {[0, 6, 12, 18].map((x, i) => (
          <rect key={x} x={x} y={HEIGHT - 40 - (i % 2) * 3} width={6} height={5} fill="#e09a9a" stroke="#8a4a4a" strokeWidth={1} />
        ))}
      </g>
    </svg>
  );
}
