// Pixel-art plants. Each seed's plant says the same things as before, in a
// cozy farm-game style: the form shows how connected it is (a fruit on the
// vine, a flower, a tree), the stage how far it has grown, the colour how
// well looked after it is (green to brown), fruit for finished sprouts.

import type { Plant } from "../lib/types";
import { Grid, darken, lighten, memo, mixHex, type Paths } from "./pixel";

/** Screen pixels per art pixel. */
export const P = 6;
const OUT = "#2b1d12";

export interface Sprite {
  paths: Paths;
  /** How far it reaches above the ground, in screen px. */
  top: number;
  /** Half its width, in screen px. */
  half: number;
}

function hash(s: string) {
  let h = 2166136261;
  for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return h >>> 0;
}

const FLOWERS = ["#f7b733", "#ef6f91", "#a487ef", "#ff8c42", "#5eb0f2", "#f45b69"];
const FRUITS = ["#e43b44", "#f77622", "#b55088", "#e4572e", "#c0392b"];

function colours(v: number) {
  const leaf = v < 0.5 ? mixHex("#8a5a2b", "#b39a3e", v * 2) : mixHex("#b39a3e", "#5fb84a", (v - 0.5) * 2);
  const stem = v < 0.5 ? mixHex("#6f4a26", "#8c8a3a", v * 2) : mixHex("#8c8a3a", "#3e8a3a", (v - 0.5) * 2);
  return { leaf, leafDark: darken(leaf, 0.28), leafLight: lighten(leaf, 0.3), stem };
}

/** Builds (and remembers) a plant's sprite. `v` is its vitality, 0..1. */
export function plantSprite(p: Plant, v: number): Sprite {
  const q = Math.round(v * 10) / 10;
  const form = p.form ?? "flower";
  const fruits = Math.min(form === "tree" ? 8 : 4, p.done_sprouts);
  const extra = Math.min(8, p.open_sprouts + p.done_sprouts);
  const key = [p.id, form, p.stage, p.condition, q, fruits, extra, p.connections, p.bed ?? ""].join("|");
  let sprite = sprites.get(key);
  if (!sprite) {
    const g = draw(p, q, form, fruits, extra);
    sprite = { paths: g.paths(P, -(g.w * P) / 2, -g.h * P + P), top: g.h * P, half: (g.w * P) / 2 };
    if (sprites.size > 600) sprites.clear();
    sprites.set(key, sprite);
  }
  return sprite;
}
const sprites = new Map<string, Sprite>();

function draw(p: Plant, v: number, form: Plant["form"], fruits: number, extra: number): Grid {
  const h = hash(p.id);
  const c = colours(v);
  const droop = p.condition === "rotting" ? 4 : p.condition === "wilting" ? 3 : p.condition === "thirsty" ? 1 : 0;

  // Not up yet: a few seeds in the tilled soil, or a first pair of leaves.
  if (p.stage === "seed" || (p.stage === "seedling" && form !== "tree")) {
    const g = new Grid(13, 9);
    if (p.stage === "seed") {
      [3, 6, 9].forEach((x, i) => g.rect(x, 6 - (i % 2), 2, 1, "#c08a4e").set(x, 5 - (i % 2), "#e0b277"));
    } else {
      g.line(6, 7, 6, 4, c.stem);
      g.ellipse(4, 3, 2, 1, c.leaf).ellipse(8, 3, 2, 1, c.leaf).set(3, 2, c.leafLight).set(9, 2, c.leafLight);
    }
    return g.outline(OUT, true);
  }

  if (form === "tree") return tree(p, v, h, c, fruits);
  // A loose end (few or no ties) is a small sprout with one bud; a few ties
  // make a full flower; a hub is a tree. All upright, so each reads as a plant.
  if (form === "fruit") return flower({ ...p, stage: p.stage === "bloomed" ? "budding" : p.stage }, h, c, droop, Math.min(fruits, 2), 0, true);
  return flower(p, h, c, droop, fruits, extra);
}

function flower(p: Plant, h: number, c: ReturnType<typeof colours>, droop: number, fruits: number, extra: number, small = false): Grid {
  // A clear, upright plant: a thick stem, two or three pairs of broad
  // leaves, and a head you can always see (its colour is the bed's).
  const stemH = small
    ? { seed: 4, seedling: 5, sprouting: 7, growing: 9, budding: 10, bloomed: 11 }[p.stage]
    : { seed: 4, seedling: 5, sprouting: 9, growing: 13 + Math.min(4, extra), budding: 15 + Math.min(4, extra), bloomed: 17 + Math.min(4, extra) }[p.stage];
  const W = 25;
  const H = stemH + 10;
  const g = new Grid(W, H);
  const cx = 12;
  const base = H - 1;
  const topY = base - stemH;
  const lean = Math.min(3, droop) * (h % 2 ? 1 : -1);
  const topX = cx + lean;
  const sx = (y: number) => Math.round(cx + (lean * (base - y)) / stemH);
  const petal = FLOWERS[hash(p.bed ?? "seedbed") % FLOWERS.length];
  const stem = p.condition === "gone-to-seed" ? "#9c8a55" : c.stem;

  // a little mound of soil at the foot
  g.ellipse(cx, base, 5, 1.2, "#6b4426").set(cx - 3, base - 1, "#8a5a34").set(cx + 2, base - 1, "#8a5a34");
  for (let y = base - 1; y >= topY + 2; y--) {
    const x = sx(y);
    g.set(x, y, stem).set(x + 1, y, darken(stem, 0.2));
  }
  // broad leaves, alternating up the stem; drooping ones hang
  let side = h % 2 ? 1 : -1;
  const pairs = stemH <= 10 ? 0 : stemH > 14 ? 3 : 2;
  for (let i = 0; i < pairs; i++) {
    const y = base - 3 - i * Math.max(3, Math.floor((stemH - 6) / pairs));
    const x = sx(y);
    const lx = x + (side > 0 ? 4 : -3);
    const ly = y + (droop > 1 ? 1 : -1);
    g.ellipse(lx, ly, 3.4, 1.6, c.leaf);
    g.set(lx + side, ly - 1, c.leafLight).set(lx, ly - 1, c.leafLight);
    g.line(x + (side > 0 ? 1 : 0), y, lx + side * 2, ly, c.leafDark);
    side = -side;
  }
  // fruit for finished sprouts: little berries on the stem
  const berry = FRUITS[h % FRUITS.length];
  for (let i = 0; i < fruits; i++) {
    const y = base - 5 - i * 3;
    if (y <= topY + 3) break;
    const x = sx(y) + (i % 2 ? 2 : -2);
    g.disc(x, y, 1.1, berry).set(x, y - 1, lighten(berry, 0.5));
  }

  const ty = topY;
  if (p.condition === "gone-to-seed") {
    g.disc(topX, ty, 3.6, "#f4f1e6");
    [[-2, -1], [1, -2], [2, 1], [-1, 2], [0, 0]].forEach(([dx, dy]) => g.set(topX + dx, ty + dy, "#cfc6b0"));
  } else if (p.stage === "bloomed") {
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2 + (h % 7) * 0.1;
      g.disc(topX + Math.cos(a) * 3.4, ty + Math.sin(a) * 3.1, 1.9, petal);
    }
    for (let i = 0; i < 8; i += 2) {
      const a = (i / 8) * Math.PI * 2 + (h % 7) * 0.1;
      g.set(topX + Math.cos(a) * 4, ty + Math.sin(a) * 3.6 - 1, lighten(petal, 0.45));
    }
    g.disc(topX, ty, 1.8, "#f9d56e").set(topX + 1, ty + 1, "#c98b2b").set(topX - 1, ty - 1, "#fff1b0");
  } else if (p.stage === "budding") {
    // a tulip cup, half open
    g.ellipse(topX, ty, 2.8, 3, petal);
    g.set(topX - 2, ty - 3, petal).set(topX, ty - 3, petal).set(topX + 2, ty - 3, petal);
    g.set(topX - 1, ty - 1, lighten(petal, 0.4)).set(topX - 1, ty, lighten(petal, 0.4));
    g.set(topX + 1, ty + 1, darken(petal, 0.25));
    g.ellipse(topX - 3, ty + 3, 1.6, 0.8, c.leaf).ellipse(topX + 3, ty + 3, 1.6, 0.8, c.leaf);
  } else if (p.stage === "growing") {
    // a closed bud, green with the colour showing at the tip
    g.ellipse(topX, ty + 1, 2, 2.6, c.leaf).set(topX - 1, ty, c.leafLight);
    g.set(topX, ty - 2, petal).set(topX, ty - 1, petal).set(topX + 1, ty - 1, darken(petal, 0.2));
  } else {
    // a sprout: two leaves opening in a V
    for (const d of [-1, 1]) {
      for (let i = 1; i <= 5; i++) g.line(topX + d * i, ty + 1 - Math.round(i * 0.7), topX + d * i, ty + 2 - Math.round(i * 0.35), c.leaf);
      g.set(topX + d * 5, ty - 3, c.leafLight).set(topX + d * 4, ty - 2, c.leafLight).set(topX + d * 3, ty + 1, c.leafDark);
    }
  }
  return g.outline(OUT, true);
}

function tree(p: Plant, v: number, h: number, c: ReturnType<typeof colours>, fruits: number): Grid {
  const more = Math.max(0, p.connections - 5);
  const trunkH = 13 + Math.min(10, Math.round(more * 1.5));
  const R = 8 + Math.min(5, Math.round(more * 0.7));
  const W = Math.round(R * 3.5) + 4;
  const H = trunkH + Math.round(R * 2.3) + 3;
  const g = new Grid(W, H);
  const cx = Math.floor(W / 2);
  const base = H - 1;
  const bark = mixHex("#5b3a1e", "#80552f", v);
  g.rect(cx - 2, base - trunkH, 4, trunkH + 1, bark);
  g.rect(cx - 3, base - 1, 6, 2, bark);
  g.rect(cx + 1, base - trunkH, 1, trunkH, darken(bark, 0.3));
  g.set(cx - 1, base - Math.round(trunkH * 0.5), lighten(bark, 0.25));

  const autumn = p.condition === "gone-to-seed";
  const leaf = autumn ? "#d9a441" : c.leaf;
  const y0 = base - trunkH + 3;
  const blobs: [number, number, number][] = [
    [-0.62, -0.25, 0.68],
    [0.62, -0.3, 0.7],
    [0, -0.62, 1],
    [-0.35, -1.05, 0.62],
    [0.4, -1.0, 0.6],
  ];
  for (const [x, y, r] of blobs) g.disc(cx + x * R, y0 + y * R + 1, r * R, darken(leaf, 0.3));
  for (const [x, y, r] of blobs) g.disc(cx + x * R, y0 + y * R, r * R * 0.9, leaf);
  for (const [x, y, r] of blobs) g.disc(cx + x * R - r * R * 0.3, y0 + y * R - r * R * 0.35, r * R * 0.38, lighten(leaf, 0.28));
  // Apples for finished sprouts; blossom when it has bloomed.
  for (let i = 0; i < fruits; i++) {
    const a = (((h >> (i % 8)) % 360) * Math.PI) / 180 + i * 2.4;
    const d = R * (0.35 + ((i * 37) % 50) / 100);
    const x = Math.round(cx + Math.cos(a) * d);
    const y = Math.round(y0 - R * 0.55 + Math.sin(a) * d * 0.6);
    g.rect(x, y, 2, 2, FRUITS[h % FRUITS.length]).set(x, y, lighten(FRUITS[h % FRUITS.length], 0.5));
  }
  if ((p.stage === "bloomed" || p.stage === "budding") && p.condition === "thriving") {
    for (let i = 0; i < (p.stage === "bloomed" ? 10 : 4); i++) {
      const a = i * 2.1 + (h % 7);
      const d = R * (0.3 + ((i * 53) % 60) / 100);
      g.set(cx + Math.cos(a) * d, y0 - R * 0.6 + Math.sin(a) * d * 0.7, "#f8c8dc");
    }
  }
  return g.outline(OUT, true);
}

// ------------------------------------------------------------ small extras

const extra = (key: string, w: number, h: number, art: (g: Grid) => void): Sprite => {
  const paths = memo(`extra:${key}`, () => {
    const g = new Grid(w, h);
    art(g);
    return g.outline(OUT, true).paths(P, -(w * P) / 2, -h * P + P);
  });
  return { paths, top: h * P, half: (w * P) / 2 };
};

/** Weeds around an overgrown plant. */
export const weeds = () =>
  extra("weeds", 7, 6, (g) => {
    g.line(1, 5, 0, 1, "#4a8a35").line(3, 5, 3, 0, "#5ea03f").line(5, 5, 6, 2, "#4a8a35").set(3, 0, "#8cc85a");
  });

/** A toadstool by a rotting plant. */
export const toadstool = () =>
  extra("toadstool", 7, 7, (g) => {
    g.rect(2, 3, 3, 4, "#efe4cf").ellipse(3, 2, 3, 1.6, "#c8432b").set(2, 1, "#fff").set(4, 2, "#fff");
  });

/** "!" over a plant that needs you. */
export const questMark = () =>
  extra("quest", 7, 11, (g) => {
    g.rect(0, 0, 7, 9, "#fff3c4").rect(3, 1, 1, 4, "#d9572f").rect(3, 6, 1, 1, "#d9572f").rect(3, 9, 1, 1, "#fff3c4");
  });

/** A small rain cloud over a freshly watered plant. */
export const rainCloud = () =>
  extra("rain", 13, 9, (g) => {
    g.disc(4, 3, 2.6, "#f1f5f9").disc(8, 2, 3, "#f1f5f9").rect(2, 3, 9, 3, "#f1f5f9").rect(2, 5, 9, 1, "#c9d6e3");
  });

/** A butterfly. */
export const butterfly = (colour: string) =>
  extra(`fly:${colour}`, 5, 4, (g) => {
    g.rect(0, 0, 2, 2, colour).rect(3, 0, 2, 2, colour).rect(1, 2, 1, 1, colour).rect(3, 2, 1, 1, colour).rect(2, 0, 1, 4, "#3b2a1a");
  });

/** A fluffy cloud for the sky (no outline: clouds are soft). */
export function cloud(seed: number): Paths {
  return memo(`cloud:${seed}`, () => {
    const g = new Grid(34, 13);
    g.disc(9, 7, 4.5, "#ffffff").disc(17, 5, 5.5, "#ffffff").disc(25, 7, 4.2, "#ffffff").rect(5, 8, 25, 4, "#ffffff");
    for (let x = 5; x < 30; x++) if (g.get(x, 11)) g.set(x, 11, "#dbe8f2");
    if (seed % 2) g.disc(13, 4, 2.5, "#ffffff");
    return g.paths(4);
  });
}

/** A round tree for the hills behind the farm. */
export const bushTree = (shade: string) =>
  memo(`bush:${shade}`, () => {
    const g = new Grid(11, 14);
    g.rect(4, 9, 3, 5, "#6b4a2b").disc(5, 5, 4.6, shade).disc(4, 4, 2, lighten(shade, 0.25));
    return g.outline(darken(shade, 0.55), true).paths(P, -16.5, -42 + P);
  });

/** The sun. */
export const sun = () =>
  memo("sun", () => {
    const g = new Grid(21, 21);
    g.disc(10, 10, 7, "#f9d64a").disc(8, 8, 3, "#fde98b");
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      g.rect(10 + Math.round(Math.cos(a) * 9.4), 10 + Math.round(Math.sin(a) * 9.4), 1, 1, "#f7c948");
    }
    return g.paths(4, -42, -42);
  });
