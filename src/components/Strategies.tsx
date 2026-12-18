// Note-taking strategies: a short tutorial for each, the one you use, and
// "Organize": the Gardener regroups the whole garden that way, in the
// background (it shows how far it's got and how long is left, and you can
// close this and come back), then you look the plan over and apply it.

import { forgetStrategy } from "./NoteHelper";
import { useEffect, useState } from "react";
import { api, onBackendEvent } from "../lib/api";
import { markdownToHtml } from "../editor/markdown";
import type { Almanac, OrganizeJob, OrganizePlan, Strategy, StrategyGuide } from "../lib/types";

interface Props {
  almanac: Almanac | null;
  onAlmanac: (a: Almanac) => void;
  onChanged: () => void;
  notify: (msg: string) => void;
}

export function StrategiesView({ almanac, onAlmanac, onChanged, notify }: Props) {
  const [guides, setGuides] = useState<StrategyGuide[]>([]);
  const current = almanac?.strategy ?? "topics";
  const [shown, setShown] = useState<Strategy>(current);
  const [plan, setPlan] = useState<OrganizePlan | null>(null);
  const [job, setJob] = useState<OrganizeJob | null>(null);
  const [applying, setApplying] = useState(false);
  const planning = job?.state === "running";

  // Follow the background run: on every change, and each second for the clock.
  useEffect(() => {
    let live = true;
    const load = () =>
      api
        .organizeStatus()
        .then((j) => {
          if (!live) return;
          setJob(j);
          // A finished plan comes over once; your edits to it stay local.
          setPlan((p) => (j.state === "ready" ? (p ?? j.plan ?? null) : null));
        })
        .catch(() => undefined);
    load();
    const off = onBackendEvent("organize-progress", load);
    const tick = window.setInterval(() => {
      if (live) setJob((j) => (j?.state === "running" ? (load(), j) : j));
    }, 1000);
    return () => {
      live = false;
      window.clearInterval(tick);
      off.then((f) => f());
    };
  }, []);

  useEffect(() => {
    api.strategies().then(setGuides).catch(() => undefined);
  }, []);
  useEffect(() => setShown(current), [current]);

  const guide = guides.find((g) => g.key === shown);
  const using = guides.find((g) => g.key === current);

  const use = async (key: Strategy) => {
    if (!almanac) return;
    const saved = await api.saveAlmanac({ ...almanac, strategy: key });
    forgetStrategy();
    onAlmanac(saved);
    setPlan(null);
    notify(`Your garden now follows ${guides.find((g) => g.key === key)?.name}. Organize it to move your notes over.`);
  };

  const organize = async () => {
    setPlan(null);
    try {
      setJob(await api.startOrganize());
    } catch (e) {
      notify(String(e));
    }
  };

  const discard = async () => {
    await api.discardOrganize();
    setPlan(null);
    setJob(await api.organizeStatus());
  };

  const apply = async () => {
    if (!plan) return;
    setApplying(true);
    try {
      const n = await api.applyOrganize(plan);
      notify(`Moved ${n} ${n === 1 ? "seed" : "seeds"}. Your garden has ${plan.beds_after} beds now. 🌿`);
      setPlan(null);
      setJob(await api.organizeStatus());
      onChanged();
    } catch (e) {
      notify(String(e));
    } finally {
      setApplying(false);
    }
  };

  const removeFromGroup = (gi: number, id: string) =>
    setPlan((p) => {
      if (!p) return p;
      const g = p.groups[gi];
      const seed = g.seeds.find((s) => s.id === id)!;
      const groups = p.groups.map((x, i) => (i === gi ? { ...x, seeds: x.seeds.filter((s) => s.id !== id) } : x)).filter((x) => x.seeds.length > 0);
      return { ...p, groups, unsorted: [...p.unsorted, seed], beds_after: groups.length };
    });

  const rename = (gi: number, title: string) => setPlan((p) => p && { ...p, groups: p.groups.map((x, i) => (i === gi ? { ...x, title } : x)) });

  return (
    <div className="strategies">
      <div className="page-head">
        <div>
          <h1>🧭 How you organize</h1>
          <p className="muted">
            Pick a note-taking strategy. The Gardener sorts, tidies and reviews your notes the way it says.
            {using && (
              <>
                {" "}
                You're using <strong>{using.name}</strong>.
              </>
            )}
          </p>
        </div>
      </div>

      <div className="strategy-cards">
        {guides.map((g) => (
          <button key={g.key} className={`strategy-card ${shown === g.key ? "shown" : ""} ${current === g.key ? "current" : ""}`} onClick={() => setShown(g.key)}>
            <div className="strategy-emoji">{g.emoji}</div>
            <div className="strategy-name">
              {g.name}
              {current === g.key && <span className="pill">in use</span>}
            </div>
            <div className="strategy-tagline">{g.tagline}</div>
          </button>
        ))}
      </div>

      {guide && (
        <section className="strategy-guide">
          <div className="strategy-guide-head">
            <div>
              <h2>
                {guide.emoji} {guide.name}
              </h2>
              <p className="muted">
                <strong>Best for:</strong> {guide.best_for}
              </p>
            </div>
            {guide.key !== current ? (
              <button onClick={() => use(guide.key)}>Use {guide.name}</button>
            ) : (
              <span className="pill ok">✓ In use</span>
            )}
          </div>
          <div className="strategy-layout">
            <div className="route-label">Your garden will have</div>
            <div className="bucket-row">
              {guide.buckets.map((b) => (
                <div key={b.slug} className="bucket">
                  <strong>{b.title}</strong>
                  <span>{b.description}</span>
                </div>
              ))}
            </div>
            <div className="muted small-text">
              Each holds a few beds, one per subject. Review looks for {guide.review_focus}.
            </div>
          </div>
          <div className="strategy-tutorial" dangerouslySetInnerHTML={{ __html: markdownToHtml(guide.tutorial) }} />
        </section>
      )}

      {using && (
        <section className="organize">
          <div className="organize-head">
            <div>
              <h2>Organize my garden</h2>
              <p className="muted">
                The Gardener reads every seed, finds the few subjects they're about, and lays them out for {using.name}. Notes that fit
                nothing go back to the Seedbed. Nothing moves until you apply it.
              </p>
            </div>
            {planning ? (
              <button className="ghost" onClick={() => api.cancelOrganize().then(() => notify("Stopping after the current note…"))}>
                Stop
              </button>
            ) : (
              <button onClick={organize}>{plan ? "↻ Start over" : `🧭 Organize as ${using.name}`}</button>
            )}
          </div>
          {job && job.state !== "idle" && <OrganizeProgress job={job} />}
          {plan && (
            <>
              <div className="plan-summary">
                <strong>
                  {plan.beds_before} beds → {plan.beds_after} beds
                </strong>
                <span className="muted">
                  {plan.moves} {plan.moves === 1 ? "seed moves" : "seeds move"} · {plan.unsorted.length} back to the Seedbed
                </span>
              </div>
              <div className="plan-groups">
                {plan.groups.map((g, gi) => (
                  <div key={`${g.plot}/${g.bed}`} className="plan-group">
                    <div className="plan-group-head">
                      <span className="plan-plot">{g.plot_title}</span>
                      <input value={g.title} onChange={(e) => rename(gi, e.target.value)} aria-label="Bed name" />
                      <span className="count">{g.seeds.length}</span>
                    </div>
                    <ul>
                      {g.seeds.map((s) => (
                        <li key={s.id}>
                          <span>{s.title || "Untitled seed"}</span>
                          <button className="link-button small-text" title="Doesn't belong: leave it in the Seedbed" onClick={() => removeFromGroup(gi, s.id)}>
                            ✕
                          </button>
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
                {plan.unsorted.length > 0 && (
                  <div className="plan-group unsorted">
                    <div className="plan-group-head">
                      <span className="plan-plot">Seedbed</span>
                      <strong>Fits nothing yet</strong>
                      <span className="count">{plan.unsorted.length}</span>
                    </div>
                    <ul>
                      {plan.unsorted.map((s) => (
                        <li key={s.id}>{s.title || "Untitled seed"}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
              <div className="routes-foot">
                <button onClick={apply} disabled={applying}>
                  {applying ? "Moving…" : `Apply: move ${plan.moves} ${plan.moves === 1 ? "seed" : "seeds"}`}
                </button>
                <button className="ghost" onClick={discard}>
                  Discard plan
                </button>
              </div>
            </>
          )}
        </section>
      )}
    </div>
  );
}

export function duration(secs: number): string {
  if (secs < 60) return `${Math.max(1, Math.round(secs))}s`;
  const m = Math.round(secs / 60);
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)}h ${m % 60}m`;
}

/** How far the background Organize has got, how long is left, and what it decided. */
function OrganizeProgress({ job }: { job: OrganizeJob }) {
  const pct = job.total ? Math.round((job.done / job.total) * 100) : 0;
  const running = job.state === "running";
  const when = job.finished ? new Date(job.finished).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : "";
  return (
    <div className={`organize-progress ${job.state}`}>
      <div className="organize-progress-head">
        <strong>
          {running ? "🌿 " : job.state === "ready" ? "✅ " : job.state === "failed" ? "⚠️ " : "⏹ "}
          {job.step}
        </strong>
        <span className="muted small-text">
          {job.strategy} · {job.model}
        </span>
      </div>
      {(running || job.total > 0) && (
        <>
          <div className="progress-bar" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
            <div style={{ width: `${running && job.done === 0 ? 3 : pct}%` }} className={running && job.done === 0 ? "pulse" : ""} />
          </div>
          <div className="organize-stats">
            <span>
              <strong>{job.done}</strong> of {job.total || "…"} notes sorted
            </span>
            <span>
              <strong>{job.moves_so_far}</strong> would move
            </span>
            <span>{running ? `${duration(job.elapsed_secs)} so far` : `took ${duration(job.elapsed_secs)}`}</span>
            {running && <span>{job.eta_secs != null ? <>about <strong>{duration(job.eta_secs)}</strong> left</> : "estimating time left…"}</span>}
            {!running && when && <span>finished at {when}</span>}
          </div>
        </>
      )}
      {running && <p className="muted small-text">You can close this and keep working; you'll get a notification when the plan is ready.</p>}
      {job.error && <p className="organize-error">{job.error}</p>}
      {job.log.length > 0 && (
        <details className="organize-log" open={running}>
          <summary>What it decided ({job.log.length > 39 ? "latest 40" : job.log.length})</summary>
          <ul>
            {job.log.map((l, i) => (
              <li key={i}>{l}</li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
