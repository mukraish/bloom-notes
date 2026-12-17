// One plant, drawn in SVG from its stage (how far along it is) and its
// condition (how well it's been looked after). Sunlight shows as a warm glow,
// water as damp soil and droplets.

import type { Condition, Stage } from "../lib/types";

interface Props {
  stage: Stage;
  condition: Condition;
  sunlight: number;
  water: number;
  /** Picks a flower colour, so each bed has its own. */
  hue: number;
  size?: number;
}

const PALETTE = [
  { petal: "#f2b84b", center: "#c9772f" },
  { petal: "#ec7d96", center: "#b9445f" },
  { petal: "#a58be6", center: "#6b4fc2" },
  { petal: "#f39a5b", center: "#c2562a" },
  { petal: "#79b4ef", center: "#3e74b8" },
];

const COLORS: Record<Condition, { stem: string; leaf: string }> = {
  thriving: { stem: "#3f8f4f", leaf: "#5fae6a" },
  thirsty: { stem: "#7c9a46", leaf: "#a8bb5e" },
  wilting: { stem: "#8e8a3c", leaf: "#bba94e" },
  rotting: { stem: "#6b5532", leaf: "#8a6a3a" },
  overgrown: { stem: "#2f7a40", leaf: "#4e9b5a" },
  "gone-to-seed": { stem: "#8a9a6a", leaf: "#a9b68b" },
  dormant: { stem: "#7d8c79", leaf: "#a1ab9c" },
};

/** Stem top (y) for each stage; the ground is at y=86. */
const TOP: Record<Stage, number> = { seed: 84, seedling: 68, sprouting: 58, growing: 42, budding: 36, bloomed: 32 };

function Leaf({ x, y, flip, color, scale = 1 }: { x: number; y: number; flip?: boolean; color: string; scale?: number }) {
  const d = flip ? -1 : 1;
  return (
    <path
      d={`M ${x} ${y} q ${10 * d * scale} ${-8 * scale} ${18 * d * scale} ${-3 * scale} q ${-8 * d * scale} ${9 * scale} ${-18 * d * scale} ${3 * scale} z`}
      fill={color}
    />
  );
}

function Flower({ x, y, hue, open }: { x: number; y: number; hue: number; open: boolean }) {
  const c = PALETTE[hue % PALETTE.length];
  if (!open) {
    return <ellipse cx={x} cy={y - 4} rx={4.5} ry={7} fill={c.petal} stroke={c.center} strokeWidth={0.8} />;
  }
  return (
    <g>
      {[0, 60, 120, 180, 240, 300].map((a) => (
        <ellipse key={a} cx={x} cy={y - 9} rx={4.6} ry={8} fill={c.petal} transform={`rotate(${a} ${x} ${y})`} />
      ))}
      <circle cx={x} cy={y} r={4.6} fill={c.center} />
    </g>
  );
}

export function PlantSprite({ stage, condition, sunlight, water, hue, size = 64 }: Props) {
  const col = COLORS[condition];
  const top = TOP[stage];
  // Wilting and rotting plants droop.
  const droop = condition === "rotting" ? 34 : condition === "wilting" ? 20 : condition === "thirsty" ? 7 : 0;
  const soil = water > 0.5 ? "#5a3d26" : water > 0.15 ? "#7a5636" : "#a5835c";
  const height = 86 - top;

  const leaves: React.ReactNode[] = [];
  const pairs = stage === "seedling" ? 1 : stage === "sprouting" ? 2 : stage === "seed" ? 0 : 3;
  for (let i = 0; i < pairs; i++) {
    const y = 84 - (height * (i + 1)) / (pairs + 1.3);
    const s = stage === "seedling" ? 0.7 : 1 - i * 0.12;
    leaves.push(<Leaf key={`l${i}`} x={40} y={y} color={col.leaf} scale={s} />);
    leaves.push(<Leaf key={`r${i}`} x={40} y={y - 4} flip color={col.leaf} scale={s} />);
  }

  return (
    <svg width={size} height={size * 1.15} viewBox="0 0 80 92" role="img" aria-hidden className="plant-sprite">
      {/* Sunlight: a warm glow behind recently visited plants. */}
      {sunlight > 0.05 && (
        <>
          <defs>
            <radialGradient id={`sun-${hue}-${stage}`}>
              <stop offset="0%" stopColor="#ffd86b" stopOpacity={0.55 * sunlight} />
              <stop offset="100%" stopColor="#ffd86b" stopOpacity={0} />
            </radialGradient>
          </defs>
          <circle cx={40} cy={top + 8} r={34} fill={`url(#sun-${hue}-${stage})`} />
        </>
      )}
      {sunlight > 0.7 && (
        <g transform="translate(66 10)">
          <circle r={4.5} fill="#f6c343" />
          {[0, 45, 90, 135, 180, 225, 270, 315].map((a) => (
            <line key={a} x1={0} y1={-7} x2={0} y2={-9.5} stroke="#f6c343" strokeWidth={1.4} strokeLinecap="round" transform={`rotate(${a})`} />
          ))}
        </g>
      )}

      {/* Soil: darker when recently watered. */}
      <ellipse cx={40} cy={87} rx={24} ry={5} fill={soil} />

      <g transform={`rotate(${droop} 40 86)`}>
        {stage === "seed" ? (
          <g>
            <ellipse cx={40} cy={84} rx={5} ry={3.5} fill="#9b7448" />
            <path d="M 40 82 q 2 -4 5 -5" stroke={col.leaf} strokeWidth={1.6} fill="none" strokeLinecap="round" />
          </g>
        ) : (
          <path d={`M 40 86 Q ${40 + droop / 6} ${(86 + top) / 2} 40 ${top}`} stroke={col.stem} strokeWidth={2.6} fill="none" strokeLinecap="round" />
        )}
        {leaves}
        {stage === "budding" && <Flower x={40} y={top} hue={hue} open={false} />}
        {stage === "bloomed" && condition !== "gone-to-seed" && <Flower x={40} y={top} hue={hue} open />}
        {condition === "gone-to-seed" && (
          <g>
            <circle cx={40} cy={top - 3} r={9} fill="#f4f1ea" stroke="#d7d2c4" strokeWidth={0.8} />
            {[0, 40, 80, 120, 160, 200, 240, 280, 320].map((a) => (
              <line key={a} x1={40} y1={top - 3} x2={40} y2={top - 11} stroke="#cfc9b8" strokeWidth={0.7} transform={`rotate(${a} 40 ${top - 3})`} />
            ))}
          </g>
        )}
        {condition === "rotting" &&
          [0.3, 0.55, 0.8].map((f, i) => <circle key={i} cx={40 + (i - 1) * 3} cy={86 - height * f} r={1.6} fill="#3d2b16" />)}
      </g>

      {/* Overgrown: weeds crowding the plant. */}
      {condition === "overgrown" && (
        <g stroke="#4c7f3a" strokeWidth={1.5} fill="none" strokeLinecap="round">
          <path d="M 18 87 l -2 -14 M 18 87 l 3 -11 M 18 87 l 7 -8" />
          <path d="M 62 87 l 2 -15 M 62 87 l -3 -10 M 62 87 l -7 -7" />
          <path d="M 28 87 q -6 -16 4 -24" />
        </g>
      )}
      {/* Rotting: a toadstool at the base. */}
      {condition === "rotting" && (
        <g transform="translate(58 80)">
          <rect x={-1.5} y={0} width={3} height={6} fill="#efe6d4" />
          <path d="M -6 1 q 6 -9 12 0 z" fill="#b5502f" />
          <circle cx={-2} cy={-2} r={0.9} fill="#fff" />
          <circle cx={2} cy={-3} r={0.8} fill="#fff" />
        </g>
      )}
      {/* Water: droplets on recently edited plants. */}
      {water > 0.5 && (
        <g fill="#5aa9e6" opacity={0.85}>
          <path d="M 16 64 q -3 5 0 6.5 q 3 -1.5 0 -6.5 z" />
          <path d="M 22 54 q -2.5 4 0 5.5 q 2.5 -1.5 0 -5.5 z" />
        </g>
      )}
    </svg>
  );
}
