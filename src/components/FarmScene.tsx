// The farm: one animated landscape where every seed is a plant.
//
// Flourishing seeds stand tall above ground; new ones grow underground as
// seeds and bulbs with roots, breaking the surface as they mature. Colour
// shows attention: brown needs you, green has been looked after recently.
// Buds, flowers and fruit show progress (each finished sprout is a fruit).

import { useMemo, useState } from "react";
import type { Nudge, Plant } from "../lib/types";

// ------------------------------------------------------------ layout

const BASE_GROUND = 300; // y of the soil line at the base height
const BASE_HEIGHT = 500; // smallest scene height
const SLOT = 96; // px per plant
const PLANT_SCALE = 1.3;
const FIELD_PAD = 46; // px either side of a field
const BED_GAP = 34;

export interface Field {
  key: string;
  title: string;
  beds: { key: string; title: string; plants: Plant[] }[];
}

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

function mix(a: string, b: string, t: number) {
  const pa = [1, 3, 5].map((i) => parseInt(a.slice(i, i + 2), 16));
  const pb = [1, 3, 5].map((i) => parseInt(b.slice(i, i + 2), 16));
  return `rgb(${pa.map((v, i) => Math.round(v + (pb[i] - v) * t)).join(",")})`;
}

const leafColor = (v: number) => (v < 0.5 ? mix("#8a5a2b", "#b39a3e", v * 2) : mix("#b39a3e", "#4fae5c", (v - 0.5) * 2));
const stemColor = (v: number) => (v < 0.5 ? mix("#6f4a26", "#8c8a3a", v * 2) : mix("#8c8a3a", "#2f8a45", (v - 0.5) * 2));

const FLOWERS = ["#f7b733", "#ef6f91", "#a487ef", "#ff8c42", "#5eb0f2", "#f45b69"];
const FRUITS = ["#e63946", "#f4a261", "#9b5de5", "#e76f51", "#d62828"];

/** Height above ground (negative = depth below) for each stage. */
function reach(p: Plant): number {
  const extra = Math.min(60, (p.open_sprouts + p.done_sprouts) * 8);
  switch (p.stage) {
    case "seed":
      return -70;
    case "seedling":
      return -26;
    case "sprouting":
      return 34;
    case "growing":
      return 95 + extra;
    case "budding":
      return 120 + extra;
    case "bloomed":
      return 140 + extra;
  }
}

// ------------------------------------------------------------ one plant

function PlantArt({ p, nudge, dim, onPick }: { p: Plant; nudge?: Nudge; dim: boolean; onPick: () => void }) {
  const h = hash(p.id);
  const v = vitality(p);
  const leaf = leafColor(v);
  const stem = stemColor(v);
  const r = reach(p);
  const flower = FLOWERS[hash(p.bed ?? "seedbed") % FLOWERS.length];
  const fruit = FRUITS[h % FRUITS.length];
  const droop = p.condition === "rotting" ? 26 : p.condition === "wilting" ? 15 : p.condition === "thirsty" ? 5 : 0;
  const lean = ((h % 9) - 4) * 1.2;
  const delay = -((h % 4000) / 1000);
  const above = Math.max(0, r);

  // Roots: deeper and wider as the plant matures.
  const rootDepth = r < 0 ? -r + 22 : 30 + Math.min(70, above / 2);
  const roots = [-1, -0.4, 0.3, 1].map((d, i) => {
    const y0 = r < 0 ? -r : 0;
    return `M 0 ${y0} q ${d * 10} ${rootDepth * 0.4} ${d * (14 + (h >> i) % 12)} ${rootDepth}`;
  });

  const leaves: React.ReactNode[] = [];
  if (above > 20) {
    const pairs = Math.max(1, Math.floor(above / 30));
    for (let i = 0; i < pairs; i++) {
      const y = -above * ((i + 0.7) / (pairs + 0.6));
      const s = 1 - (i / pairs) * 0.35;
      leaves.push(
        <g key={i} transform={`translate(0 ${y})`}>
          <path className="farm-leaf" d={`M0 0 q ${12 * s} ${-12 * s} ${26 * s} ${-4 * s} q ${-12 * s} ${10 * s} ${-26 * s} ${4 * s}z`} fill={leaf} />
          <path className="farm-leaf" d={`M0 -4 q ${-12 * s} ${-12 * s} ${-26 * s} ${-4 * s} q ${12 * s} ${10 * s} ${26 * s} ${4 * s}z`} fill={leaf} />
        </g>,
      );
    }
  }

  // Fruit: one per finished sprout, hanging under the leaves.
  const fruits = p.stage === "growing" || p.stage === "budding" || p.stage === "bloomed" ? Math.min(6, p.done_sprouts) : 0;

  return (
    <g className={`farm-plant ${dim ? "dim" : ""} cond-${p.condition}`} onClick={onPick} style={{ cursor: "pointer" }}>
      {/* A generous invisible hit area covering roots and leaves. */}
      <rect x={-34} y={-Math.max(above, 30) - 30} width={68} height={Math.max(above, 30) + rootDepth + 50} fill="transparent" />

      {/* Roots (always below ground). */}
      <g className="farm-roots" stroke={mix("#7b5a3c", "#c9a36f", v)} strokeWidth={1.6} fill="none" strokeLinecap="round">
        {roots.map((d, i) => (
          <path key={i} d={d} style={{ animationDelay: `${delay}s` }} />
        ))}
      </g>

      {/* Underground stages: a seed or bulb. */}
      {r < 0 && (
        <g transform={`translate(0 ${-r})`}>
          <ellipse rx={p.stage === "seed" ? 8 : 11} ry={p.stage === "seed" ? 5.5 : 9} fill={mix("#7a4e2a", "#c08a4e", v)} className="farm-bulb" />
          {p.stage === "seedling" && (
            <path className="farm-shoot" d={`M0 -8 Q 3 ${r / 2} 0 ${r - 10}`} stroke={stem} strokeWidth={2.4} fill="none" strokeLinecap="round" />
          )}
        </g>
      )}
      {p.stage === "seedling" && (
        <g transform="translate(0 -10)">
          <path d="M0 0 q 7 -7 12 -2 q -6 4 -12 2z" fill={leaf} />
          <path d="M0 0 q -7 -7 -12 -2 q 6 4 12 2z" fill={leaf} />
        </g>
      )}

      {/* Above ground: sways from its base. */}
      {above > 0 && (
        <g className="farm-sway" style={{ animationDelay: `${delay}s`, ["--lean" as string]: `${lean}deg` }}>
          <g transform={`rotate(${droop})`}>
            <path d={`M0 0 Q ${lean * 1.5} ${-above / 2} 0 ${-above}`} stroke={stem} strokeWidth={above > 80 ? 4 : 3} fill="none" strokeLinecap="round" />
            {leaves}
            {Array.from({ length: fruits }).map((_, i) => {
              const y = -above * (0.25 + (i % 3) * 0.18);
              const x = (i % 2 ? 1 : -1) * (14 + (i % 3) * 3);
              return (
                <g key={`f${i}`} className="farm-fruit" style={{ animationDelay: `${delay + i * 0.3}s` }}>
                  <line x1={x * 0.6} y1={y - 8} x2={x} y2={y - 2} stroke={stem} strokeWidth={1} />
                  <circle cx={x} cy={y + 3} r={5.5} fill={fruit} />
                  <circle cx={x - 1.8} cy={y + 1.2} r={1.5} fill="#fff" opacity={0.55} />
                </g>
              );
            })}
            {p.stage === "budding" && (
              <g transform={`translate(0 ${-above})`}>
                <ellipse cy={-7} rx={6} ry={10} fill={flower} stroke={stem} strokeWidth={1.2} />
                <path d="M -6 -2 q 6 4 12 0" stroke={leaf} strokeWidth={3} fill="none" />
              </g>
            )}
            {p.stage === "bloomed" && p.condition !== "gone-to-seed" && (
              <g transform={`translate(0 ${-above})`}>
              <g className="farm-flower">
                {[0, 45, 90, 135, 180, 225, 270, 315].map((a) => (
                  <ellipse key={a} cy={-11} rx={6} ry={11} fill={flower} transform={`rotate(${a})`} opacity={0.95} />
                ))}
                <circle r={7} fill="#f9d56e" stroke="#c98b2b" strokeWidth={1.5} />
              </g>
              </g>
            )}
            {p.condition === "gone-to-seed" && (
              <g transform={`translate(0 ${-above - 6})`}>
                <circle r={13} fill="#f6f3ea" opacity={0.9} />
                {[0, 30, 60, 90, 120, 150, 180, 210, 240, 270, 300, 330].map((a) => (
                  <line key={a} y2={-13} stroke="#d8d1bf" strokeWidth={0.8} transform={`rotate(${a})`} />
                ))}
                {[0, 1, 2].map((i) => (
                  <g key={i} className="farm-fluff" style={{ animationDelay: `${delay + i * 1.6}s` }}>
                    <line y2={-6} stroke="#d8d1bf" strokeWidth={0.8} />
                    <circle cy={-6} r={2} fill="#fff" />
                  </g>
                ))}
              </g>
            )}
            {p.condition === "overgrown" && (
              <g stroke={mix("#3d7a33", "#5d9b3e", v)} strokeWidth={2} fill="none" strokeLinecap="round">
                <path d={`M0 ${-above * 0.3} c 22 -8 30 -30 14 -40 c -10 -6 -16 6 -6 10`} />
                <path d={`M0 ${-above * 0.55} c -24 -6 -30 -28 -14 -36 c 10 -4 14 8 4 10`} />
              </g>
            )}
          </g>
        </g>
      )}

      {/* Weeds around overgrown plants. */}
      {p.condition === "overgrown" && (
        <g stroke="#4a7d35" strokeWidth={1.8} fill="none" strokeLinecap="round" className="farm-weeds">
          <path d="M -22 0 l -3 -16 M -22 0 l 4 -13 M -22 0 l 9 -9" />
          <path d="M 24 0 l 3 -18 M 24 0 l -4 -12 M 24 0 l -9 -8" />
        </g>
      )}

      {/* Rotting: a toadstool and falling leaves. */}
      {p.condition === "rotting" && (
        <g transform="translate(18 -2)">
          <rect x={-2} y={-8} width={4} height={8} fill="#efe4cf" />
          <path d="M -9 -7 q 9 -12 18 0 z" fill="#b84a2c" />
          <circle cx={-3} cy={-10} r={1.3} fill="#fff" />
          <circle cx={3} cy={-11} r={1.1} fill="#fff" />
        </g>
      )}
      {(p.condition === "rotting" || p.condition === "wilting") && above > 20 && (
        <g transform={`translate(0 ${-above * 0.7})`}>
          {[0, 1].map((i) => (
            <path key={i} className="farm-falling-leaf" style={{ animationDelay: `${delay + i * 2.5}s` }} d="M0 0 q 5 -5 10 -1 q -5 4 -10 1z" fill="#a4692f" />
          ))}
        </g>
      )}

      {/* Recently watered: a little rain. */}
      {p.water > 0.6 && (
        <g transform={`translate(0 ${-Math.max(above, 10) - 46})`}>
          <g className="farm-rain">
          <ellipse rx={18} ry={7} fill="#e9eef3" />
          <ellipse cx={-9} cy={2} rx={10} ry={6} fill="#e9eef3" />
          {[-8, 0, 8].map((x, i) => (
            <line key={x} x1={x} y1={8} x2={x - 1} y2={14} stroke="#5aa9e6" strokeWidth={1.6} strokeLinecap="round" className="farm-drop" style={{ animationDelay: `${i * 0.25 + delay}s` }} />
          ))}
          </g>
        </g>
      )}

      {/* Recently visited: a shimmer of sunlight. */}
      {p.sunlight > 0.6 && (
        <circle cy={-Math.max(above, 0) - 4} r={above > 0 ? 26 : 16} fill="url(#farm-sunlit)" className="farm-sunlit" />
      )}

      {/* Butterflies visit flowers. */}
      {p.stage === "bloomed" && p.condition === "thriving" && (
        <g>
          <g className="farm-butterfly">
            <animateMotion dur={`${7 + (h % 5)}s`} repeatCount="indefinite" begin={`${delay}s`} path={`M 0 ${-above - 10} c 30 -30 50 10 20 30 c -30 20 -60 -10 -40 -40 c 10 -15 25 -5 20 10 z`} />
            <path d="M0 0 q -7 -8 -9 0 q 2 6 9 0" fill={FLOWERS[(h + 2) % FLOWERS.length]} className="wing" />
            <path d="M0 0 q 7 -8 9 0 q -2 6 -9 0" fill={FLOWERS[(h + 2) % FLOWERS.length]} className="wing" />
          </g>
        </g>
      )}

      {/* A quest marker on plants that need you. */}
      {nudge && (
        <g transform={`translate(0 ${-Math.max(above, 0) - (p.water > 0.6 ? 80 : 44)})`}>
          <g className="farm-quest">
            <circle r={10} fill="#fff7e0" stroke="#d9772f" strokeWidth={2} />
            <text y={5} textAnchor="middle" fontSize={14} fontWeight={800} fill="#d9772f">
              !
            </text>
          </g>
        </g>
      )}
    </g>
  );
}

// ------------------------------------------------------------ the scene

interface SceneProps {
  fields: Field[];
  nudges: Map<string, Nudge>;
  highlight: string | null;
  dimmed: (p: Plant) => boolean;
  onPick: (p: Plant, x: number, y: number) => void;
  onHover: (p: Plant | null, x: number, y: number) => void;
  /** The visible area's width / height, so the scene fills it. */
  aspect: number;
}

export function FarmScene({ fields, nudges, highlight, dimmed, onPick, onHover, aspect }: SceneProps) {
  const [hoverField, setHoverField] = useState<string | null>(null);

  const { placed, fieldSpans, stakes, width, height: HEIGHT, ground: GROUND } = useMemo(() => {
    const placed: Placed[] = [];
    const fieldSpans: { key: string; title: string; x0: number; x1: number }[] = [];
    const stakes: { x: number; title: string }[] = [];
    let x = 30;
    for (const f of fields) {
      const x0 = x;
      // Room for the field's signpost before the first row.
      x += Math.max(110, f.title.length * 8.2 + 40);
      f.beds.forEach((bed, bi) => {
        if (bi > 0) x += BED_GAP;
        stakes.push({ x: x - 6, title: bed.title });
        x += 8;
        for (const plant of bed.plants) {
          placed.push({ plant, x: x + SLOT / 2, field: f.key });
          x += SLOT;
        }
      });
      x += FIELD_PAD;
      fieldSpans.push({ key: f.key, title: f.title, x0, x1: x });
      x += 24;
    }
    const content = x + 30;
    // Fit the whole farm in view when we can: widen to fill the window, and
    // grow the sky and soil to fill its height. Past a point, scroll instead.
    const width = Math.max(content, BASE_HEIGHT * aspect);
    const height = Math.min(Math.max(BASE_HEIGHT, width / aspect), BASE_HEIGHT * 1.45);
    const shift = (height - BASE_HEIGHT) * 0.7;
    return { placed, fieldSpans, stakes, width: Math.max(width, height * aspect), height, ground: BASE_GROUND + shift };
  }, [fields, aspect]);

  return (
    <svg className="farm-svg" style={{ aspectRatio: `${width} / ${HEIGHT}` }} viewBox={`0 0 ${width} ${HEIGHT}`} role="img" aria-label="Your garden as a farm">
      <defs>
        <linearGradient id="farm-sky" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#bfe3f7" />
          <stop offset="1" stopColor="#eef8ea" />
        </linearGradient>
        <linearGradient id="farm-soil" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#8b6440" />
          <stop offset="0.35" stopColor="#6f4d31" />
          <stop offset="1" stopColor="#4b3322" />
        </linearGradient>
        <radialGradient id="farm-sunlit">
          <stop offset="0" stopColor="#fff3b0" stopOpacity="0.75" />
          <stop offset="1" stopColor="#fff3b0" stopOpacity="0" />
        </radialGradient>
        <pattern id="farm-pebbles" width="90" height="60" patternUnits="userSpaceOnUse">
          <circle cx="12" cy="14" r="2.2" fill="#5a3d27" />
          <circle cx="58" cy="34" r="3" fill="#7d5a3c" />
          <circle cx="78" cy="9" r="1.6" fill="#5a3d27" />
          <circle cx="33" cy="49" r="2" fill="#80603f" />
        </pattern>
      </defs>

      {/* Sky, sun and clouds. */}
      <rect width={width} height={GROUND} fill="url(#farm-sky)" />
      <g transform={`translate(${Math.min(width, HEIGHT * aspect) - 90} 70)`}>
        <g className="farm-sun-rays">
          {Array.from({ length: 12 }).map((_, i) => (
            <line key={i} y1={-40} y2={-54} stroke="#f7c948" strokeWidth={4} strokeLinecap="round" transform={`rotate(${i * 30})`} />
          ))}
        </g>
        <circle r={30} fill="#f9d64a" />
      </g>
      {[0, 1, 2, 3].map((i) => (
        <g key={i} className="farm-cloud" style={{ animationDuration: `${70 + i * 25}s`, animationDelay: `${-i * 30}s`, ["--travel" as string]: `${width + 200}px` }}>
          <g transform={`translate(-160 ${40 + i * 34}) scale(${0.8 + (i % 2) * 0.4})`} opacity={0.9}>
            <ellipse cx={40} cy={20} rx={40} ry={16} fill="#fff" />
            <ellipse cx={70} cy={12} rx={26} ry={16} fill="#fff" />
            <ellipse cx={18} cy={14} rx={20} ry={12} fill="#fff" />
          </g>
        </g>
      ))}
      {/* Distant hills. */}
      <path d={`M0 ${GROUND - 40} Q ${width * 0.2} ${GROUND - 90} ${width * 0.42} ${GROUND - 38} T ${width * 0.85} ${GROUND - 52} T ${width} ${GROUND - 30} V ${GROUND} H 0 Z`} fill="#bfe0a6" />
      <path d={`M0 ${GROUND - 18} Q ${width * 0.3} ${GROUND - 50} ${width * 0.6} ${GROUND - 16} T ${width} ${GROUND - 22} V ${GROUND} H 0 Z`} fill="#a6d38b" />

      {/* Fields: tilled strips with a fence and a signpost. */}
      {fieldSpans.map((f) => (
        <g key={f.key} onMouseEnter={() => setHoverField(f.key)} onMouseLeave={() => setHoverField(null)}>
          <rect x={f.x0} y={GROUND - 6} width={f.x1 - f.x0} height={10} rx={4} fill={hoverField === f.key ? "#7fb35e" : "#8fc46a"} />
          {/* fence */}
          <g stroke="#b08454" strokeWidth={3}>
            <line x1={f.x0} y1={GROUND - 26} x2={f.x1} y2={GROUND - 26} />
            <line x1={f.x0} y1={GROUND - 14} x2={f.x1} y2={GROUND - 14} />
          </g>
          {Array.from({ length: Math.floor((f.x1 - f.x0) / 60) + 1 }).map((_, i) => (
            <rect key={i} x={f.x0 + i * 60 - 3} y={GROUND - 34} width={6} height={30} rx={2} fill="#9c7046" />
          ))}
          {/* signpost */}
          <g transform={`translate(${f.x0 + 24} ${GROUND - 92})`}>
            <rect x={-3} y={30} width={6} height={56} fill="#8a6239" />
            <rect x={-12} y={0} width={Math.max(90, f.title.length * 8.2 + 24)} height={32} rx={5} fill="#c99a62" stroke="#8a6239" strokeWidth={2} />
            <text x={0} y={21} fontSize={14} fontWeight={700} fill="#4a3018" className="farm-sign-text">
              {f.title}
            </text>
          </g>
        </g>
      ))}

      {/* Soil, cut away so you can see what's growing underground. */}
      <rect y={GROUND} width={width} height={HEIGHT - GROUND} fill="url(#farm-soil)" />
      <rect y={GROUND} width={width} height={HEIGHT - GROUND} fill="url(#farm-pebbles)" opacity={0.6} />
      <path d={`M0 ${GROUND} ${Array.from({ length: Math.ceil(width / 24) }).map((_, i) => `Q ${i * 24 + 12} ${GROUND + 5} ${(i + 1) * 24} ${GROUND}`).join(" ")}`} stroke="#5c8f3d" strokeWidth={5} fill="none" />

      {/* Bed plaques, set into the soil at the start of each row. */}
      {stakes.map((s, i) => {
        const label = s.title.length > 22 ? s.title.slice(0, 21) + "…" : s.title;
        return (
          <g key={i} transform={`translate(${s.x} ${GROUND + 14})`}>
            <rect x={0} y={0} width={label.length * 6.3 + 16} height={18} rx={4} fill="#f3e6cc" stroke="#a87b4b" opacity={0.92} />
            <text x={8} y={13} fontSize={10.5} fill="#5b3c1e" fontWeight={600}>
              {label}
            </text>
          </g>
        );
      })}

      {/* Plants. */}
      {placed.map(({ plant, x }) => (
        <g
          key={plant.id}
          transform={`translate(${x} ${GROUND})`}
          className={highlight === plant.id ? "farm-highlight" : ""}
          onMouseEnter={(e) => onHover(plant, e.clientX, e.clientY)}
          onMouseMove={(e) => onHover(plant, e.clientX, e.clientY)}
          onMouseLeave={(e) => onHover(null, e.clientX, e.clientY)}
        >
          <g transform={`scale(${PLANT_SCALE})`}>
          <PlantArt
            p={plant}
            nudge={nudges.get(plant.id)}
            dim={dimmed(plant)}
            onPick={() => onPick(plant, x, GROUND)}
          />
          </g>
        </g>
      ))}

      {/* A worm, because every farm needs one. */}
      <g className="farm-worm" style={{ ["--travel" as string]: `${width}px` }}>
        <path d={`M 0 ${HEIGHT - 40} q 6 -6 12 0 t 12 0 t 12 0`} stroke="#d98c8c" strokeWidth={5} fill="none" strokeLinecap="round" />
      </g>
    </svg>
  );
}
