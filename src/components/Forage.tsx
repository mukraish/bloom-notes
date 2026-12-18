// ⌘⇧F: search every seed by text. "@Sam" finds every Sam you've written
// about; "#hiring" finds a theme. Filters mix with words: "cutover @sam
// is:open in:migration". Ask a question and the Gardener answers from your
// notes, citing them.

import { useEffect, useState } from "react";
import { api } from "../lib/api";
import type { Answer, FarmerSummary, SearchHit, ThemeSummary } from "../lib/types";

type Row = { kind: "ask" } | { kind: "seed"; hit: SearchHit } | { kind: "farmer"; f: FarmerSummary } | { kind: "theme"; t: ThemeSummary };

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
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [asking, setAsking] = useState(false);
  const [askError, setAskError] = useState("");

  const ask = async () => {
    const q = query.trim();
    if (!q) return;
    setAsking(true);
    setAnswer(null);
    setAskError("");
    try {
      setAnswer(await api.askGarden(q));
    } catch (e) {
      setAskError(String(e));
    } finally {
      setAsking(false);
    }
  };

  useEffect(() => {
    const q = query.trim();
    if (!q) {
      setRows([]);
      return;
    }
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
      setRows(out);
      setSelected(0);
    }, 120);
    return () => window.clearTimeout(t);
  }, [query]);

  const choose = (row?: Row) => {
    if (!row) return;
    if (row.kind === "ask") return void ask();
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
          placeholder="Forage… or ask a question  ·  @sam  #hiring  in:bed  is:open  is:high  is:thorn"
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
                <div className="ask-text">{renderCited(answer.answer, answer.sources, (id) => (onOpen(id), onClose()))}</div>
                {answer.sources.length > 0 && (
                  <div className="ask-sources">
                    {answer.sources.map((s, i) => (
                      <button key={s.id} className="chip-button" onClick={() => (onOpen(s.id), onClose())}>
                        [{i + 1}] {s.title || "Untitled seed"}
                      </button>
                    ))}
                  </div>
                )}
              </>
            )}
          </div>
        )}
        <div className="palette-results">
          {rows.map((r, i) => (
            <button
              key={r.kind === "ask" ? "ask" : r.kind === "seed" ? r.hit.id : r.kind === "farmer" ? `f:${r.f.farmer.id}` : `t:${r.t.slug}`}
              className={`palette-hit ${i === selected ? "selected" : ""}`}
              onMouseEnter={() => setSelected(i)}
              onClick={() => choose(r)}
            >
              {r.kind === "ask" ? (
                <div>
                  <strong>🌿 Ask the Gardener</strong>
                  <span className="muted small-text"> · answers from your notes, with sources (⌘↵)</span>
                </div>
              ) : r.kind === "seed" ? (
                <>
                  <div>
                    <strong>{r.hit.title || "Untitled seed"}</strong>
                    {r.hit.bed && <span className="muted small-text"> · {r.hit.bed}</span>}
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

/** The answer's text with [1]-style citations as links to the notes. */
function renderCited(text: string, sources: { id: string }[], open: (id: string) => void) {
  return text.split(/(\[\d+\])/g).map((part, i) => {
    const n = /^\[(\d+)\]$/.exec(part);
    const src = n ? sources[Number(n[1]) - 1] : undefined;
    return src ? (
      <button key={i} className="cite" onClick={() => open(src.id)}>
        {part}
      </button>
    ) : (
      <span key={i}>{part}</span>
    );
  });
}

/** Escape everything, then allow back only the <b> tags used for highlighting. */
function sanitizeSnippet(s: string) {
  const escaped = s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  return escaped.replace(/&lt;(\/?)b&gt;/g, "<$1b>");
}
