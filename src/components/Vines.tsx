// 🪢 Vines: every connection between your notes in one place, and the ones
// that look missing. Change one, or select many and change them together: how
// they connect, why, and what one changing does to the other. Edits wait
// until you save them, so a bulk change can be looked over first.

import { useEffect, useMemo, useState } from "react";
import { api } from "../lib/api";
import type { Connection, VineEnd, VineRow, VinesPage } from "../lib/types";

type Fields = { kind: string; why: string; effects: string; flip?: boolean };
const keyOf = (r: VineRow) => [r.a.id, r.b.id].sort().join(":");
const PAGE = 60;

export function VinesView({ onOpenSeed, onChanged, notify }: { onOpenSeed: (id: string) => void; onChanged: () => void; notify: (m: string) => void }) {
  const [data, setData] = useState<VinesPage | null>(null);
  const [tab, setTab] = useState<"vines" | "suggested">("vines");
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState("");
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [edits, setEdits] = useState<Record<string, Fields>>({});
  const [bulk, setBulk] = useState<Fields>({ kind: "", why: "", effects: "" });
  const [busy, setBusy] = useState("");
  const [shown, setShown] = useState(PAGE);

  const load = () => api.allVines().then(setData).catch((e) => notify(String(e)));
  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const go = (t: typeof tab) => {
    setTab(t);
    setPicked(new Set());
    setShown(PAGE);
  };

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (data?.[tab] ?? []).filter(
      (r) =>
        (!q || [r.a.title, r.b.title, r.a.bed, r.b.bed, r.kind, r.why, r.effects].some((t) => t?.toLowerCase().includes(q))) &&
        (tab === "suggested" || !kind || (kind === "unexplained" ? !r.why : kind === "link" ? r.source === "link" : r.kind === kind)),
    );
  }, [data, tab, query, kind]);

  if (!data) return <div className="page muted">Following the vines…</div>;

  const valueOf = (r: VineRow): Fields => edits[keyOf(r)] ?? { kind: r.kind, why: r.why, effects: r.effects };
  const edit = (r: VineRow, patch: Partial<Fields>) => setEdits((e) => ({ ...e, [keyOf(r)]: { ...(e[keyOf(r)] ?? { kind: r.kind, why: r.why, effects: r.effects }), ...patch } }));
  const connection = (r: VineRow, f: Fields, hidden = false): Connection => ({ a: f.flip ? r.b.id : r.a.id, b: f.flip ? r.a.id : r.b.id, kind: f.kind, why: f.why, effects: f.effects, manual: !hidden, hidden });
  const selected = rows.filter((r) => picked.has(keyOf(r)));
  const all = [...data.vines, ...data.suggested];
  const changed = all.filter((r) => edits[keyOf(r)]);

  const save = async (list: Connection[], done: string, forget: VineRow[]) => {
    setBusy("save");
    try {
      await api.saveConnections(list);
      setEdits((e) => Object.fromEntries(Object.entries(e).filter(([k]) => !forget.some((r) => keyOf(r) === k))));
      setPicked(new Set());
      notify(done);
      onChanged();
      await load();
    } catch (e) {
      notify(String(e));
    } finally {
      setBusy("");
    }
  };
  const s = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
  const connect = (list: VineRow[]) => save(list.map((r) => connection(r, { ...valueOf(r), kind: valueOf(r).kind || "related" })), `Connected ${s(list.length, "pair")}. 🪢`, list);
  const cut = (list: VineRow[]) => {
    // A [[link]] is in the note's text: it goes when you edit the note.
    const can = list.filter((r) => r.source !== "link");
    if (!can.length) return notify("Those are [[links]] in the notes themselves. Open the note to remove one.");
    const left = list.length - can.length;
    void save(can.map((r) => connection(r, { kind: "", why: "", effects: "" }, true)), `${tab === "vines" ? "Cut" : "Won't suggest"} ${s(can.length, "vine")}${left ? `; ${s(left, "[[link]]")} can only go by editing the note` : ""}.`, can);
  };
  const applyBulk = () => {
    for (const r of selected) edit(r, Object.fromEntries(Object.entries(bulk).filter(([, v]) => v)) as Partial<Fields>);
    setBulk({ kind: "", why: "", effects: "" });
  };
  /** The Gardener fills in the blanks, for you to look over and save. */
  const draft = async (list: VineRow[]) => {
    let n = 0;
    for (const r of list) {
      setBusy(`Reading ${++n} of ${list.length}…`);
      try {
        const d = await api.draftVine(r.a.id, r.b.id);
        const was = valueOf(r);
        edit(r, { kind: was.kind && was.kind !== "related" ? was.kind : d.kind || was.kind, why: was.why || d.why, effects: was.effects || d.effects });
      } catch (e) {
        notify(String(e));
        break;
      }
    }
    setBusy("");
  };

  const kinds = [...new Set([...data.kinds, ...data.vines.map((r) => r.kind).filter(Boolean)])];
  const end = (e: VineEnd) => (
    <span className="vine-end">
      <button className="link-button" onClick={() => onOpenSeed(e.id)}>
        {e.title}
      </button>
      {e.bed && <span className="muted small-text">{e.bed}</span>}
    </span>
  );
  const allPicked = rows.length > 0 && selected.length === rows.length;

  return (
    <div className="page vines-page">
      <div className="page-head">
        <div>
          <h1>🪢 Vines</h1>
          <p className="muted">How your notes connect. Select several to change them together.</p>
        </div>
      </div>
      <div className="segmented vines-tabs" role="tablist">
        <button role="tab" aria-selected={tab === "vines"} className={tab === "vines" ? "on" : ""} onClick={() => go("vines")}>
          Connected · {data.vines.length}
        </button>
        <button role="tab" aria-selected={tab === "suggested"} className={tab === "suggested" ? "on" : ""} onClick={() => go("suggested")}>
          Should these connect? · {data.suggested.length}
        </button>
      </div>
      {tab === "suggested" && <p className="muted small-text">Notes that share a ticket or an uncommon theme, or read very alike, but aren't connected. Meeting series, duplicates and 1:1s are left out.</p>}
      <div className="vines-filter">
        <input className="search-input" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Find by note, bed or reason…" />
        {tab === "vines" && (
          <select value={kind} onChange={(e) => setKind(e.target.value)} aria-label="Show">
            <option value="">Every kind</option>
            <option value="unexplained">With no reason yet</option>
            <option value="link">[[Links]] in notes</option>
            {kinds.map((k) => (
              <option key={k}>{k}</option>
            ))}
          </select>
        )}
        {rows.length > 0 && (
          <label className="vines-all">
            <input type="checkbox" checked={allPicked} onChange={() => setPicked(allPicked ? new Set() : new Set(rows.map(keyOf)))} /> Select all {rows.length}
          </label>
        )}
      </div>

      {(selected.length > 0 || changed.length > 0 || busy) && (
        <div className="vines-bar">
          {selected.length > 0 && (
            <div className="vines-bulk">
              <strong>{selected.length} selected</strong>
              <select value={bulk.kind} onChange={(e) => setBulk({ ...bulk, kind: e.target.value })} aria-label="How they connect">
                <option value="">Kind: leave as is</option>
                {kinds.map((k) => (
                  <option key={k}>{k}</option>
                ))}
              </select>
              <input value={bulk.why} onChange={(e) => setBulk({ ...bulk, why: e.target.value })} placeholder="Why (blank leaves as is)" />
              <input value={bulk.effects} onChange={(e) => setBulk({ ...bulk, effects: e.target.value })} placeholder="Downstream effects (blank leaves as is)" />
              <button className="small" disabled={!!busy || !(bulk.kind || bulk.why || bulk.effects)} onClick={applyBulk}>
                Fill in
              </button>
              <button className="ghost small" disabled={!!busy} onClick={() => void draft(selected)} title="The Gardener reads each pair and fills in what's blank, for you to check">
                🌿 Draft the blanks
              </button>
              {tab === "suggested" && (
                <button className="small" disabled={!!busy} onClick={() => void connect(selected)}>
                  Connect {selected.length}
                </button>
              )}
              <button className="ghost small compost" disabled={!!busy} onClick={() => cut(selected)}>
                {tab === "vines" ? "✂️ Cut" : "Not related"}
              </button>
            </div>
          )}
          {busy && busy !== "save" && <span className="muted">{busy}</span>}
          {changed.length > 0 && (
            <div className="vines-unsaved">
              <span>{s(changed.length, "unsaved change")}</span>
              <button className="small" disabled={!!busy} onClick={() => void save(changed.map((r) => connection(r, { ...valueOf(r), kind: valueOf(r).kind || "related" })), `Saved ${s(changed.length, "vine")}. 🪢`, changed)}>
                Save
              </button>
              <button className="ghost small" disabled={!!busy} onClick={() => setEdits({})}>
                Undo
              </button>
            </div>
          )}
        </div>
      )}

      {rows.length === 0 && <p className="muted">{query || kind ? "None match." : tab === "vines" ? "No vines yet. Connect notes from a note's side panel, with [[ ]] in the text, or from “Should these connect?”." : "Nothing looks missing."}</p>}
      <ul className="vines-list">
        {rows.slice(0, shown).map((r) => {
          const k = keyOf(r);
          const v = valueOf(r);
          const [from, to] = v.flip ? [r.b, r.a] : [r.a, r.b];
          return (
            <li key={k} className={`${picked.has(k) ? "picked" : ""} ${edits[k] ? "edited" : ""}`}>
              <input
                type="checkbox"
                checked={picked.has(k)}
                aria-label={`Select ${r.a.title} and ${r.b.title}`}
                onChange={() =>
                  setPicked((p) => {
                    const n = new Set(p);
                    if (!n.delete(k)) n.add(k);
                    return n;
                  })
                }
              />
              <div className="vines-main">
                <div className="vines-ends">
                  {end(from)}
                  <span className="vines-kind">
                    <select value={v.kind} onChange={(e) => edit(r, { kind: e.target.value })} aria-label="How they connect">
                      <option value="">{r.source === "link" ? "links to" : "connected to"}</option>
                      {[...new Set([...kinds, v.kind].filter(Boolean))].map((x) => (
                        <option key={x}>{x}</option>
                      ))}
                    </select>
                    <button className="link-button" title="Swap direction" aria-label="Swap direction" onClick={() => edit(r, { flip: !v.flip })}>
                      ⇄
                    </button>
                  </span>
                  {end(to)}
                </div>
                {r.because.length > 0 && <div className="muted small-text">{r.because.join(" · ")}</div>}
                <div className="vines-words">
                  <input value={v.why} onChange={(e) => edit(r, { why: e.target.value })} placeholder="Why they connect" aria-label="Why they connect" />
                  <input value={v.effects} onChange={(e) => edit(r, { effects: e.target.value })} placeholder="If one changes, what happens to the other?" aria-label="Downstream effects" />
                </div>
              </div>
              {tab === "suggested" && (
                <span className="row-actions">
                  <button className="small" disabled={!!busy} onClick={() => void connect([r])}>
                    Connect
                  </button>
                  <button className="ghost small" disabled={!!busy} onClick={() => cut([r])}>
                    No
                  </button>
                </span>
              )}
            </li>
          );
        })}
      </ul>
      {rows.length > shown && (
        <button className="ghost" onClick={() => setShown(shown + PAGE)}>
          Show {Math.min(PAGE, rows.length - shown)} more of {rows.length - shown}
        </button>
      )}
    </div>
  );
}
