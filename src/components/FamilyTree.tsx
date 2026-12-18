// The garden as a family tree: Garden → field → bed → note, with the ties
// between notes as arcs down the right side. The clearest view of how your
// work hangs together.

import { useMemo } from "react";
import type { Plant } from "../lib/types";
import type { Field } from "./FarmScene";
import { look, tieLabel, tiePairs, type Look } from "./IsoValley";

const ROW = 26;
const H = 22;
const FIELD_COLORS = ["#f2a93b", "#e8708f", "#e5533d", "#8d84d8", "#4fb0c6", "#7cb342", "#c77dd8"];
const X = { field: 8, bed: 166, note: 370, arcs: 652 };
const W = { field: 134, bed: 182, note: 282 };

const MARK: Record<Look, { d: string; c: string; t: string }> = {
  ok: { d: "M5 0.5 A4.5 4.5 0 1 1 4.99 0.5 Z", c: "#3f9b4a", t: "Thriving" },
  dry: { d: "M5 0 L10 9 L0 9 Z", c: "#c08a1c", t: "Thirsty" },
  wilt: { d: "M0.5 0.5 H9.5 V9.5 H0.5 Z", c: "#c2492c", t: "Wilting" },
};

interface Props {
  fields: Field[];
  highlight: string | null;
  focus: string | null;
  dimmed: (p: Plant) => boolean;
  roots: "mine" | "all";
  onPick: (p: Plant) => void;
  onHover: (p: Plant | null, x: number, y: number) => void;
  onFieldPick?: (key: string) => void;
  onLinkPick?: (a: string, b: string) => void;
}

export function FamilyTree({ fields, highlight, focus, dimmed, roots, onPick, onHover, onFieldPick, onLinkPick }: Props) {
  const layout = useMemo(() => {
    let y = 20;
    const notes: { p: Plant; y: number; bedMid: number }[] = [];
    const beds: { key: string; title: string; n: number; mid: number; field: string }[] = [];
    const fs: { key: string; title: string; color: string; mid: number }[] = [];
    fields.forEach((f, k) => {
      if (k > 0) y += 16;
      const bedMids: number[] = [];
      f.beds.forEach((b, bi) => {
        if (bi > 0) y += 8;
        const first = y;
        const mine: { p: Plant; y: number; bedMid: number }[] = [];
        for (const p of b.plants) {
          mine.push({ p, y, bedMid: 0 });
          y += ROW;
        }
        if (!b.plants.length) y += ROW;
        const mid = (first + y - ROW + H) / 2;
        mine.forEach((n) => notes.push({ ...n, bedMid: mid }));
        bedMids.push(mid);
        beds.push({ key: `${f.key}/${b.key}`, title: b.title, n: b.plants.length, mid, field: f.key });
      });
      fs.push({ key: f.key, title: f.title, color: FIELD_COLORS[k % FIELD_COLORS.length], mid: (bedMids[0] + bedMids[bedMids.length - 1]) / 2 });
    });
    const elbow = (x1: number, y1: number, x2: number, y2: number) => `M ${x1} ${y1} H ${(x1 + x2) / 2} V ${y2} H ${x2}`;
    const lines = [
      ...beds.map((b) => elbow(X.field + W.field, fs.find((f) => f.key === b.field)!.mid, X.bed, b.mid)),
      ...notes.map(({ y, bedMid }) => elbow(X.bed + W.bed, bedMid, X.note, y + H / 2)),
    ];
    return { notes, beds, fs, lines, height: y + 30 };
  }, [fields]);

  const ys = useMemo(() => new Map(layout.notes.map((n) => [n.p.id, n.y + H / 2])), [layout]);
  const pairs = useMemo(() => tiePairs(layout.notes.map((n) => n.p)), [layout]);
  const tieCount = useMemo(() => {
    const m = new Map<string, number>();
    for (const t of pairs) {
      m.set(t.a, (m.get(t.a) ?? 0) + 1);
      m.set(t.b, (m.get(t.b) ?? 0) + 1);
    }
    return m;
  }, [pairs]);
  const tied = useMemo(() => new Set(pairs.filter((t) => (t.a === focus || t.b === focus) && (roots === "all" || t.manual)).flatMap((t) => [t.a, t.b])), [pairs, focus]);
  const arcs = pairs
    .filter((t) => !!focus && (t.a === focus || t.b === focus) && (roots === "all" || t.manual))
    .map((t) => {
      const y1 = ys.get(t.a)!;
      const y2 = ys.get(t.b)!;
      const d = Math.min(150, 18 + Math.abs(y2 - y1) * 0.35);
      return { tie: t, key: `${t.a}|${t.b}`, d: `M ${X.arcs} ${y1} C ${X.arcs + d} ${y1}, ${X.arcs + d} ${y2}, ${X.arcs} ${y2}`, on: !!focus, cx: X.arcs + Math.min(d * 0.75 + 8, 62), cy: t.a === focus ? y2 : y1 };
    });
  const width = X.arcs + 260;

  return (
    <div className="ftree" style={{ width, height: layout.height }}>
      <svg width={width} height={layout.height} className="ftree-lines" aria-hidden="true">
        {layout.lines.map((d, i) => (
          <path key={i} d={d} fill="none" stroke="var(--ftree-line)" strokeWidth={1.5} />
        ))}
        {arcs.map((a) => (
          <path key={a.key} d={a.d} fill="none" stroke={a.on ? "var(--accent)" : "var(--ftree-arc)"} strokeWidth={a.on ? 2.5 : 1.4} opacity={a.on ? 1 : 0.7} />
        ))}
      </svg>
      {layout.fs.map((f) => (
        <button key={f.key} className="ftree-node ftree-field" style={{ left: X.field, top: f.mid - 16, width: W.field, borderColor: f.color }} onClick={() => onFieldPick?.(f.key)} title="Open this field's page">
          <i style={{ background: f.color }} />
          {f.title}
        </button>
      ))}
      {layout.beds.map((b) => (
        <div key={b.key} className="ftree-node ftree-bed" style={{ left: X.bed, top: b.mid - 14, width: W.bed }}>
          <span>{b.title}</span>
          <span className="muted">{b.n}</span>
        </div>
      ))}
      {layout.notes.map(({ p, y }) => {
        const m = MARK[look(p)];
        const t = tieCount.get(p.id) ?? 0;
        return (
          <button
            key={p.id}
            className={`ftree-node ftree-note ${highlight === p.id ? "on" : tied.has(p.id) ? "tied" : ""} ${p.form === "tree" ? "hub" : ""}`}
            style={{ left: X.note, top: y, width: W.note, opacity: dimmed(p) ? 0.4 : 1 }}
            onClick={() => onPick(p)}
            onMouseEnter={(e) => onHover(p, e.clientX, e.clientY)}
            onMouseMove={(e) => onHover(p, e.clientX, e.clientY)}
            onMouseLeave={(e) => onHover(null, e.clientX, e.clientY)}
            aria-label={`${p.title}: ${m.t}`}
          >
            <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
              <path d={m.d} fill={m.c} />
            </svg>
            <span className="ftree-label">{p.title || p.label}</span>
            {t > 0 && <span className="muted">{t === 1 ? "1 tie" : `${t} ties`}</span>}
          </button>
        );
      })}
      {arcs
        .filter((a) => a.on || a.tie.kind || a.tie.why)
        .map((a) => (
          <button
            key={`c${a.key}`}
            className={`ftree-chip ${a.tie.kind || a.tie.why ? "said" : ""}`}
            style={{ left: a.cx, top: a.cy - 10, transform: "none" }}
            onClick={() => onLinkPick?.(a.tie.a, a.tie.b)}
            title={a.tie.why ? `${tieLabel(a.tie)}: ${a.tie.why}` : a.tie.because ? `The Gardener tied these because they're ${a.tie.because}. Click to say how they're really connected, or to untie them.` : "Say how these two are connected"}
          >
            {tieLabel(a.tie)}
            {a.tie.why ? " ✎" : ""}
          </button>
        ))}
      <div className="ftree-key" style={{ left: X.field, top: -34 }}>
        {(["ok", "dry", "wilt"] as const).map((k) => (
          <span key={k}>
            <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
              <path d={MARK[k].d} fill={MARK[k].c} />
            </svg>
            {MARK[k].t}
          </span>
        ))}
        <span className="muted">Pick a note to see its ties: solid ones you made, dashed ones the Gardener found because the notes are about similar things</span>
      </div>
    </div>
  );
}
