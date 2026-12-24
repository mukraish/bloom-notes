// 💡 Ideas: things you could do next, drawn from your notes. Each says why, a
// first step and where it came from. Keep it, plant it as a note, or say no;
// a no is remembered, so it doesn't come back.

import { useEffect, useState } from "react";
import { api } from "../lib/api";
import type { GardenTree, Idea, IdeaKind } from "../lib/types";
import { EVERYTHING, ScopePick } from "./ScopePick";

const KINDS: Record<IdeaKind, { icon: string; name: string; many: string }> = {
  idea: { icon: "💡", name: "Idea", many: "Ideas" },
  change: { icon: "🔧", name: "Change", many: "Changes" },
  product: { icon: "📦", name: "Product", many: "Products" },
  practice: { icon: "🏅", name: "Best practice", many: "Best practices" },
  ahead: { icon: "🔭", name: "Looking ahead", many: "Looking ahead" },
};
const ORDER = Object.keys(KINDS) as IdeaKind[];

export function IdeasView({ tree, onOpenSeed, onChanged, notify }: { tree: GardenTree | null; onOpenSeed: (id: string) => void; onChanged: () => void; notify: (m: string) => void }) {
  const [ideas, setIdeas] = useState<Idea[] | null>(null);
  const [kind, setKind] = useState<IdeaKind | "all">("all");
  const [about, setAbout] = useState(EVERYTHING);
  const [hint, setHint] = useState("");
  const [thinking, setThinking] = useState(false);
  const load = () => api.ideas().then(setIdeas).catch((e) => notify(String(e)));
  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const think = async () => {
    setThinking(true);
    try {
      const n = await api.thinkOfIdeas(kind, about.scope, about.label, hint);
      notify(n ? `${n} new ${n === 1 ? "idea" : "ideas"}.` : "Nothing new that your notes would back up. Try another kind, or say what it's about.");
      await load();
    } catch (e) {
      notify(String(e));
    } finally {
      setThinking(false);
    }
  };
  const decide = async (i: Idea, state: Idea["state"]) => {
    await api.decideIdea(i.id, state).catch((e) => notify(String(e)));
    await load();
  };
  const plant = async (i: Idea) => {
    try {
      const s = await api.plantIdea(i.id);
      onChanged();
      onOpenSeed(s.id);
    } catch (e) {
      notify(String(e));
    }
  };

  const shown = (ideas ?? []).filter((i) => kind === "all" || i.kind === kind);
  const card = (i: Idea) => (
    <article key={i.id} className={`idea-card ${i.state === "kept" ? "kept" : "undecided"}`}>
      <span className="idea-top">
        <span className="idea-kind">
          {KINDS[i.kind]?.icon} {KINDS[i.kind]?.name}
        </span>
        {i.state === "kept" ? (
          <span className="idea-badge kept">{i.seed_id ? "🌱 Planted" : "⭐ Kept"}</span>
        ) : (
          <span className="idea-badge new">New</span>
        )}
      </span>
      <strong className="idea-title">{i.title}</strong>
      <p>{i.why}</p>
      {i.step && (
        <p>
          <span className="muted">First step:</span> {i.step}
        </p>
      )}
      {i.sources.length > 0 && (
        <p className="small-text muted">
          From{" "}
          {i.sources.map((s, n) => (
            <span key={s.id}>
              {n > 0 && ", "}
              <button className="link-button" onClick={() => onOpenSeed(s.id)}>
                {s.title || "Untitled"}
              </button>
            </span>
          ))}
        </p>
      )}
      <span className="row-actions">
        {i.seed_id ? (
          <button className="small" onClick={() => onOpenSeed(i.seed_id!)}>
            Open its note
          </button>
        ) : (
          <button className="small" title="A note of its own, with the first step as a to-do" onClick={() => void plant(i)}>
            🌱 Plant it
          </button>
        )}
        {i.state === "new" && (
          <button className="ghost small" title="Hold on to it: it moves to Kept" onClick={() => void decide(i, "kept")}>
            ⭐ Keep
          </button>
        )}
        <button className="ghost small" title={i.state === "new" ? "Not for you: it won't be suggested again" : "Take it off your kept ideas"} onClick={() => void decide(i, "dismissed")}>
          {i.state === "new" ? "✕ No" : "Remove"}
        </button>
      </span>
    </article>
  );
  const fresh = shown.filter((i) => i.state === "new");
  const kept = shown.filter((i) => i.state === "kept");
  const refused = shown.filter((i) => i.state === "dismissed");

  return (
    <div className="page ideas">
      <div className="page-head">
        <div>
          <h1>💡 Ideas</h1>
          <p className="muted">Things you could do next, from what your notes say. A no is remembered, so it doesn't come back.</p>
        </div>
      </div>
      <section className="insight-card">
        <div className="segmented idea-kinds" role="radiogroup" aria-label="Kind of idea">
          {(["all", ...ORDER] as const).map((k) => (
            <button key={k} role="radio" aria-checked={kind === k} className={kind === k ? "on" : ""} onClick={() => setKind(k)}>
              {k === "all" ? "Everything" : `${KINDS[k].icon} ${KINDS[k].many}`}
            </button>
          ))}
        </div>
        <form
          className="idea-ask"
          onSubmit={(e) => {
            e.preventDefault();
            void think();
          }}
        >
          <ScopePick tree={tree} value={about} onChange={setAbout} />
          <input value={hint} onChange={(e) => setHint(e.target.value)} placeholder="Anything in particular? (optional) e.g. cutting on-call load" />
          <button type="submit" disabled={thinking}>
            {thinking ? "Thinking…" : "Think of some"}
          </button>
        </form>
        {thinking && <div className="scratch-thinking">🌿 The Gardener is reading your notes. This can take a minute.</div>}
      </section>
      {ideas && shown.length === 0 && !thinking && <p className="muted">None yet. Pick a kind and ask the Gardener to think of some.</p>}
      {fresh.length > 0 && (
        <section className="idea-group undecided">
          <div className="idea-group-head">
            <h2>🆕 To decide · {fresh.length}</h2>
            <span className="muted small-text">New ideas from your notes. Keep the ones worth holding on to, say no to the rest.</span>
          </div>
          <div className="idea-grid">{fresh.map(card)}</div>
        </section>
      )}
      {kept.length > 0 && (
        <section className="idea-group kept">
          <div className="idea-group-head">
            <h2>⭐ Kept · {kept.length}</h2>
            <span className="muted small-text">Ideas you chose to keep. Plant one to make it a note with its first step as a to-do.</span>
          </div>
          <div className="idea-grid">{kept.map(card)}</div>
        </section>
      )}
      {refused.length > 0 && (
        <details className="idea-group refused">
          <summary className="idea-group-head">
            <h2>👎 Said no · {refused.length}</h2>
            <span className="muted small-text">The Gardener won't suggest these again, or the same thing in other words.</span>
          </summary>
          <ul className="idea-refused">
            {refused.map((i) => (
              <li key={i.id}>
                <span>
                  {KINDS[i.kind]?.icon} {i.title}
                </span>
                <span className="row-actions">
                  <button className="link-button small-text" title="Move it back to To decide" onClick={() => void decide(i, "new")}>
                    Reconsider
                  </button>
                  <button className="link-button small-text" title="Keep it after all" onClick={() => void decide(i, "kept")}>
                    Keep it
                  </button>
                </span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
