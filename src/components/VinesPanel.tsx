// A note's vines, in the side panel. Vines are connections you make (or a
// [[link]] in either note): you can name them ("depends on"), explain them or
// cut them. Below them, notes the Gardener thinks *might* be related, each
// with what they share: make one a vine, or say it isn't related. Guesses are
// never written into the note.

import { useEffect, useMemo, useState } from "react";
import { api } from "../lib/api";
import type { TitleEntry, VineLink } from "../lib/types";

const KINDS = ["related", "depends on", "blocks", "part of", "follows up", "same decision", "source for"];

export function VinesPanel({ seedId, version, onOpenSeed }: { seedId: string; version: string; onOpenSeed: (id: string) => void }) {
  const [links, setLinks] = useState<VineLink[] | null>(null);
  const [adding, setAdding] = useState(false);
  const [query, setQuery] = useState("");
  const [titles, setTitles] = useState<TitleEntry[]>([]);
  const [error, setError] = useState("");
  const load = () =>
    api
      .vines(seedId)
      .then(setLinks)
      .catch(() => setLinks([]));
  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seedId, version]);
  useEffect(() => {
    if (adding && !titles.length) api.noteTitles().then(setTitles).catch(() => {});
  }, [adding, titles.length]);

  const save = async (other: string, change: { kind?: string; manual: boolean; hidden: boolean }) => {
    setError("");
    try {
      // Changing the kind keeps the reason and effects you wrote, and which way it points.
      const { saved } = await api.connectionInfo(seedId, other);
      const was = saved && !saved.hidden ? saved : { a: seedId, b: other, why: "", effects: "" };
      await api.saveConnection({ a: was.a, b: was.b, kind: change.kind ?? "", why: was.why, effects: was.effects ?? "", manual: change.manual, hidden: change.hidden });
      await load();
    } catch (e) {
      setError(String(e));
    }
  };

  const vines = (links ?? []).filter((l) => l.hard);
  const maybe = (links ?? []).filter((l) => !l.hard);
  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    const have = new Set([seedId, ...vines.map((v) => v.id)]);
    return titles.filter((t) => !have.has(t.id) && t.title.toLowerCase().includes(q)).slice(0, 6);
  }, [query, titles, seedId, vines]);

  return (
    <>
      <section className="vines-panel">
        <h3>
          <button className="link-button" title="All your links, to edit many at once" onClick={() => window.dispatchEvent(new CustomEvent("bloom:navigate", { detail: { kind: "vines" } }))}>
            Links <span className="nav-plain">links</span>
          </button>
          <button className="link-button small-text add-vine" onClick={() => setAdding(!adding)}>
            {adding ? "Done" : "＋ Add"}
          </button>
        </h3>
        {links && vines.length === 0 && !adding && <p className="muted small-text">None yet. A link is a connection you choose: add one, link a note with [[ ]], or accept a suggestion below.</p>}
        {vines.map((v) => (
          <div key={v.id} className="vine-row">
            <button className="vine" onClick={() => onOpenSeed(v.id)}>
              <span className="ellipsis">{v.title || "Untitled"}</span>
            </button>
            <div className="vine-meta">
              {v.source === "link" ? (
                <span className="muted small-text" title="Remove the [[link]] from the text to undo">🔗 {v.why[0] ?? "Linked"}</span>
              ) : (
                <>
                  <select className="vine-kind" value={v.kind.replace(/ \(from it\)$/, "")} onChange={(e) => save(v.id, { kind: e.target.value, manual: true, hidden: false })} title="How they connect">
                    <option value="">connected</option>
                    {KINDS.map((k) => (
                      <option key={k} value={k}>
                        {k}
                      </option>
                    ))}
                  </select>
                  <button className="ghost small vine-cut" onClick={() => save(v.id, { manual: false, hidden: true })} title="Remove this link">
                    ✕
                  </button>
                </>
              )}
            </div>
            {v.source === "you" && v.why[0] && <div className="muted small-text vine-why">{v.why[0]}</div>}
            {v.effects && <div className="muted small-text vine-why">↳ {v.effects}</div>}
          </div>
        ))}
        {adding && (
          <div className="vine-add">
            <input autoFocus value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Find a note to connect…" />
            {matches.map((t) => (
              <button
                key={t.id}
                className="vine vine-pick"
                onClick={async () => {
                  await save(t.id, { manual: true, hidden: false, kind: "related" });
                  setQuery("");
                }}
              >
                <span className="ellipsis">{t.title || "Untitled"}</span>
                <span className="muted small-text">{t.place}</span>
              </button>
            ))}
          </div>
        )}
        {error && <p className="error small-text">{error}</p>}
      </section>

      {maybe.length > 0 && (
        <section className="vines-maybe">
          <h3 title="The Gardener's guesses. They aren't saved in the note until you accept one.">Might be related</h3>
          {maybe.map((v) => (
            <div key={v.id} className="vine-row maybe">
              <button className="vine" onClick={() => onOpenSeed(v.id)} title={v.why.join("\n")}>
                <span className="ellipsis">{v.title || "Untitled"}</span>
              </button>
              <div className="vine-meta">
                <button className="ghost small" onClick={() => save(v.id, { manual: true, hidden: false, kind: "related" })} title="Yes: make it a link">
                  🌱 Link it
                </button>
                <button className="ghost small vine-cut" onClick={() => save(v.id, { manual: false, hidden: true })} title="Not related: stop suggesting it">
                  ✕
                </button>
              </div>
              {v.why.length > 0 && <div className="muted small-text vine-why">{v.why.slice(0, 2).join(" · ")}</div>}
            </div>
          ))}
        </section>
      )}
    </>
  );
}
