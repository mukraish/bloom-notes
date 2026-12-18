// A tiny pixel-art engine for the farm. Sprites are drawn on a grid with
// simple shapes, given a dark outline, and turned into a few SVG paths (one
// per colour, with horizontal runs merged), so they stay crisp at any size.

export type Paths = { fill: string; d: string }[];

export class Grid {
  readonly px: (string | undefined)[];
  constructor(
    readonly w: number,
    readonly h: number,
  ) {
    this.px = new Array(w * h);
  }

  get(x: number, y: number) {
    return x < 0 || y < 0 || x >= this.w || y >= this.h ? undefined : this.px[y * this.w + x];
  }

  set(x: number, y: number, c: string) {
    x = Math.round(x);
    y = Math.round(y);
    if (x >= 0 && y >= 0 && x < this.w && y < this.h) this.px[y * this.w + x] = c;
    return this;
  }

  rect(x: number, y: number, w: number, h: number, c: string) {
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) this.set(x + i, y + j, c);
    return this;
  }

  ellipse(cx: number, cy: number, rx: number, ry: number, c: string) {
    for (let y = Math.floor(cy - ry); y <= Math.ceil(cy + ry); y++)
      for (let x = Math.floor(cx - rx); x <= Math.ceil(cx + rx); x++) {
        const dx = (x - cx) / Math.max(rx, 0.5);
        const dy = (y - cy) / Math.max(ry, 0.5);
        if (dx * dx + dy * dy <= 1.05) this.set(x, y, c);
      }
    return this;
  }

  disc(cx: number, cy: number, r: number, c: string) {
    return this.ellipse(cx, cy, r, r, c);
  }

  line(x0: number, y0: number, x1: number, y1: number, c: string, thick = 1) {
    const steps = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0), 1);
    for (let i = 0; i <= steps; i++) {
      const x = Math.round(x0 + ((x1 - x0) * i) / steps);
      const y = Math.round(y0 + ((y1 - y0) * i) / steps);
      this.rect(x - Math.floor((thick - 1) / 2), y, thick, 1, c);
    }
    return this;
  }

  /** A dark edge around everything drawn so far (the classic pixel-art look). */
  outline(c: string, skipBottom = false) {
    const add: number[] = [];
    for (let y = 0; y < this.h; y++)
      for (let x = 0; x < this.w; x++) {
        if (this.get(x, y)) continue;
        if (this.get(x - 1, y) || this.get(x + 1, y) || this.get(x, y - 1) || (!skipBottom && this.get(x, y + 1))) add.push(y * this.w + x);
      }
    for (const i of add) this.px[i] = c;
    return this;
  }

  /** One path per colour; `scale` px per pixel, origin at (ox, oy). */
  paths(scale: number, ox = 0, oy = 0): Paths {
    const by = new Map<string, string[]>();
    for (let y = 0; y < this.h; y++) {
      let x = 0;
      while (x < this.w) {
        const c = this.get(x, y);
        if (!c) {
          x++;
          continue;
        }
        let run = 1;
        while (this.get(x + run, y) === c) run++;
        const list = by.get(c) ?? [];
        list.push(`M${ox + x * scale} ${oy + y * scale}h${run * scale}v${scale}h${-run * scale}z`);
        by.set(c, list);
        x += run;
      }
    }
    return [...by].map(([fill, ds]) => ({ fill, d: ds.join("") }));
  }
}

// ------------------------------------------------------------ colour

const parse = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const toHex = (rgb: number[]) => `#${rgb.map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0")).join("")}`;

export function mixHex(a: string, b: string, t: number) {
  const pa = parse(a);
  const pb = parse(b);
  return toHex(pa.map((v, i) => v + (pb[i] - v) * t));
}
export const lighten = (c: string, t: number) => mixHex(c, "#fff7dc", t);
export const darken = (c: string, t: number) => mixHex(c, "#1e140c", t);

/** Remembers built sprites: they're pure functions of their inputs. */
const cache = new Map<string, Paths>();
export function memo(key: string, build: () => Paths): Paths {
  let p = cache.get(key);
  if (!p) {
    p = build();
    if (cache.size > 600) cache.clear();
    cache.set(key, p);
  }
  return p;
}
