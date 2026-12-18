// Visitors to the farm: now and then a rabbit hops over to nibble a plant, or
// a bird flies down and perches on one. The plant rustles while they're there.
// Click one and it's off. Nothing here means anything: it's just for fun.

import { useEffect, useRef, useState } from "react";
import { Grid, memo, type Paths } from "./pixel";

const S = 3; // screen px per art pixel: smaller than the plants
const OUT = "#2b1d12";

const RABBITS = [
  { fur: "#c8a27c", belly: "#f1e3cf" },
  { fur: "#a9a6ad", belly: "#ecebef" },
  { fur: "#efe7dc", belly: "#ffffff" },
];
const BIRDS = [
  { back: "#7a4e33", breast: "#e2763a", head: "#5c3a26" }, // robin-ish
  { back: "#3f6fb5", breast: "#e6a36a", head: "#335c99" }, // bluebird-ish
  { back: "#8c7a55", breast: "#d9c79a", head: "#6e5f42" }, // sparrow-ish
];

/** Sprites face right, origin at bottom centre. */
function rabbit(v: number, pose: "sit" | "hop" | "nibble"): Paths {
  return memo(`rabbit:${v}:${pose}`, () => {
    const c = RABBITS[v % RABBITS.length];
    const g = new Grid(14, 12);
    const dy = pose === "hop" ? -1 : 0;
    const head = pose === "nibble" ? 1 : 0;
    g.ellipse(5, 8 + dy, 4.5, 3, c.fur);
    g.ellipse(5, 9 + dy, 3, 1.5, c.belly);
    g.disc(10, 5 + dy + head, 2.6, c.fur);
    g.rect(8, 0 + dy + head, 1, 3, c.fur).rect(10, 0 + dy + head, 1, 3, c.fur);
    g.set(8, 1 + dy + head, "#e8a3a8").set(10, 1 + dy + head, "#e8a3a8");
    g.disc(1, 7 + dy, 1.2, "#ffffff");
    if (pose === "hop") g.rect(1, 10, 3, 1, c.fur).rect(8, 9, 2, 1, c.fur);
    else g.rect(3, 11, 2, 1, c.fur).rect(7, 11, 2, 1, c.fur);
    g.set(11, 4 + dy + head, OUT);
    g.set(13, 6 + dy + head, "#d77a86");
    return g.outline(OUT, true).paths(S, -7 * S, -12 * S + S);
  });
}

function bird(v: number, pose: "up" | "down" | "perch" | "peck"): Paths {
  return memo(`bird:${v}:${pose}`, () => {
    const c = BIRDS[v % BIRDS.length];
    const g = new Grid(11, 9);
    const peck = pose === "peck" ? 1 : 0;
    g.ellipse(5, 5, 3.2, 2.2, c.back);
    g.rect(5, 5, 3, 2, c.breast);
    g.disc(8, 3 + peck, 1.7, c.head);
    g.set(10, 3 + peck, "#f2b33d");
    g.set(8, 2 + peck, "#111111");
    g.rect(0, 4, 2, 1, c.head);
    if (pose === "up") g.rect(3, 1, 3, 2, c.head);
    else if (pose === "down") g.rect(3, 6, 3, 2, c.head);
    else g.rect(3, 4, 3, 1, c.head).set(4, 8, "#6b4430").set(6, 8, "#6b4430");
    return g.outline(OUT, true).paths(S, -5.5 * S, -9 * S + S);
  });
}

function Art({ paths }: { paths: Paths }) {
  return (
    <g>
      {paths.map((p) => (
        <path key={p.fill} d={p.d} fill={p.fill} />
      ))}
    </g>
  );
}

export interface Spot {
  id: string;
  x: number;
  /** How tall the plant is, in px above the ground. */
  top: number;
  half: number;
}

interface Visit {
  key: number;
  kind: "rabbit" | "bird";
  look: number;
  plant: string;
  /** Facing right (+1) or left (-1). */
  dir: 1 | -1;
  stops: { x: number; y: number }[];
  leg: number;
  /** Seconds the current leg takes. */
  secs: number;
  phase: "moving" | "visiting";
}

const rand = (a: number, b: number) => a + Math.random() * (b - a);

export function Critters({ spots, ground, onVisit }: { spots: Spot[]; ground: number; width?: number; onVisit: (id: string | null) => void }) {
  const [v, setV] = useState<Visit | null>(null);
  const timers = useRef<number[]>([]);
  const spotsRef = useRef(spots);
  spotsRef.current = spots;
  const later = (ms: number, f: () => void) => timers.current.push(window.setTimeout(f, ms));

  const still = typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

  // Plan a visit every so often.
  useEffect(() => {
    if (still) return;
    let alive = true;
    const next = () =>
      later(rand(5000, 13000), () => {
        if (!alive) return;
        if (document.hidden || !spotsRef.current.length) return next();
        start();
      });
    const start = () => {
      const list = spotsRef.current;
      const s = list[Math.floor(Math.random() * list.length)];
      const kind: Visit["kind"] = Math.random() < 0.55 ? "rabbit" : "bird";
      const dir: 1 | -1 = Math.random() < 0.5 ? 1 : -1;
      const far = 260;
      const stops =
        kind === "rabbit"
          ? [
              { x: s.x - dir * far, y: ground + 2 },
              { x: s.x - dir * (s.half + 12), y: ground + 2 },
              { x: s.x + dir * far, y: ground + 2 },
            ]
          : [
              { x: s.x - dir * far, y: ground - s.top - 180 },
              { x: s.x, y: ground - Math.max(s.top - 6, 12) },
              { x: s.x + dir * far, y: ground - s.top - 200 },
            ];
      const speed = kind === "rabbit" ? 95 : 170;
      const key = Date.now();
      setV({ key, kind, look: Math.floor(Math.random() * 3), plant: s.id, dir, stops, leg: 0, secs: 0, phase: "moving" });
      // Next frame: head for the plant.
      later(50, () => setV((c) => (c && c.key === key ? { ...c, leg: 1, secs: far / speed } : c)));
      const arrive = 50 + (far / speed) * 1000;
      const stay = rand(2500, 4500);
      later(arrive, () => {
        setV((c) => (c && c.key === key ? { ...c, phase: "visiting" } : c));
        onVisit(s.id);
      });
      later(arrive + stay, () => {
        onVisit(null);
        setV((c) => (c && c.key === key ? { ...c, phase: "moving", leg: 2, secs: far / speed } : c));
      });
      later(arrive + stay + (far / speed) * 1000 + 100, () => {
        setV((c) => (c && c.key === key ? null : c));
        next();
      });
    };
    next();
    return () => {
      alive = false;
      timers.current.forEach(clearTimeout);
      timers.current = [];
      onVisit(null);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ground, still]);

  if (!v) return null;
  const at = v.stops[v.leg];
  // Startled: off it goes, the quick way.
  const shoo = () => {
    if (v.phase !== "visiting") return;
    onVisit(null);
    setV({ ...v, phase: "moving", leg: 2, secs: 1.2 });
  };
  const pose =
    v.kind === "rabbit"
      ? v.phase === "visiting"
        ? "nibble"
        : "hop"
      : v.phase === "visiting"
        ? "perch"
        : "up";
  return (
    <g
      className={`critter critter-${v.kind} ${v.phase}`}
      style={{ transform: `translate(${at.x}px, ${at.y}px)`, transition: v.secs ? `transform ${v.secs}s ${v.kind === "bird" ? "ease-in-out" : "linear"}` : "none" }}
      onClick={shoo}
    >
      <title>{v.kind === "rabbit" ? "A rabbit, nibbling. Click to shoo it." : "A bird, perching. Click to shoo it."}</title>
      <g transform={v.dir < 0 ? "scale(-1 1)" : undefined}>
        <g className="critter-body">
          {v.kind === "rabbit" ? (
            <>
              <g className="pose-a">
                <Art paths={rabbit(v.look, pose as "hop" | "nibble")} />
              </g>
              {v.phase === "moving" && (
                <g className="pose-b">
                  <Art paths={rabbit(v.look, "sit")} />
                </g>
              )}
            </>
          ) : v.phase === "visiting" ? (
            <>
              <g className="pose-a">
                <Art paths={bird(v.look, "perch")} />
              </g>
              <g className="pose-b">
                <Art paths={bird(v.look, "peck")} />
              </g>
            </>
          ) : (
            <>
              <g className="pose-a">
                <Art paths={bird(v.look, "up")} />
              </g>
              <g className="pose-b">
                <Art paths={bird(v.look, "down")} />
              </g>
            </>
          )}
        </g>
      </g>
    </g>
  );
}
