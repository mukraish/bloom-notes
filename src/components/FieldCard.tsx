// Click a field's sign (Shipping, Next Up, Parked…) to see the whole field:
// the Gardener's summary, what needs you, its beds, open to-dos, the people,
// themes, tickets and meetings in it, how busy it's been, and where its roots
// run to.

import { useEffect, useState } from "react";
import { api } from "../lib/api";
import type { FieldInfo, FieldNote } from "../lib/types";
import { MOUND } from "./FarmScene";
import { summaryHtml } from "./Insights";

const nav = (detail: unknown) => window.dispatchEvent(new CustomEvent("bloom:navigate", { detail }));

const CONDITION: Record<string, string> = {
  thriving: "thriving",
  thirsty: "thirsty",
  wilting: "wilting",
  rotting: "rotting",
  "gone-to-seed": "gone to seed",
  overgrown: "overgrown",
  dormant: "resting",
};

const ago = (iso: string) => {
  const d = Math.floor((Date.now() - new Date(iso).getTime()) / 86400000);
  return !iso ? "" : d <= 0 ? "today" : d === 1 ? "yesterday" : `${d}d ago`;
};

export function FieldCard({ plot, page, onClose, onPlant, onOpen, onField }: { plot: string; page?: boolean; onClose: () => void; onPlant: (id: string) => void; onOpen: (id: string) => void; onField: (key: string) => void }) {
  const [f, setF] = useState<FieldInfo | null>(null);
  const [error, setError] = useState("");
  const [writing, setWriting] = useState(false);

  useEffect(() => {
    setF(null);
    setError("");
    api.fieldInfo(plot).then(setF).catch((e) => setError(String(e)));
  }, [plot]);

  const write = async () => {
    if (!f) return;
    setWriting(true);
    try {
      const summary = await api.summarizeBed(f.summary.key, true);
      setF({ ...f, summary });
    } catch (e) {
      setError(String(e));
    } finally {
      setWriting(false);
    }
  };

  const person = async (name: string) => {
    const found = await api.findFarmers(name).catch(() => []);
    if (found[0]) nav({ kind: "farmer", id: found[0].farmer.id });
  };

  const noteRow = (n: FieldNote, extra?: string) => (
    <button key={n.id} className="field-row" onClick={() => onPlant(n.id)} onDoubleClick={() => onOpen(n.id)} title={page ? "Open it" : "Click to find it on the farm, double-click to open"}>
      <i className="dot" style={{ background: MOUND[n.condition] }} />
      <span className="field-row-title">{n.title || "Untitled"}</span>
      <span className="muted">{extra ?? `${n.bed} · ${ago(n.updated)}`}</span>
    </button>
  );

  const most = f ? Math.max(1, ...f.weekly) : 1;

  return (
    <div className={page ? "field-card as-page" : "plant-card field-card"}>
      <div className="plant-card-head">
        <div className="plant-card-icon">🪧</div>
        <div className="plant-card-heading">
          <h3 className="plant-card-title">{f?.title ?? plot.replace(/-/g, " ")}</h3>
          {f?.purpose && <div className="muted small-text">{f.purpose}</div>}
        </div>
        <button className="ghost" onClick={onClose} aria-label="Close">
          ✕
        </button>
      </div>

      {error && <p className="warn small-text">{error}</p>}
      {!f && !error && <p className="muted small-text">Walking the field…</p>}

      {f && (
        <div className="field-body">
          <div className="field-stats">
            <div>
              <b>{f.notes}</b>
              <span>notes</span>
            </div>
            <div>
              <b>{f.open_sprouts}</b>
              <span>open to-dos</span>
            </div>
            <div className={f.overdue_sprouts ? "warn" : ""}>
              <b>{f.overdue_sprouts}</b>
              <span>overdue</span>
            </div>
            <div>
              <b>{f.needs_you.length}</b>
              <span>need you</span>
            </div>
            {f.high_priority > 0 && (
              <div>
                <b>{f.high_priority}</b>
                <span>high priority</span>
              </div>
            )}
          </div>

          {f.notes > 0 && (
            <div className="field-health" title={f.health.map(([c, n]) => `${n} ${CONDITION[c] ?? c}`).join(", ")}>
              {f.health.map(([c, n]) => (
                <i key={c} style={{ flex: n, background: MOUND[c] }} />
              ))}
            </div>
          )}
          {f.notes > 0 && (
            <div className="muted small-text">
              {f.health.map(([c, n]) => `${n} ${CONDITION[c] ?? c}`).join(" · ")}
            </div>
          )}

          <section>
            <div className="field-h">
              <h4>The Gardener's summary</h4>
              <button className="ghost small" onClick={write} disabled={writing || f.notes === 0}>
                {writing ? "Writing…" : f.summary.text && !f.summary.stale ? "↻ Rewrite" : "✍️ Write it"}
              </button>
            </div>
            {f.summary.text ? (
              <>
                <div className={`bed-summary-body ${writing ? "writing" : ""}`} dangerouslySetInnerHTML={{ __html: summaryHtml(f.summary.text) }} />
                {f.summary.stale && <div className="muted small-text">Things changed since this was written.</div>}
              </>
            ) : (
              <p className="muted small-text">No summary yet. The Gardener reads the notes here and writes one.</p>
            )}
          </section>

          {f.needs_you.length > 0 && (
            <section>
              <h4>Needs you</h4>
              {f.needs_you.map((n) => noteRow(n))}
            </section>
          )}

          {f.todos.length > 0 && (
            <section>
              <h4>Open to-dos</h4>
              {f.todos.map((t, i) => (
                <button key={i} className="field-row" onClick={() => onOpen(t.seed_id)}>
                  <span className={t.overdue ? "warn" : ""}>{t.overdue ? "⏰" : "☐"}</span>
                  <span className="field-row-title">{t.text}</span>
                  <span className="muted">{t.due ? t.due : t.seed_title}</span>
                </button>
              ))}
            </section>
          )}

          <section>
            <h4>Activity, last 8 weeks</h4>
            <div className="field-weeks" role="img" aria-label={`Notes edited per week: ${f.weekly.join(", ")}`}>
              {f.weekly.map((n, i) => (
                <div key={i} className="field-week" title={`${i === 7 ? "This week" : `${7 - i} week${7 - i === 1 ? "" : "s"} ago`}: ${n} ${n === 1 ? "note" : "notes"} edited`}>
                  <i style={{ height: `${Math.max(n ? 8 : 2, (n / most) * 100)}%` }} />
                </div>
              ))}
            </div>
            <div className="field-weeks-axis muted">
              <span>8 weeks ago</span>
              <span>this week</span>
            </div>
          </section>

          {f.beds.length > 0 && (
            <section>
              <h4>Beds</h4>
              {f.beds.map((b) => {
                const [p, bed] = b.key.split("/");
                return (
                  <button key={b.key} className="field-row" onClick={() => (bed ? nav({ kind: "bed", plot: p, bed }) : nav({ kind: "today" }))}>
                    <span>🌱</span>
                    <span className="field-row-title">{b.title}</span>
                    <span className="muted">
                      {b.notes} {b.notes === 1 ? "note" : "notes"}
                      {b.open_sprouts ? ` · ${b.open_sprouts} to-do` : ""}
                      {b.needs_you ? ` · ${b.needs_you} need you` : ""}
                    </span>
                  </button>
                );
              })}
            </section>
          )}

          {(f.people.length > 0 || f.themes.length > 0 || f.tickets.length > 0) && (
            <section>
              <h4>Who and what</h4>
              <div className="field-chips">
                {f.people.map(([n, c]) => (
                  <button key={n} className="chip field-chip chip-person" onClick={() => person(n)} title={`In ${c} ${c === 1 ? "note" : "notes"} here`}>
                    @{n} <small>{c}</small>
                  </button>
                ))}
                {f.themes.map(([t, c]) => (
                  <button key={t} className="chip field-chip chip-theme" onClick={() => nav({ kind: "theme", slug: t })} title={`In ${c} ${c === 1 ? "note" : "notes"} here`}>
                    #{t} <small>{c}</small>
                  </button>
                ))}
                {f.tickets.map((t) => (
                  <span key={t} className="chip">
                    🎫 {t}
                  </span>
                ))}
              </div>
            </section>
          )}

          {f.meetings.length > 0 && (
            <section>
              <h4>Recent meetings</h4>
              {f.meetings.map((m) => (
                <button key={m.seed_id} className="field-row" onClick={() => onOpen(m.seed_id)}>
                  <span>📅</span>
                  <span className="field-row-title">{m.title}</span>
                  <span className="muted">
                    {new Date(m.when).toLocaleDateString(undefined, { month: "short", day: "numeric" })} · {m.people + 1} people
                  </span>
                </button>
              ))}
            </section>
          )}

          {f.ties.length > 0 && (
            <section>
              <h4>Roots to other fields</h4>
              <div className="field-chips">
                {f.ties.map((t) => (
                  <button key={t.key} className="chip field-chip" onClick={() => onField(t.key)}>
                    🪢 {t.title} <small>{t.roots}</small>
                  </button>
                ))}
              </div>
            </section>
          )}

          {f.recent.length > 0 && (
            <section>
              <h4>Recently written</h4>
              {f.recent.map((n) => noteRow(n))}
            </section>
          )}
        </div>
      )}
    </div>
  );
}
