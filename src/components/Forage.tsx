// ⌘P: search every seed by text.

import { useEffect, useState } from "react";
import { api } from "../lib/api";
import type { SearchHit } from "../lib/types";

export function Forage({ onOpen, onClose }: { onOpen: (id: string) => void; onClose: () => void }) {
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [selected, setSelected] = useState(0);

  useEffect(() => {
    const q = query.trim();
    if (!q) {
      setHits([]);
      return;
    }
    const t = window.setTimeout(() => {
      api.forage(q).then((h) => {
        setHits(h);
        setSelected(0);
      });
    }, 120);
    return () => window.clearTimeout(t);
  }, [query]);

  const choose = (hit?: SearchHit) => {
    if (!hit) return;
    onOpen(hit.id);
    onClose();
  };

  return (
    <div className="overlay" onMouseDown={onClose}>
      <div className="palette" onMouseDown={(e) => e.stopPropagation()}>
        <input
          autoFocus
          placeholder="Forage through your garden…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape") onClose();
            if (e.key === "ArrowDown") setSelected((s) => Math.min(s + 1, hits.length - 1));
            if (e.key === "ArrowUp") setSelected((s) => Math.max(s - 1, 0));
            if (e.key === "Enter") choose(hits[selected]);
          }}
        />
        <div className="palette-results">
          {hits.map((h, i) => (
            <button
              key={h.id}
              className={`palette-hit ${i === selected ? "selected" : ""}`}
              onMouseEnter={() => setSelected(i)}
              onClick={() => choose(h)}
            >
              <div>
                <strong>{h.title || "Untitled seed"}</strong>
                {h.bed && <span className="muted small-text"> · #{h.bed}</span>}
              </div>
              {/* Snippets come from SQLite FTS with only <b> highlighting. */}
              <div className="muted snippet" dangerouslySetInnerHTML={{ __html: sanitizeSnippet(h.snippet) }} />
            </button>
          ))}
          {query && hits.length === 0 && <div className="muted palette-empty">Nothing found.</div>}
        </div>
      </div>
    </div>
  );
}

/** Escape everything, then allow back only the <b> tags used for highlighting. */
function sanitizeSnippet(s: string) {
  const escaped = s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  return escaped.replace(/&lt;(\/?)b&gt;/g, "<$1b>");
}
