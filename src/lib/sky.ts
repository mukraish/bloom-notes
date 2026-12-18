// The recap's sky at any hour: where the sun or moon sits on its arc over the
// hills, and how much light (and what colour of light) falls on everything.

export type Season = "spring" | "summer" | "autumn" | "winter";

/** Roughly when the sun rises and sets, by season (hours). */
const DAYLIGHT: Record<Season, [number, number]> = {
  winter: [7.3, 16.8],
  spring: [6.4, 19.4],
  summer: [5.7, 20.5],
  autumn: [6.9, 18.4],
};

const NIGHT: [string, string, string] = ["#0f1a3a", "#25325e", "#4a4f7d"];
const DAWN: [string, string, string] = ["#3b4a86", "#e597a8", "#ffd09a"];
const DUSK: [string, string, string] = ["#3a2d6e", "#e5737a", "#ffb067"];

function hex(c: string): [number, number, number] {
  const n = parseInt(c.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** `a` blended toward `b` by `t` (0..1). */
export function mix(a: string, b: string, t: number): string {
  const k = Math.max(0, Math.min(1, t));
  const [x, y] = [hex(a), hex(b)];
  return "#" + x.map((v, i) => Math.round(v + (y[i] - v) * k).toString(16).padStart(2, "0")).join("");
}

const mix3 = (a: string[], b: string[], t: number) => a.map((c, i) => mix(c, b[i], t)) as [string, string, string];
const smooth = (t: number) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));

export interface Sky {
  /** Sky gradient, top to horizon. */
  sky: [string, string, string];
  /** 0 at night, 1 in full day. */
  light: number;
  /** How much sunrise or sunset colour there is (0..1). */
  glow: number;
  /** Morning or evening glow. */
  dawn: boolean;
  night: boolean;
  /** The sun or moon: where it is (scene units, 1200×800), and which. */
  body: { x: number; y: number; moon: boolean; color: string; halo: string };
  /** Blend for anything lit by the sky: hills, ground, flowers. */
  tint: (c: string) => string;
  stars: number;
}

/** Where the horizon is: the back hill's crest, behind which the sun rises and sets. */
const HORIZON = 470;
const PEAK = 95;
const LEFT = 70;
const RIGHT = 1130;

/** Position along the arc, t = 0 (rising, left) .. 1 (setting, right). */
export function arc(t: number): { x: number; y: number } {
  const k = Math.max(-0.06, Math.min(1.06, t));
  return { x: LEFT + (RIGHT - LEFT) * k, y: HORIZON - Math.sin(Math.PI * k) * (HORIZON - PEAK) };
}

export function skyAt(hour: number, season: Season, daySky: [string, string, string]): Sky {
  const [rise, set] = DAYLIGHT[season];
  const h = ((hour % 24) + 24) % 24;
  // Light: up over the hour around sunrise, down over the hour around sunset.
  const morning = smooth((h - (rise - 0.6)) / 1.6);
  const evening = 1 - smooth((h - (set - 1)) / 1.6);
  const light = Math.min(morning, evening);
  // Sunrise and sunset colour peaks just as the sun crosses the horizon.
  const near = (x: number) => Math.max(0, 1 - Math.abs(h - x) / 1.4);
  const dawn = Math.abs(h - rise) < Math.abs(h - set);
  const glow = Math.max(near(rise), near(set));
  const twilight = dawn ? DAWN : DUSK;
  const sky = mix3(mix3(NIGHT, daySky, light), twilight, glow * 0.85);

  const dayT = (h - rise) / (set - rise);
  const up = dayT > -0.06 && dayT < 1.06;
  let body: Sky["body"];
  if (up) {
    const p = arc(dayT);
    const low = 1 - Math.sin(Math.PI * Math.max(0, Math.min(1, dayT)));
    body = { ...p, moon: false, color: mix("#ffd54f", "#ff8a3d", low * 0.9), halo: mix("#fff7c2", "#ffb27a", low) };
  } else {
    const nightLen = 24 - (set - rise);
    const nt = (((h - set + 24) % 24) / nightLen);
    body = { ...arc(nt), moon: true, color: "#fdf6d8", halo: "#fffbe6" };
  }

  const tint = (c: string) => {
    const dark = mix(c, "#1b2547", (1 - light) * 0.62);
    return glow > 0 ? mix(dark, dawn ? "#ff9a8a" : "#ff8f55", glow * 0.22) : dark;
  };
  return { sky, light, glow, dawn, night: light < 0.35, body, tint, stars: Math.max(0, 1 - light * 1.6) };
}
