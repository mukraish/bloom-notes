// The scratchpad: write anything, any order. The Gardener splits it into
// pieces, tidies each into notes, and suggests where it belongs: an existing
// seed, a new seed in a bed, or a new bed. You can split, merge or turn pieces
// into to-dos, and each says exactly what planting it will do. You decide;
// then it's planted.

import { useEffect, useRef, useState } from "react";
import { TidyReview } from "./TidyReview";
import { api } from "../lib/api";
import type { GardenTree, Route } from "../lib/types";
import { asTodos, consequences, hints, merge, split, splitCount, type Piece } from "../lib/scratch";
import { displayHtml } from "../lib/display";

interface Props {
  tree: GardenTree | null;
  onOpenSeed: (id: string) => void;
  onChanged: () => void;
  notify: (msg: string) => void;
}

interface Pick extends Piece {
  /** Where the Gardener first suggested, so it can be chosen again. */
  first: Route;
}

/** A destination, as the select stores it. */
const dest = (r: Route) => (r.action === "append" ? `seed:${r.seed_id}` : r.new_bed ? "new-bed" : r.bed ? `bed:${r.plot}/${r.bed}` : "seedbed");

export function ScratchpadView({ tree, onOpenSeed, onChanged, notify }: Props) {
  const [text, setText] = useState("");
  const [loaded, setLoaded] = useState(false);
  const [picks, setPicks] = useState<Pick[] | null>(null);
  const [thinking, setThinking] = useState(false);
  const [planting, setPlanting] = useState(false);
  const timer = useRef<number | undefined>(undefined);

  useEffect(() => {
    api.getScratchpad().then((t) => {
      setText(t);
      setLoaded(true);
    });
  }, []);

  const change = (t: string) => {
    setText(t);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => void api.saveScratchpad(t), 500);
  };

  const [tidy, setTidy] = useState<{ before: string; after: string } | null>(null);
  const [tidying, setTidying] = useState(false);
  const runTidy = async () => {
    setTidying(true);
    const before = text;
    try {
      setTidy({ before, after: await api.tidy(before) });
    } catch (e) {
      notify(String(e));
    } finally {
      setTidying(false);
    }
  };

  const sort = async () => {
    window.clearTimeout(timer.current);
    await api.saveScratchpad(text);
    setThinking(true);
    try {
      const routes = await api.suggestRoutes(text);
      setPicks(routes.map((r) => ({ ...r, include: true, editing: false, first: r })));
    } catch (e) {
      notify(`The Gardener couldn't read it: ${e}`);
    } finally {
      setThinking(false);
    }
  };

  const update = (i: number, patch: Partial<Pick>) => setPicks((ps) => ps && ps.map((p, j) => (j === i ? { ...p, ...patch } : p)));

  /** Point a piece somewhere else. */
  const retarget = (i: number, value: string) => {
    const p = picks![i];
    const first = p.first;
    if (value.startsWith("seed:")) {
      const id = value.slice(5);
      const c = p.candidates.find((x) => x.id === id);
      update(i, { action: "append", seed_id: id, seed_title: c?.title ?? p.seed_title });
    } else if (value === "new-bed") {
      update(i, { action: "new", seed_id: null, plot: first.plot, bed: first.bed, bed_title: first.bed_title, new_bed: true });
    } else if (value.startsWith("bed:")) {
      const [plot, bed] = value.slice(4).split("/");
      const title = tree?.plots.find((x) => x.slug === plot)?.beds.find((b) => b.slug === bed)?.title ?? bed;
      update(i, { action: "new", seed_id: null, plot, bed, bed_title: title, new_bed: false });
    } else {
      update(i, { action: "new", seed_id: null, plot: null, bed: null, bed_title: null, new_bed: false });
    }
  };

  const plant = async () => {
    const chosen = (picks ?? []).filter((p) => p.include);
    if (!chosen.length) return;
    setPlanting(true);
    try {
      const seeds = await api.applyRoutes(chosen.map(({ include: _i, editing: _e, first: _f, ...r }) => r));
      notify(`Planted ${chosen.length} ${chosen.length === 1 ? "piece" : "pieces"} into ${seeds.length} ${seeds.length === 1 ? "seed" : "seeds"}. 🌱`);
      setText(await api.getScratchpad());
      setPicks(null);
      onChanged();
    } catch (e) {
      notify(String(e));
    } finally {
      setPlanting(false);
    }
  };

  const beds = (tree?.plots ?? []).flatMap((p) => p.beds.map((b) => ({ key: `${p.slug}/${b.slug}`, label: `${p.title} / ${b.title}` })));
  const chosen = (picks ?? []).filter((p) => p.include).length;
  const tips = picks ? hints(picks) : [];

  const splitAt = (i: number) => setPicks((ps) => ps && [...ps.slice(0, i), ...split(ps[i]).map((x) => ({ ...x, first: ps[i].first })), ...ps.slice(i + 1)]);
  const mergeAll = (ix: number[]) =>
    setPicks((ps) => {
      if (!ps) return ps;
      const sorted = [...ix].sort((a, b) => a - b);
      const merged = sorted.slice(1).reduce((acc, j) => ({ ...merge(acc, ps[j]), first: acc.first }), ps[sorted[0]]);
      return ps.flatMap((p, j) => (j === sorted[0] ? [merged] : sorted.includes(j) ? [] : [p]));
    });
  const todoAt = (i: number) => update(i, { formatted: asTodos(picks![i].formatted) });
  const applyHint = (h: (typeof tips)[number]) => (h.kind === "merge" ? mergeAll(h.pieces) : h.kind === "split" ? splitAt(h.pieces[0]) : todoAt(h.pieces[0]));

  return (
    <div className="page scratchpad">
      <div className="page-head">
        <div>
          <h1>📝 Scratchpad</h1>
          <p className="muted">
            Dump anything here, in any order. Leave a blank line between thoughts. When you're ready, the Gardener tidies each piece and
            suggests where it belongs.
          </p>
        </div>
        <div className="page-actions">
          <button className="ghost" onClick={runTidy} disabled={tidying || !text.trim()} title="Fix spelling and grammar only; you review the changes">
            {tidying ? "Tidying…" : "✨ Tidy"}
          </button>
          <button onClick={sort} disabled={thinking || !text.trim()}>
            {thinking ? "Reading…" : "🌱 Sort into the garden"}
          </button>
        </div>
      </div>
      {tidy && (
        <TidyReview
          before={tidy.before}
          after={tidy.after}
          onCancel={() => setTidy(null)}
          onAccept={() => {
            if (text === tidy.before) change(tidy.after);
            else notify("The scratchpad changed while Tidy was checking it. Run Tidy again.");
            setTidy(null);
          }}
        />
      )}

      <textarea
        className="scratch-input"
        value={text}
        disabled={!loaded}
        placeholder={"call w/ lena — can start mid jan, needs answer by fri\n\ntoken svc still blocked, ask jordan re: rotation\n\nidea: demo day every friday?"}
        onChange={(e) => change(e.target.value)}
      />

      {thinking && <div className="scratch-thinking">🌿 The Gardener is reading your scratchpad and looking for where each piece belongs…</div>}

      {picks && (
        <section className="routes">
          <div className="routes-head">
            <h2>Where it goes</h2>
            <span className="muted small-text">
              {picks.length} {picks.length === 1 ? "piece" : "pieces"} · untick any to leave on the scratchpad
            </span>
          </div>
          {picks.length === 0 && <p className="muted">Nothing to sort.</p>}
          {tips.length > 0 && (
            <div className="scratch-hints">
              {tips.map((h, k) => (
                <div key={k} className="scratch-hint">
                  <span>
                    {h.kind === "merge" ? "🔗" : h.kind === "split" ? "✂️" : "☑️"} {h.message}
                  </span>
                  <button className="small" onClick={() => applyHint(h)}>
                    {h.kind === "merge" ? "Merge" : h.kind === "split" ? "Split" : "Make to-dos"}
                  </button>
                </div>
              ))}
            </div>
          )}
          {picks.map((p, i) => (
            <div key={i} className={`route ${p.include ? "" : "off"}`}>
              <label className="route-include">
                <input type="checkbox" checked={p.include} onChange={(e) => update(i, { include: e.target.checked })} />
              </label>
              <div className="route-body">
                <div className="route-dest">
                  <span className={`route-badge ${p.action === "append" ? "append" : p.new_bed ? "newbed" : "new"}`}>
                    {p.action === "append" ? "➕ Add to seed" : p.new_bed ? "🌱 New seed · new bed" : "🌱 New seed"}
                  </span>
                  <select value={dest(p)} onChange={(e) => retarget(i, e.target.value)}>
                    {p.candidates.map((c) => (
                      <option key={c.id} value={`seed:${c.id}`}>
                        Add to “{c.title || "Untitled seed"}” ({Math.round(c.score * 100)}% alike)
                      </option>
                    ))}
                    {p.first.new_bed && (
                      <option value="new-bed">
                        New seed in a new bed: {p.first.plot} / {p.first.bed_title}
                      </option>
                    )}
                    {beds.map((b) => (
                      <option key={b.key} value={`bed:${b.key}`}>
                        New seed in {b.label}
                      </option>
                    ))}
                    <option value="seedbed">New seed in the seedbed (sort later)</option>
                  </select>
                </div>
                {p.action === "new" && (
                  <input className="route-title" value={p.title} onChange={(e) => update(i, { title: e.target.value })} placeholder="Title for the new seed" />
                )}
                {p.reason && <p className="route-reason">🌿 {p.reason}</p>}
                <div className="route-compare">
                  <div className="route-original">
                    <div className="route-label">You wrote</div>
                    <pre>{p.chunk}</pre>
                  </div>
                  <div className="route-formatted">
                    <div className="route-label">
                      Tidied
                      <button className="link-button small-text" onClick={() => update(i, { editing: !p.editing })}>
                        {p.editing ? "done" : "edit"}
                      </button>
                    </div>
                    {p.editing ? (
                      <textarea value={p.formatted} onChange={(e) => update(i, { formatted: e.target.value })} />
                    ) : (
                      <div className="route-preview rich" dangerouslySetInnerHTML={{ __html: displayHtml(p.formatted) }} />
                    )}
                  </div>
                </div>
                <div className="route-ops">
                  {splitCount(p) > 1 && (
                    <button className="ghost small" onClick={() => splitAt(i)} title="One piece per line or bullet">
                      ✂️ Split into {splitCount(p)}
                    </button>
                  )}
                  {i < picks.length - 1 && (
                    <button className="ghost small" onClick={() => mergeAll([i, i + 1])} title="Combine with the piece below, going here">
                      🔗 Merge with next
                    </button>
                  )}
                  {!/- \[ \]/.test(p.formatted) && (
                    <button className="ghost small" onClick={() => todoAt(i)}>
                      ☑️ Make to-dos
                    </button>
                  )}
                  {p.action === "append" && p.seed_id && (
                    <button className="link-button small-text" onClick={() => onOpenSeed(p.seed_id!)}>
                      Open “{p.seed_title || "Untitled seed"}”
                    </button>
                  )}
                </div>
                {p.include && (
                  <div className="route-effects">
                    <div className="route-label">What will happen</div>
                    <ul>
                      {consequences(p, tree).map((c, k) => (
                        <li key={k}>{c}</li>
                      ))}
                    </ul>
                  </div>
                )}
                {!p.include && <p className="muted small-text">Stays on the scratchpad.</p>}
              </div>
            </div>
          ))}
          {picks.length > 0 && (
            <div className="routes-foot">
              <button onClick={plant} disabled={planting || chosen === 0}>
                {planting ? "Planting…" : `🌱 Plant ${chosen} ${chosen === 1 ? "piece" : "pieces"}`}
              </button>
              <button className="ghost" onClick={() => setPicks(null)}>
                Cancel
              </button>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
