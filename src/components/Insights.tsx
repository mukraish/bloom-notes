// What's getting your attention, and what should be: bed summaries written by
// the Gardener, and a dashboard of visits, search appearances and active time.

import { useEffect, useMemo, useState } from "react";
import { api } from "../lib/api";
import { markdownToHtml } from "../editor/markdown";
import type { BedSummary, DayActivity, GardenSuggestion, Insights, SeedInsight, Usage } from "../lib/types";

export function minutes(m: number) {
  const r = Math.round(m);
  if (r < 1) return m > 0 ? "<1m" : "0m";
  return r < 60 ? `${r}m` : `${Math.floor(r / 60)}h ${r % 60 ? `${r % 60}m` : ""}`.trim();
}

function when(iso?: string | null) {
  if (!iso) return "";
  const d = new Date(iso);
  const days = Math.round((Date.now() - d.getTime()) / 86_400_000);
  return days <= 0 ? "today" : days === 1 ? "yesterday" : `${days} days ago`;
}

/** Summaries are written by a model: render their Markdown, never their HTML. */
export function summaryHtml(md: string) {
  return markdownToHtml(md.replace(/</g, "&lt;"));
}

/** The first line of a summary: "In short: …". */
export function gist(md: string) {
  const line = md.split("\n").find((l) => /in short/i.test(l)) ?? md.split("\n").find((l) => l.trim()) ?? "";
  return line.replace(/\*\*In short:?\*\*:?/i, "").replace(/[*_#]/g, "").trim();
}

function UsageLine({ u, seeds, open, overdue }: { u: Usage; seeds?: number; open?: number; overdue?: number }) {
  return (
    <div className="usage-line">
      {seeds !== undefined && <span title="Seeds">🌱 {seeds}</span>}
      {open !== undefined && (
        <span title="Open sprouts" className={overdue ? "warn" : ""}>
          ◻ {open} open{overdue ? ` · ⏰ ${overdue} overdue` : ""}
        </span>
      )}
      <span title="Visits in the last 7 days">👁 {Math.round(u.visits_7d)}</span>
      <span title="Times it showed up in a search, last 7 days">🔍 {Math.round(u.searches_7d)}</span>
      <span title="Time actively spent in it, last 7 days">⏱ {minutes(u.active_mins_7d)}</span>
    </div>
  );
}

// ------------------------------------------------------------ a bed's summary

/** The Gardener's summary of a bed or the seedbed, kept up to date as it changes. */
export function BedSummaryPanel({ bedKey, refreshKey }: { bedKey: string; refreshKey?: unknown }) {
  const [summary, setSummary] = useState<BedSummary | null>(null);
  const [writing, setWriting] = useState(false);
  const [open, setOpen] = useState(true);

  const write = async (force: boolean) => {
    setWriting(true);
    try {
      setSummary(await api.summarizeBed(bedKey, force));
    } catch {
      // Keep whatever we had.
    } finally {
      setWriting(false);
    }
  };

  useEffect(() => {
    let live = true;
    api
      .bedSummary(bedKey)
      .then((s) => {
        if (!live) return;
        setSummary(s);
        if (s.stale || !s.text) void write(false);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bedKey, refreshKey]);

  if (!summary) return null;
  return (
    <section className="bed-summary">
      <div className="bed-summary-head">
        <button className="link-button" onClick={() => setOpen(!open)}>
          <span className="caret">{open ? "▾" : "▸"}</span> 🌿 Summary
        </button>
        <span className="muted small-text">
          {writing ? "The Gardener is reading…" : summary.generated ? `Written ${when(summary.generated)}` : ""}
        </span>
        <button className="ghost small" onClick={() => write(true)} disabled={writing}>
          ↻ Rewrite
        </button>
      </div>
      <UsageLine u={summary.usage} seeds={summary.seeds} open={summary.open_sprouts} overdue={summary.overdue_sprouts} />
      {open &&
        (summary.text ? (
          <div className={`bed-summary-body ${writing ? "writing" : ""}`} dangerouslySetInnerHTML={{ __html: summaryHtml(summary.text) }} />
        ) : (
          <p className="muted">{writing ? "Writing a summary…" : "No summary yet."}</p>
        ))}
    </section>
  );
}

// ------------------------------------------------------------ the activity chart

type Metric = "visits" | "searches" | "active_mins";
const METRIC: Record<Metric, { label: string; fmt: (n: number) => string }> = {
  visits: { label: "Visits", fmt: (n) => `${Math.round(n)} ${Math.round(n) === 1 ? "visit" : "visits"}` },
  searches: { label: "Search appearances", fmt: (n) => `${Math.round(n)} in search` },
  active_mins: { label: "Active time", fmt: (n) => minutes(n) },
};

function niceMax(v: number) {
  if (v <= 4) return 4;
  const p = 10 ** Math.floor(Math.log10(v));
  return [1, 2, 2.5, 5, 10].map((m) => m * p).find((m) => m >= v) ?? v;
}

function ActivityChart({ days }: { days: DayActivity[] }) {
  const [metric, setMetric] = useState<Metric>("active_mins");
  const [hover, setHover] = useState<number | null>(null);
  const W = 640;
  const H = 170;
  const pad = { l: 34, r: 8, t: 18, b: 24 };
  const values = days.map((d) => d[metric]);
  const max = niceMax(Math.max(...values, 0));
  const band = (W - pad.l - pad.r) / days.length;
  const bar = Math.min(24, band - 2);
  const y = (v: number) => pad.t + (H - pad.t - pad.b) * (1 - v / max);
  const top = values.indexOf(Math.max(...values));
  const ticks = [0, max / 2, max];
  const label = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString(undefined, { month: "short", day: "numeric" });

  return (
    <div className="viz-root">
      <div className="chart-head">
        <h3>Activity, last 14 days</h3>
        <div className="segmented">
          {(Object.keys(METRIC) as Metric[]).map((m) => (
            <button key={m} className={metric === m ? "on" : ""} onClick={() => setMetric(m)}>
              {METRIC[m].label}
            </button>
          ))}
        </div>
      </div>
      <div className="chart-wrap">
        <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${METRIC[metric].label} per day, last 14 days`} className="chart">
          {ticks.map((t) => (
            <g key={t}>
              <line x1={pad.l} x2={W - pad.r} y1={y(t)} y2={y(t)} className="chart-grid" />
              <text x={pad.l - 6} y={y(t) + 4} textAnchor="end" className="chart-axis">
                {metric === "active_mins" ? minutes(t) : Math.round(t)}
              </text>
            </g>
          ))}
          {days.map((d, i) => {
            const v = d[metric];
            const x = pad.l + band * i + (band - bar) / 2;
            const h = Math.max(0, y(0) - y(v));
            const r = Math.min(4, h);
            return (
              <g key={d.day}>
                {h > 0 && (
                  <path
                    d={`M ${x} ${y(0)} V ${y(v) + r} Q ${x} ${y(v)} ${x + r} ${y(v)} H ${x + bar - r} Q ${x + bar} ${y(v)} ${x + bar} ${y(v) + r} V ${y(0)} Z`}
                    className={`chart-bar ${hover === i ? "on" : ""}`}
                  />
                )}
                {i === top && v > 0 && (
                  <text x={x + bar / 2} y={y(v) - 5} textAnchor="middle" className="chart-value">
                    {metric === "active_mins" ? minutes(v) : Math.round(v)}
                  </text>
                )}
                {(i % 2 === 1 || days.length <= 7) && (
                  <text x={x + bar / 2} y={H - 6} textAnchor="middle" className="chart-axis">
                    {label(d.day)}
                  </text>
                )}
                {/* A hit target wider and taller than the bar. */}
                <rect x={pad.l + band * i} y={pad.t} width={band} height={H - pad.t - pad.b} fill="transparent" onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)} />
              </g>
            );
          })}
        </svg>
        {hover !== null && (
          <div className="chart-tip" style={{ left: `${((pad.l + band * hover + band / 2) / W) * 100}%` }}>
            <strong>{label(days[hover].day)}</strong>
            <span>{METRIC.visits.fmt(days[hover].visits)}</span>
            <span>{METRIC.searches.fmt(days[hover].searches)}</span>
            <span>{minutes(days[hover].active_mins)} active</span>
          </div>
        )}
      </div>
      <details className="chart-table">
        <summary>Show as a table</summary>
        <table>
          <thead>
            <tr>
              <th>Day</th>
              <th>Visits</th>
              <th>In search</th>
              <th>Active</th>
            </tr>
          </thead>
          <tbody>
            {days.map((d) => (
              <tr key={d.day}>
                <td>{label(d.day)}</td>
                <td>{Math.round(d.visits)}</td>
                <td>{Math.round(d.searches)}</td>
                <td>{minutes(d.active_mins)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </div>
  );
}

// ------------------------------------------------------------ the dashboard

interface Props {
  onOpenSeed: (id: string) => void;
  onOpenBed: (key: string) => void;
  onChanged: () => void;
  onOrganize: () => void;
  notify: (msg: string) => void;
}

export function InsightsView({ onOpenSeed, onOpenBed, onChanged, onOrganize, notify }: Props) {
  const [data, setData] = useState<Insights | null>(null);
  const load = () => api.insights().then(setData).catch((e) => notify(`Couldn't read the garden: ${e}`));
  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Matters (connections, open and overdue work) but isn't getting looked at.
  const neglected = useMemo(
    () => (data?.seeds ?? []).filter((s) => s.weight >= 2 && s.attention < 1).sort((a, b) => b.weight - b.attention - (a.weight - a.attention)).slice(0, 6),
    [data],
  );
  const busiest = useMemo(() => [...(data?.seeds ?? [])].filter((s) => s.attention > 0).sort((a, b) => b.attention - a.attention).slice(0, 6), [data]);

  if (!data) return <div className="page muted">Reading the garden…</div>;

  const act = async (s: GardenSuggestion) => {
    try {
      if (s.kind === "organize") {
        onOrganize();
      } else if (s.kind === "tend") {
        await api.tendNow(null);
        notify("The Gardener is sorting the seedbed…");
      } else if (s.kind === "merge-bed" && s.plot && s.bed && s.into_plot && s.into_bed) {
        const n = await api.mergeBeds(s.plot, s.bed, s.into_plot, s.into_bed);
        notify(`Moved ${n} ${n === 1 ? "seed" : "seeds"}.`);
        onChanged();
        load();
      } else if (s.plot && s.bed) {
        onOpenBed(`${s.plot}/${s.bed}`);
      }
    } catch (e) {
      notify(String(e));
    }
  };

  const t = data.totals;
  const SeedRow = ({ s, why }: { s: SeedInsight; why: string }) => (
    <li>
      <button className="link-button" onClick={() => onOpenSeed(s.id)}>
        {s.title || "Untitled seed"}
      </button>
      <span className="muted small-text">{why}</span>
    </li>
  );

  return (
    <div className="page insights">
      <div className="page-head">
        <div>
          <h1>📊 Insights</h1>
          <p className="muted">What's getting your attention, and what should be. Counts are from this Mac only.</p>
        </div>
      </div>

      <div className="stat-tiles">
        <div className="stat-tile">
          <div className="stat-label">Visits · 7 days</div>
          <div className="stat-value">{Math.round(t.visits_7d)}</div>
          <div className="muted small-text">{Math.round(t.visits_all)} all time</div>
        </div>
        <div className="stat-tile">
          <div className="stat-label">Showed up in search · 7 days</div>
          <div className="stat-value">{Math.round(t.searches_7d)}</div>
          <div className="muted small-text">{Math.round(t.searches_all)} all time</div>
        </div>
        <div className="stat-tile">
          <div className="stat-label">Active time · 7 days</div>
          <div className="stat-value">{minutes(t.active_mins_7d)}</div>
          <div className="muted small-text">{minutes(t.active_mins_all)} all time</div>
        </div>
        <div className="stat-tile">
          <div className="stat-label">Important but neglected</div>
          <div className={`stat-value ${neglected.length ? "warn" : ""}`}>{neglected.length}</div>
          <div className="muted small-text">seeds that matter and aren't being looked at</div>
        </div>
      </div>

      {data.suggestions.length > 0 && (
        <section className="insight-card suggestions">
          <h3>🧭 Reshape the garden</h3>
          <ul>
            {data.suggestions.map((s, i) => (
              <li key={i}>
                <span>{s.message}</span>
                <button className="small" onClick={() => act(s)}>
                  {s.kind === "organize" ? "Organize…" : s.kind === "tend" ? "Sort now" : s.kind === "merge-bed" ? "Move it" : "Open bed"}
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="insight-card">
        <ActivityChart days={data.days} />
      </section>

      <div className="insight-columns">
        <section className="insight-card">
          <h3>⚠️ Matters, but neglected</h3>
          <p className="muted small-text">Lots of connections or open work, little attention this week.</p>
          {neglected.length === 0 ? (
            <p className="muted">Nothing important is being ignored.</p>
          ) : (
            <ul className="seed-rank">
              {neglected.map((s) => (
                <SeedRow
                  key={s.id}
                  s={s}
                  why={[s.overdue_sprouts ? `⏰ ${s.overdue_sprouts} overdue` : "", s.open_sprouts ? `${s.open_sprouts} open` : "", `${s.connections} connections`, `not edited in ${Math.round(s.days_since_edit)}d`].filter(Boolean).join(" · ")}
                />
              ))}
            </ul>
          )}
        </section>
        <section className="insight-card">
          <h3>👀 Getting your attention</h3>
          <p className="muted small-text">Most visited, searched and worked on this week.</p>
          {busiest.length === 0 ? (
            <p className="muted">Open some seeds and this fills in.</p>
          ) : (
            <ul className="seed-rank">
              {busiest.map((s) => (
                <SeedRow key={s.id} s={s} why={`👁 ${Math.round(s.usage.visits_7d)} · 🔍 ${Math.round(s.usage.searches_7d)} · ⏱ ${minutes(s.usage.active_mins_7d)}`} />
              ))}
            </ul>
          )}
        </section>
      </div>

      <section className="insight-card">
        <h3>🌿 Beds</h3>
        <p className="muted small-text">Each bed's summary, written by the Gardener. Click one to read it all.</p>
        <div className="bed-cards">
          {data.beds.map((b) => (
            <button key={b.key} className="bed-card" onClick={() => onOpenBed(b.key)}>
              <div className="bed-card-top">
                <strong>{b.title}</strong>
                {b.stale && <span className="pill">updating</span>}
              </div>
              <p className="bed-card-gist">{b.text ? gist(b.text) : "No summary yet."}</p>
              <UsageLine u={b.usage} seeds={b.seeds} open={b.open_sprouts} overdue={b.overdue_sprouts} />
            </button>
          ))}
        </div>
      </section>
    </div>
  );
}
