// ```chart blocks: small charts written as plain text, so a note stays
// readable Markdown anywhere and the Gardener's reports can show figures.
//
//   ```chart
//   bars Where the work went      <- kind, then a title
//   Shipping: 6                    <- label: number   (a trailing ! flags it)
//   Next Up: 3
//   ```
//
// Kinds: stats (tiles), bars (by category), columns (over time),
// split (one bar in parts), table (first row is the header, cells split by |).

export type ChartKind = "stats" | "bars" | "columns" | "split" | "table";
export interface ChartRow {
  label: string;
  value: string;
  n: number;
  flag: boolean;
}
export interface Chart {
  kind: ChartKind;
  title: string;
  rows: ChartRow[];
  /** For tables: the header and the cells. */
  head: string[];
  cells: { text: string; flag: boolean }[][];
}

const KINDS: ChartKind[] = ["stats", "bars", "columns", "split", "table"];

export function parseChart(src: string): Chart | null {
  const lines = src.split("\n").map((l) => l.trim()).filter(Boolean);
  if (!lines.length) return null;
  const [first, ...rest] = lines;
  const sp = first.indexOf(" ");
  const kind = (sp < 0 ? first : first.slice(0, sp)).toLowerCase() as ChartKind;
  if (!KINDS.includes(kind)) return null;
  const title = sp < 0 ? "" : first.slice(sp + 1).trim();
  const flagged = (t: string) => {
    const flag = /\s!$/.test(t) || t === "!";
    return { text: flag ? t.replace(/\s*!$/, "") : t, flag };
  };
  if (kind === "table") {
    const split = (l: string) => l.replace(/^\||\|$/g, "").split("|").map((c) => c.trim());
    const [head, ...body] = rest.filter((l) => !/^\|?\s*-{2,}/.test(l)).map(split);
    return { kind, title, rows: [], head: head ?? [], cells: body.map((r) => r.map(flagged)) };
  }
  const rows: ChartRow[] = [];
  for (const l of rest) {
    const at = l.lastIndexOf(":");
    if (at <= 0) continue;
    const { text: value, flag } = flagged(l.slice(at + 1).trim());
    const n = Number.parseFloat(value.replace(/[^0-9.-]/g, ""));
    rows.push({ label: l.slice(0, at).trim(), value, n: Number.isFinite(n) ? n : 0, flag });
  }
  return { kind, title, rows, head: [], cells: [] };
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** Fixed order; a part named Done / Open / Overdue keeps its own colour. */
const SERIES = ["s1", "s2", "s3", "s4", "s5", "s6"];
function partClass(label: string, i: number) {
  const l = label.toLowerCase();
  if (l === "done") return "c-done";
  if (l === "open") return "c-open";
  if (l === "overdue") return "c-late";
  return `c-${SERIES[i % SERIES.length]}`;
}

export function renderChart(src: string): string {
  const c = parseChart(src);
  if (!c) return `<div class="chart-error">Start a chart with its kind: stats, bars, columns, split or table.</div>`;
  const title = c.title ? `<div class="chart-title">${esc(c.title)}</div>` : "";
  const max = Math.max(1, ...c.rows.map((r) => r.n));

  switch (c.kind) {
    case "stats":
      return `<div class="bloom-chart">${title}<div class="chart-stats">${c.rows
        .map(
          (r) =>
            `<div class="chart-stat${r.flag ? " flag" : ""}"><span class="chart-stat-value">${r.flag ? "⚠ " : ""}${esc(r.value)}</span><span class="chart-stat-label">${esc(r.label)}</span></div>`,
        )
        .join("")}</div></div>`;

    case "bars":
      return `<div class="bloom-chart">${title}<div class="chart-bars">${c.rows
        .map(
          (r) =>
            `<div class="chart-bar-row" title="${esc(`${r.label}: ${r.value}`)}"><span class="chart-bar-label">${esc(r.label)}</span><span class="chart-bar-track"><span class="chart-bar-fill${r.flag ? " flag" : ""}" style="width:${Math.max(2, (r.n / max) * 100).toFixed(1)}%"></span></span><span class="chart-bar-value">${esc(r.value)}</span></div>`,
        )
        .join("")}</div></div>`;

    case "columns": {
      // Name every column when there's room, else every other one.
      const every = c.rows.length > 10 ? Math.ceil(c.rows.length / 7) : 1;
      return `<div class="bloom-chart">${title}<div class="chart-columns" style="--cols:${c.rows.length}">${c.rows
        .map((r, i) => {
          const label = i % every === 0 || i === c.rows.length - 1 ? esc(r.label) : "";
          const peak = r.n === max && r.n > 0;
          return `<div class="chart-col" title="${esc(`${r.label}: ${r.value}`)}"><span class="chart-col-value${peak ? " peak" : ""}">${r.n > 0 ? esc(r.value) : ""}</span><span class="chart-col-bar${r.flag ? " flag" : ""}" style="height:${r.n > 0 ? Math.max(4, (r.n / max) * 100).toFixed(1) : 0}%"></span><span class="chart-col-label">${label}</span></div>`;
        })
        .join("")}</div></div>`;
    }

    case "split": {
      const total = c.rows.reduce((s, r) => s + Math.max(0, r.n), 0) || 1;
      const parts = c.rows.filter((r) => r.n > 0);
      return `<div class="bloom-chart">${title}<div class="chart-split">${parts
        .map(
          (r) =>
            `<span class="chart-part ${partClass(r.label, c.rows.indexOf(r))}" style="flex-grow:${r.n}" title="${esc(`${r.label}: ${r.value} (${Math.round((r.n / total) * 100)}%)`)}"></span>`,
        )
        .join("")}</div><div class="chart-legend">${c.rows
        .map(
          (r, i) =>
            `<span><i class="${partClass(r.label, i)}"></i>${esc(r.label)} <strong>${esc(r.value)}</strong> <span class="muted">${Math.round((r.n / total) * 100)}%</span></span>`,
        )
        .join("")}</div></div>`;
    }

    case "table":
      return `<div class="bloom-chart">${title}<table class="chart-table"><thead><tr>${c.head.map((h) => `<th>${esc(h)}</th>`).join("")}</tr></thead><tbody>${c.cells
        .map((r) => `<tr>${r.map((cell) => `<td${cell.flag ? ' class="flag"' : ""}>${cell.flag ? "⚠ " : ""}${esc(cell.text)}</td>`).join("")}</tr>`)
        .join("")}</tbody></table></div>`;
  }
}
