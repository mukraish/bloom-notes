// A chart the Gardener put in an answer: columns, one series. Bloom adds up
// the total, and an estimate says it isn't from your notes.

import { useState } from "react";
import { amount, monthOrder, sum, type Chart } from "../lib/chart";

const W = 560;
const H = 200;
const PAD = { top: 16, right: 8, bottom: 28, left: 52 };

/** Round numbers for the scale: 0, 50, 100, 150… */
function ticks(max: number): number[] {
  if (max <= 0) return [0];
  const raw = max / 4;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? raw;
  const out: number[] = [];
  for (let v = 0; v <= max + step * 0.001; v += step) out.push(v);
  if (out[out.length - 1] < max) out.push(out[out.length - 1] + step);
  return out;
}

export function AnswerChart({ chart: given }: { chart: Chart }) {
  const [hover, setHover] = useState<number | null>(null);
  // Months in calendar order, however they came.
  const byMonth = given.items.every(([l]) => monthOrder(l) >= 0);
  const order = given.items.map((_, i) => i);
  if (byMonth) order.sort((a, b) => monthOrder(given.items[a][0]) - monthOrder(given.items[b][0]));
  const chart: Chart = { ...given, items: order.map((i) => given.items[i]), working: order.map((i) => given.working[i] ?? null) };
  // Over time, and enough of it to see a trend: a line. Otherwise columns.
  const line = Boolean(chart.time) && chart.items.length >= 6;
  const values = chart.items.map(([, v]) => v);
  const min = Math.min(0, ...values);
  const scale = ticks(Math.max(...values, 0));
  const top = scale[scale.length - 1] || 1;
  const plotW = W - PAD.left - PAD.right;
  const plotH = H - PAD.top - PAD.bottom;
  const y = (v: number) => PAD.top + plotH * (1 - (v - min) / (top - min || 1));
  const band = plotW / chart.items.length;
  const bar = Math.min(24, band * 0.6);
  // Too many to label each one: every other, or every third.
  const every = Math.ceil(chart.items.length / 12);
  const name = chart.title || "Chart";

  return (
    <figure className="answer-chart">
      <figcaption>
        <strong>{name}</strong>
        {chart.estimate && <span className="not-notes" title="Worked out from general knowledge, not from your notes">Estimate, not from your notes</span>}
        {chart.found && <span className="muted small-text">from the numbers above</span>}
        {chart.total && (
          <span className="muted small-text">
            Total {amount(sum(chart), chart.unit)} <span title="Added up by Bloom, not by the AI">· added up by Bloom</span>
          </span>
        )}
      </figcaption>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${name}: ${chart.items.map(([l, v]) => `${l} ${amount(v, chart.unit)}`).join(", ")}`} onMouseLeave={() => setHover(null)}>
        {scale.map((t) => (
          <g key={t}>
            <line className="grid" x1={PAD.left} x2={W - PAD.right} y1={y(t)} y2={y(t)} />
            <text className="axis" x={PAD.left - 6} y={y(t)} dy="0.32em" textAnchor="end">
              {amount(t, chart.unit)}
            </text>
          </g>
        ))}
        {line && (
          <path
            className="series-line"
            d={chart.items.map(([, v], i) => `${i ? "L" : "M"}${PAD.left + band * i + band / 2},${y(v)}`).join(" ")}
          />
        )}
        {chart.items.map(([label, v], i) => {
          const cx = PAD.left + band * i + band / 2;
          const y0 = y(0);
          const y1 = y(v);
          const h = Math.abs(y0 - y1);
          const r = Math.min(4, h, bar / 2);
          const x = cx - bar / 2;
          // Rounded at the value's end, square at the baseline.
          const d =
            v >= 0
              ? `M${x},${y0} V${y1 + r} Q${x},${y1} ${x + r},${y1} H${x + bar - r} Q${x + bar},${y1} ${x + bar},${y1 + r} V${y0} Z`
              : `M${x},${y0} V${y1 - r} Q${x},${y1} ${x + r},${y1} H${x + bar - r} Q${x + bar},${y1} ${x + bar},${y1 - r} V${y0} Z`;
          return (
            <g key={i} onMouseEnter={() => setHover(i)} onFocus={() => setHover(i)} tabIndex={0} aria-label={`${label}: ${amount(v, chart.unit)}`}>
              <rect className="hit" x={PAD.left + band * i} y={PAD.top} width={band} height={plotH} />
              {line ? <circle className={`dot ${hover === i ? "on" : ""}`} cx={cx} cy={y1} r={hover === i ? 5 : 4} /> : h > 0 && <path className={`bar ${hover === i ? "on" : ""}`} d={d} />}
              {i % every === 0 && (
                <text className="axis" x={cx} y={H - PAD.bottom + 16} textAnchor="middle">
                  {label.length > 10 ? `${label.slice(0, 9)}…` : label}
                </text>
              )}
            </g>
          );
        })}
        <line className="baseline" x1={PAD.left} x2={W - PAD.right} y1={y(0)} y2={y(0)} />
        {hover !== null && (
          <g className="tip" transform={`translate(${Math.min(Math.max(PAD.left + band * hover + band / 2, PAD.left + 88), W - 92)}, ${Math.max(y(Math.max(0, values[hover])) - 10, 14)})`}>
            <rect x={-90} y={-24} width={180} height={22} rx={4} />
            <text textAnchor="middle" y={-9}>
              {chart.items[hover][0]}: {amount(values[hover], chart.unit)}
              {chart.working[hover] ? ` (${chart.working[hover]})` : ""}
            </text>
          </g>
        )}
      </svg>
      <details className="chart-table" open={chart.found && chart.items.length <= 12}>
        <summary className="small-text">As a table</summary>
        <table>
          <tbody>
            {chart.items.map(([l, v], i) => (
              <tr key={l}>
                <td>{l}</td>
                <td>{amount(v, chart.unit)}</td>
                <td className="muted">{chart.working[i] ?? ""}</td>
              </tr>
            ))}
            {chart.total && (
              <tr className="sum">
                <td>Total</td>
                <td>{amount(sum(chart), chart.unit)}</td>
              </tr>
            )}
          </tbody>
        </table>
      </details>
    </figure>
  );
}
