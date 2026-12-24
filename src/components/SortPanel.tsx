// Sorting a note into the garden: the Gardener splits it into pieces and
// suggests where each belongs (an existing note, a new note in a topic, or a
// new topic). You can split, merge or turn pieces into to-dos, and each says
// exactly what planting it will do. Planted pieces leave the note; a note
// sorted whole just moves.

import { useEffect, useState } from "react";
import { api } from "../lib/api";
import type { GardenTree, Route, Seed } from "../lib/types";
import { asTodos, consequences, hints, merge, split, splitCount, type Piece } from "../lib/scratch";
import { displayHtml } from "../lib/display";
import { showMe } from "../lib/showMe";

interface Props {
  /** The note's text, as saved. */
  text: string;
  /** The note it comes from. */
  from: string;
  tree: GardenTree | null;
  onOpenSeed: (id: string) => void;
  /** Planted; `all` when every piece went. */
  onDone: (seeds: Seed[], all: boolean) => void;
  onCancel: () => void;
  notify: (msg: string) => void;
  /** Opened by Tidy: the text is the tidied note, not yet in the note. */
  tidy?: {
    /** Put the tidied text in the note (before its parts are planted); false if it can't. */
    put: () => Promise<boolean>;
    /** Keep the tidied note whole, here. */
    keepOne: () => void;
  };
}

interface Pick extends Piece {
  /** Where the Gardener first suggested, so it can be chosen again. */
  first: Route;
}

/** A destination, as the select stores it. */
const dest = (r: Route) => (r.action === "append" ? `seed:${r.seed_id}` : r.new_bed ? "new-bed" : r.bed ? `bed:${r.plot}/${r.bed}` : "seedbed");

export function SortPanel({ text, from, tree, onOpenSeed, onDone, onCancel, notify, tidy }: Props) {
  const [picks, setPicks] = useState<Pick[] | null>(null);
  const [planting, setPlanting] = useState(false);

  useEffect(() => {
    let off = false;
    api
      .suggestRoutes(text, from)
      .then((routes) => !off && setPicks(routes.map((r) => ({ ...r, include: true, editing: false, first: r }))))
      .catch((e) => {
        if (off) return;
        notify(`The Gardener couldn't read it: ${e}`);
        onCancel();
      });
    return () => {
      off = true;
    };
    // Once, for the text it was opened with.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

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
      if (tidy && !(await tidy.put())) return;
      const seeds = await api.applyRoutes(chosen.map(({ include: _i, editing: _e, first: _f, ...r }) => r), from);
      notify(`Planted ${chosen.length} ${chosen.length === 1 ? "piece" : "pieces"} into ${seeds.length} ${seeds.length === 1 ? "note" : "notes"}. 🌱`);
      onDone(seeds, chosen.length === picks!.length);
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

  if (!picks) {
    return (
      <div className="scratch-thinking" role="status" ref={showMe}>
        {tidy ? "✨ Tidied. Now finding where each part belongs…" : "🌿 The Gardener is reading the note and looking for where each piece belongs…"}
        <button className="link-button small-text" style={{ marginLeft: 12 }} onClick={onCancel}>
          Cancel
        </button>
      </div>
    );
  }

  return (
        <section className="routes" ref={showMe}>
          <div className="routes-head">
            <h2>{tidy ? "✨ Tidied, and where each part goes" : "Where it goes"}</h2>
            <span className="muted small-text">
              {tidy
                ? `Your note, organized and split into ${picks.length} ${picks.length === 1 ? "part" : "parts"} by subject. Nothing changes until you choose. Untick a part to keep it in this note.`
                : `${picks.length} ${picks.length === 1 ? "piece" : "pieces"} · untick any to leave in this note`}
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
                    {p.action === "append" ? "➕ Add to note" : p.new_bed ? "🌱 New note · new topic" : "🌱 New note"}
                  </span>
                  <select value={dest(p)} onChange={(e) => retarget(i, e.target.value)}>
                    {p.candidates.map((c) => (
                      <option key={c.id} value={`seed:${c.id}`}>
                        Add to “{c.title || "Untitled"}” ({Math.round(c.score * 100)}% alike)
                      </option>
                    ))}
                    {p.first.new_bed && (
                      <option value="new-bed">
                        New note in a new topic: {p.first.plot} / {p.first.bed_title}
                      </option>
                    )}
                    {beds.map((b) => (
                      <option key={b.key} value={`bed:${b.key}`}>
                        New note in {b.label}
                      </option>
                    ))}
                    <option value="seedbed">New note in Unsorted (sort later)</option>
                  </select>
                </div>
                {p.action === "new" && (
                  <input className="route-title" value={p.title} onChange={(e) => update(i, { title: e.target.value })} placeholder="Title for the new note" />
                )}
                {p.reason && <p className="route-reason">🌿 {p.reason}</p>}
                <div className={`route-compare ${tidy ? "single" : ""}`}>
                  {!tidy && (
                    <div className="route-original">
                      <div className="route-label">You wrote</div>
                      <pre>{p.chunk}</pre>
                    </div>
                  )}
                  <div className="route-formatted">
                    <div className="route-label">
                      {tidy ? "This part" : "Tidied"}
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
                      Open “{p.seed_title || "Untitled"}”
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
                {!p.include && <p className="muted small-text">Stays in this note.</p>}
              </div>
            </div>
          ))}
          {picks.length > 0 && (
            <div className="routes-foot">
              <button onClick={plant} disabled={planting || chosen === 0}>
                {planting ? "Planting…" : tidy ? `✨ Use this · file ${chosen} ${chosen === 1 ? "part" : "parts"}` : `🌱 Plant ${chosen} ${chosen === 1 ? "piece" : "pieces"}`}
              </button>
              {tidy && (
                <button className="ghost" onClick={tidy.keepOne} disabled={planting} title="Use the tidied note, but keep it whole, here">
                  Keep it as one note
                </button>
              )}
              <button className="ghost" onClick={onCancel} disabled={planting}>
                {tidy ? "Keep mine" : "Cancel"}
              </button>
            </div>
          )}
        </section>
  );
}
