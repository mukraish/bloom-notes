// Charts in the Gardener's answers. It writes a ```chart block of JSON; Bloom
// draws it and does the adding up, so a total is never the model's arithmetic.

export interface Chart {
  title: string;
  /** Put before each value, like "$", or after it, like " hrs". */
  unit: string;
  items: [string, number][];
  /** How each value was worked out, like "5 × $30", where the Gardener gave one. */
  working: (string | null)[];
  /** Not from your notes: worked out from general knowledge. */
  estimate: boolean;
  /** The items are parts of one whole, so their sum means something. */
  total: boolean;
  /** Over time (months, quarters, weeks, years): drawn as a line when there are enough. */
  time?: boolean;
  /** Found in the answer's own words, rather than drawn by the Gardener. */
  found?: boolean;
}

export type Piece = { text: string } | { chart: Chart } | { broken: string };

const BLOCK = /```chart[^\n]*\n([\s\S]*?)```/g;

/** An answer split into its text and its charts. */
export function pieces(answer: string): Piece[] {
  const out: Piece[] = [];
  let at = 0;
  for (const m of answer.matchAll(BLOCK)) {
    if (m.index! > at) out.push({ text: answer.slice(at, m.index) });
    const c = parse(m[1]);
    out.push(c ? { chart: c } : { broken: m[1] });
    at = m.index! + m[0].length;
  }
  if (at < answer.length) out.push({ text: answer.slice(at) });
  return out.filter((p) => !("text" in p) || p.text.trim());
}

function parse(json: string): Chart | null {
  try {
    const j = JSON.parse(json);
    const raw: unknown[] = Array.isArray(j.items) ? j.items : Array.isArray(j.data) ? j.data : [];
    const rows = raw
      .map((i): [string, number, string | null] | null => {
        const [label, value] = Array.isArray(i) ? i : [(i as Record<string, unknown>)?.label, (i as Record<string, unknown>)?.value];
        const said = typeof value === "number" ? null : String(value ?? "").trim();
        const n = typeof value === "number" ? value : work(said ?? "");
        return label != null && String(label).trim() && n !== null && Number.isFinite(n) ? [String(label).trim(), n, said && /[-+*/×x÷]/.test(said.replace(/^-/, "")) ? said : null] : null;
      })
      .filter((x): x is [string, number, string | null] => x !== null)
      .slice(0, 40);
    // Nothing but zeros says nothing.
    if (rows.length === 0 || rows.every(([, v]) => v === 0)) return null;
    const unit = String(j.unit ?? "").trim() === "#" ? "" : String(j.unit ?? "");
    return { title: String(j.title ?? ""), unit, items: rows.map(([l, v]) => [l, v]), working: rows.map(([, , w]) => w), estimate: Boolean(j.estimate), total: Boolean(j.total) };
  } catch {
    return null;
  }
}

/**
 * Works out "5 × $30", "2*50 + 20" or "$1,200": the sum, done here rather
 * than trusted from the model. Null for anything else.
 */
export function work(text: string): number | null {
  const s = text.replace(/[$€£¥₹,\s]/g, "").replace(/[×x]/gi, "*").replace(/÷/g, "/");
  if (!s || /[^0-9.+\-*/()]/.test(s)) return null;
  let at = 0;
  const peek = () => s[at];
  const num = (): number | null => {
    if (peek() === "(") {
      at++;
      const v = add();
      if (peek() !== ")") return null;
      at++;
      return v;
    }
    if (peek() === "-") {
      at++;
      const v = num();
      return v === null ? null : -v;
    }
    const m = /^\d+(\.\d+)?|^\.\d+/.exec(s.slice(at));
    if (!m) return null;
    at += m[0].length;
    return Number(m[0]);
  };
  const mul = (): number | null => {
    let v = num();
    while (v !== null && (peek() === "*" || peek() === "/")) {
      const op = s[at++];
      const r = num();
      if (r === null) return null;
      v = op === "*" ? v * r : r === 0 ? null : v / r;
    }
    return v;
  };
  const add = (): number | null => {
    let v = mul();
    while (v !== null && (peek() === "+" || peek() === "-")) {
      const op = s[at++];
      const r = mul();
      if (r === null) return null;
      v = op === "+" ? v + r : v - r;
    }
    return v;
  };
  const v = add();
  return v !== null && at === s.length ? Math.round(v * 100) / 100 : null;
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const TIME = /^(?:(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?(?:\s+\d{2,4})?|q[1-4](?:\s+\d{4})?|(?:19|20)\d{2}|week\s*\d+|w\d+|h[12](?:\s+\d{4})?|\d{4}-\d{2}(?:-\d{2})?)$/i;
// "- **March**: 5 × $30 = $150 (Dana)", "Q2 (Apr–Jun): 1 birthday", "1. Infra — 40%"
const ROW = /^\s*(?:[-*•]|\d+[.)])?\s*\**([^:*\n]{1,48}?)\**(?:\s*:|\s[—–-])\s*\**\s*(.+)$/;
const KEEP_UNITS = /^(%|hrs?|hours?|days?|weeks?|months?|pts?|points?|k|m|ms|s|gb|tb|mb)$/i;

/** One row's number: the result of a sum if there is one, and its unit. */
function value(said: string): { n: number; unit: string; working: string | null } | null {
  const text = said.replace(/\*\*/g, "").trim();
  const eq = text.lastIndexOf("=");
  const tail = eq >= 0 ? text.slice(eq + 1) : text;
  const m = /^\s*([$€£¥₹]?\s?-?[\d,]*\.?\d+(?:\s*[×x*+/-]\s*[$€£¥₹]?\s?[\d,]*\.?\d+)*)\s*(%|[a-zA-Z]+)?/.exec(tail);
  if (!m) return null;
  const n = work(m[1]);
  if (n === null) return null;
  const cur = /[$€£¥₹]/.exec(m[1] + (eq >= 0 ? text.slice(0, eq) : ""))?.[0];
  const word = m[2] ?? "";
  const unit = cur ?? (KEEP_UNITS.test(word) ? word : "");
  const working = eq >= 0 ? text.slice(0, eq).trim() : /[×x*+/]/.test(m[1]) ? m[1].trim() : null;
  return { n: Math.round(n * 100) / 100, unit, working };
}

/**
 * Numbers in the answer's own words that read better drawn: three or more
 * rows of "label: amount", all in the same unit. Null when there are none.
 */
export function detect(answer: string, title = ""): Chart | null {
  if (answer.includes("```chart")) return null;
  let best: { rows: [string, number, string | null][]; unit: string; estimate: boolean } | null = null;
  let run: [string, number, string | null][] = [];
  let unit: string | null = null;
  let general = false;
  let runGeneral = false;
  const close = () => {
    if (run.length >= 3 && (!best || run.length > best.rows.length)) best = { rows: run, unit: unit ?? "", estimate: runGeneral };
    run = [];
    unit = null;
  };
  for (const line of answer.split("\n")) {
    if (/^\s*(?:<[^>]+>)?\s*\**generally/i.test(line)) general = true;
    const r = ROW.exec(line);
    const v = r ? value(r[2]) : null;
    const label = r?.[1].trim() ?? "";
    if (!r || !v || /\d{3,}/.test(label.replace(/(?:19|20)\d{2}/, "")) || label.split(/\s+/).length > 6) {
      if (line.trim()) close();
      continue;
    }
    if (unit !== null && v.unit.toLowerCase() !== unit.toLowerCase()) close();
    if (run.length === 0) runGeneral = general;
    unit = v.unit;
    run.push([label.replace(/\s*\(.*\)\s*$/, "") || label, v.n, v.working]);
  }
  close();
  if (!best) return null;
  const { rows, unit: u, estimate } = best as { rows: [string, number, string | null][]; unit: string; estimate: boolean };
  if (new Set(rows.map(([l]) => l.toLowerCase())).size < rows.length || rows.every(([, v]) => v === 0)) return null;
  const time = rows.every(([l]) => TIME.test(l.trim()));
  return { title, unit: u, items: rows.map(([l, v]) => [l, v]), working: rows.map(([, , w]) => w), estimate, total: u !== "%", time, found: true };
}

/** Months, written any way, in calendar order. */
export function monthOrder(label: string): number {
  return MONTHS.indexOf(label.trim().slice(0, 3).toLowerCase());
}

const PREFIX = /^[$€£¥₹]$/;

/** 1200 -> "$1,200" or "1,200 hrs". */
export function amount(n: number, unit: string): string {
  const v = n.toLocaleString(undefined, { maximumFractionDigits: 2 });
  if (!unit) return v;
  return PREFIX.test(unit.trim()) ? `${n < 0 ? "-" : ""}${unit.trim()}${Math.abs(n).toLocaleString(undefined, { maximumFractionDigits: 2 })}` : `${v} ${unit.trim()}`;
}

export function sum(c: Chart): number {
  return c.items.reduce((a, [, v]) => a + v, 0);
}

/** The same chart as a Markdown table, for copying into a note. */
export function asTable(c: Chart): string {
  const rows = c.items.map(([l, v], i) => `| ${l} | ${amount(v, c.unit)}${c.working[i] ? ` (${c.working[i]})` : ""} |`);
  if (c.total) rows.push(`| **Total** | **${amount(sum(c), c.unit)}** |`);
  return [c.title && `**${c.title}**${c.estimate ? " (estimate, not from my notes)" : ""}`, "", "| | |", "|---|---:|", ...rows].filter((l, i) => i > 0 || l).join("\n");
}

/** The answer with its charts as tables: for copying or putting in a note. */
export function plain(answer: string): string {
  return pieces(answer)
    .map((p) => ("text" in p ? p.text.trim() : "chart" in p ? asTable(p.chart) : ""))
    .filter(Boolean)
    .join("\n\n");
}
