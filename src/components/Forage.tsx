// ⌘⇧F: search every seed by text. "@Sam" finds every Sam you've written
// about; "#hiring" finds a theme. Filters mix with words: "cutover @sam
// is:open in:migration". Ask a question and the Gardener answers from your
// notes, citing them.

import { useEffect, useState } from "react";
import { api } from "../lib/api";
import { loadRecent, remember, saveRecent } from "../lib/recent";
import type { Attention, Conversation, FarmerSummary, SearchHit, Standing, ThemeSummary } from "../lib/types";
import { renderCited } from "./Converse";
import { STANDING } from "./Focus";
import { formatDay } from "../lib/format";
import { richClick } from "./Rich";

type Row = { kind: "recent"; q: string } | { kind: "ask" } | { kind: "seed"; hit: SearchHit; similar?: boolean } | { kind: "farmer"; f: FarmerSummary } | { kind: "theme"; t: ThemeSummary };

interface Props {
  onOpen: (id: string) => void;
  onFarmer: (id: string) => void;
  onTheme: (slug: string) => void;
  onClose: () => void;
}

export function Forage({ onOpen, onFarmer, onTheme, onClose }: Props) {
  const [query, setQuery] = useState("");
  const [rows, setRows] = useState<Row[]>([]);
  const [selected, setSelected] = useState(0);
  // Asking here starts a saved conversation, to carry on in Ask.
  const [convo, setConvo] = useState<Conversation | null>(null);
  const last = convo?.turns[convo.turns.length - 1];
  const answer = last ? { answer: last.text, sources: last.sources ?? [] } : null;
  const [asking, setAsking] = useState(false);
  const [askError, setAskError] = useState("");
  const [recent, setRecent] = useState<string[]>(loadRecent);
  const [attention, setAttention] = useState<Attention | null>(null);
  useEffect(() => {
    api.attention().then(setAttention).catch(() => undefined);
  }, []);

  /** Keeps a search at the top of the history. */
  const note = (q: string) => {
    const next = remember(recent, q);
    setRecent(next);
    saveRecent(next);
  };
  const forget = (q: string) => {
    const next = recent.filter((s) => s !== q);
    setRecent(next);
    saveRecent(next);
  };

  const ask = async () => {
    const q = query.trim();
    if (!q) return;
    note(q);
    setAsking(true);
    setConvo(null);
    setAskError("");
    try {
      setConvo(await api.converse(null, { kind: "all" }, q));
    } catch (e) {
      setAskError(String(e));
    } finally {
      setAsking(false);
    }
  };

  useEffect(() => {
    const q = query.trim();
    if (!q) {
      // An empty box lists recent searches, newest first.
      // …after the notes you keep coming back to: likely the one you want.
      setRows([...(attention?.warm ?? []).slice(0, 5).map((s) => ({ kind: "seed" as const, hit: { id: s.id, title: s.title, bed: s.bed, snippet: "", updated: s.updated } })), ...recent.map((r) => ({ kind: "recent" as const, q: r }))]);
      setSelected(0);
      return;
    }
    let stale = false;
    const t = window.setTimeout(async () => {
      const out: Row[] = [];
      const words = q.split(/\s+/);
      const filtered = words.length > 1 && words.some((w) => /^(@|#|in:|is:)./i.test(w));
      if (words.length >= 3 || q.endsWith("?")) out.push({ kind: "ask" });
      if (filtered || /^(in|is):/i.test(q)) {
        const hits = await api.forage(q).catch(() => []);
        out.push(...hits.map((hit) => ({ kind: "seed" as const, hit })));
      } else if (q.startsWith("#")) {
        const slug = q.slice(1).toLowerCase();
        const themes = await api.themes().catch(() => []);
        out.push(...themes.filter((t) => t.slug.includes(slug)).slice(0, 8).map((t) => ({ kind: "theme" as const, t })));
      } else {
        const name = q.replace(/^@/, "");
        if (name.length >= 2 || q.startsWith("@")) {
          const people = await api.findFarmers(name).catch(() => []);
          out.push(...people.slice(0, q.startsWith("@") ? 8 : 3).map((f) => ({ kind: "farmer" as const, f })));
        }
        {
          const hits = await api.forage(q).catch(() => []);
          out.push(...hits.map((hit) => ({ kind: "seed" as const, hit })));
        }
      }
      if (stale) return;
      // A note that matches comes before asking, unless you asked a question.
      const asks = q.endsWith("?") || !out.some((r) => r.kind === "seed");
      const rows = asks ? out : [...out.filter((r) => r.kind !== "ask"), ...out.filter((r) => r.kind === "ask")];
      setRows(rows);
      setSelected(0);
      // Then the same thing said in other words, added below so nothing moves.
      if (q.length < 4 || filtered || /^(@|#|in:|is:)/i.test(q)) return;
      const also = await api.forageMeaning(q).catch(() => []);
      if (stale) return;
      const have = new Set(rows.flatMap((r) => (r.kind === "seed" ? [r.hit.id] : [])));
      const fresh = also.filter((h) => !have.has(h.id));
      if (fresh.length) setRows([...rows, ...fresh.map((hit) => ({ kind: "seed" as const, hit, similar: true }))]);
    }, 120);
    return () => {
      stale = true;
      window.clearTimeout(t);
    };
  }, [query, recent, attention]); // eslint-disable-line react-hooks/exhaustive-deps

  const choose = (row?: Row) => {
    if (!row) return;
    if (row.kind === "recent") return setQuery(row.q);
    if (row.kind === "ask") return void ask();
    note(query);
    if (row.kind === "seed") onOpen(row.hit.id);
    else if (row.kind === "farmer") onFarmer(row.f.farmer.id);
    else onTheme(row.t.slug);
    onClose();
  };
  const hits = rows;

  return (
    <div className="overlay" onMouseDown={onClose}>
      <div className="palette" onMouseDown={(e) => e.stopPropagation()}>
        <input
          autoFocus
          placeholder="Search… or ask a question  ·  @sam  #hiring  in:topic  is:open  is:high  is:thorn"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape") onClose();
            if (e.key === "ArrowDown") setSelected((s) => Math.min(s + 1, hits.length - 1));
            if (e.key === "ArrowUp") setSelected((s) => Math.max(s - 1, 0));
            if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) ask();
            else if (e.key === "Enter") choose(hits[selected]);
          }}
        />
        {(asking || answer || askError) && (
          <div className="ask-answer">
            {asking && <div className="scratch-thinking">🌿 The Gardener is reading your notes…</div>}
            {askError && <div className="muted">{askError}</div>}
            {answer && (
              <>
                <div
                  className="ask-text rich"
                  onClick={(e) => {
                    const n = (e.target as HTMLElement).closest<HTMLElement>("[data-cite]")?.dataset.cite;
                    const src = n ? answer.sources[Number(n) - 1] : undefined;
                    if (src) (onOpen(src.id), onClose());
                    else {
                      // A person, theme or [[link]] in the answer goes there.
                      richClick(e);
                      if (e.defaultPrevented) onClose();
                    }
                  }}
                  dangerouslySetInnerHTML={{ __html: renderCited(answer.answer, answer.sources.length) }}
                />
                <button
                  className="link-button small-text ask-continue"
                  onClick={() => {
                    window.dispatchEvent(new CustomEvent("bloom:navigate", { detail: { kind: "ask", id: convo!.id } }));
                    onClose();
                  }}
                >
                  Continue this conversation →
                </button>
                {answer.sources.length > 0 && (
                  <div className="ask-sources">
                    {answer.sources.map((s, i) => (
                      <button key={s.id} className="chip-button" onClick={() => (onOpen(s.id), onClose())}>
                        [{i + 1}] {s.title || "Untitled"}
                      </button>
                    ))}
                  </div>
                )}
              </>
            )}
          </div>
        )}
        <div className="palette-results">
          {!query.trim() && rows[0]?.kind === "seed" && <div className="palette-section">You keep coming back to</div>}
          {rows[0]?.kind === "recent" && !answer && !asking && (
            <div className="palette-section">
              <span>Recent</span>
              <button className="link-button" onClick={() => (setRecent([]), saveRecent([]))}>
                Clear
              </button>
            </div>
          )}
          {rows.map((r, i) => (
            <button
              key={r.kind === "recent" ? `r:${r.q}` : r.kind === "ask" ? "ask" : r.kind === "seed" ? r.hit.id : r.kind === "farmer" ? `f:${r.f.farmer.id}` : `t:${r.t.slug}`}
              className={`palette-hit ${i === selected ? "selected" : ""}`}
              onMouseEnter={() => setSelected(i)}
              onClick={() => choose(r)}
            >
              {r.kind === "recent" ? (
                <div className="recent-row">
                  <span>
                    <span className="muted">{r.q.endsWith("?") || r.q.split(/\s+/).length >= 3 ? "🌿" : "🕘"}</span> {r.q}
                  </span>
                  <span
                    className="recent-forget"
                    role="button"
                    title="Remove from history"
                    onClick={(e) => {
                      e.stopPropagation();
                      forget(r.q);
                    }}
                  >
                    ×
                  </span>
                </div>
              ) : r.kind === "ask" ? (
                <div>
                  <strong>🌿 Ask the Gardener</strong>
                  <span className="muted small-text"> · answers from your notes, with sources (⌘↵)</span>
                </div>
              ) : r.kind === "seed" ? (
                <>
                  <div>
                    <strong>{r.hit.title || "Untitled"}</strong>
                    <span className="muted small-text">
                      {r.hit.bed ? ` · ${attention?.topics.find((t) => t.key.endsWith(`/${r.hit.bed}`))?.title ?? r.hit.bed}` : ""}
                      {r.hit.updated ? ` · ${formatDay(r.hit.updated)}` : ""}
                      {r.similar ? " · similar meaning" : ""}
                    </span>
                    <StandingPill standing={attention?.notes[r.hit.id]?.standing} />
                  </div>
                  {/* Snippets come from SQLite FTS with only <b> highlighting. */}
                  <div className="muted snippet" dangerouslySetInnerHTML={{ __html: sanitizeSnippet(r.hit.snippet) }} />
                </>
              ) : r.kind === "farmer" ? (
                <div>
                  <strong>🧑‍🌾 {r.f.farmer.name}</strong>
                  <span className="muted small-text">
                    {" "}
                    · {r.f.notes} {r.f.notes === 1 ? "note" : "notes"}
                    {r.f.farmer.role ? ` · ${r.f.farmer.role}` : ""}
                    {(r.f.farmer.aliases ?? []).length ? ` · aka ${(r.f.farmer.aliases ?? []).join(", ")}` : ""}
                  </span>
                </div>
              ) : (
                <div>
                  <strong>🏷️ #{r.t.slug}</strong>
                  <span className="muted small-text"> · {r.t.count} notes</span>
                </div>
              )}
            </button>
          ))}
          {query && hits.length === 0 && <div className="muted palette-empty">Nothing found.</div>}
        </div>
      </div>
    </div>
  );
}

function StandingPill({ standing }: { standing?: Standing }) {
  if (!standing || standing === "open") return null;
  return <span className={`standing-pill ${standing}`}>{`${STANDING[standing].icon} ${STANDING[standing].label}`}</span>;
}

/** Escape everything, then allow back only the <b> tags used for highlighting. */
function sanitizeSnippet(s: string) {
  const escaped = s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  return escaped.replace(/&lt;(\/?)b&gt;/g, "<$1b>");
}
