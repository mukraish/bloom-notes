// 🗣 Talking points for a team's regular meetings: standup, planning, review,
// retro, refinement. Written from your notes and to-dos, never from 1:1s.

import { useState } from "react";
import { api } from "../lib/api";
import { CEREMONIES } from "../lib/agile";
import { displayHtml } from "../lib/display";
import type { GardenTree, ToolResult } from "../lib/types";
import { richClick } from "./Rich";
import { EVERYTHING, ScopePick } from "./ScopePick";

export function TalkingPointsView({ tree, onOpenSeed, notify }: { tree: GardenTree | null; onOpenSeed: (id: string) => void; notify: (m: string) => void }) {
  const [about, setAbout] = useState(EVERYTHING);
  const [busy, setBusy] = useState<string | null>(null);
  const [result, setResult] = useState<ToolResult | null>(null);

  const write = async (key: string) => {
    setBusy(key);
    setResult(null);
    try {
      setResult(await api.talkingPoints(key, about.scope));
    } catch (e) {
      notify(String(e));
    } finally {
      setBusy(null);
    }
  };
  const keep = async () => {
    if (!result) return;
    const seed = await api.createSeed(false);
    await api.saveSeed({ ...seed, title: result.title, title_from: "you", body: result.markdown });
    onOpenSeed(seed.id);
  };

  return (
    <div className="page talking-points">
      <div className="page-head">
        <div>
          <h1>🗣 Talking points</h1>
          <p className="muted">What to bring to a team meeting, from your notes, to-dos and thorns. Nothing from your 1:1s is ever used.</p>
        </div>
        <ScopePick tree={tree} value={about} onChange={setAbout} />
      </div>
      <div className="report-grid">
        {CEREMONIES.map((c) => (
          <button key={c.key} className="report-card" disabled={busy !== null} onClick={() => void write(c.key)}>
            <div className="report-icon">{busy === c.key ? "⏳" : c.icon}</div>
            <strong>{c.name}</strong>
            <span className="muted small-text">{c.blurb}</span>
          </button>
        ))}
      </div>
      {busy && <div className="scratch-thinking">🌿 The Gardener is reading your recent notes…</div>}
      {result && (
        <section className="tool-result">
          <div className="tool-result-head">
            <strong>{result.title}</strong>
            {result.insertable && (
              <span className="row-actions">
                <button className="small" onClick={() => void keep()}>
                  Make it a note
                </button>
                <button
                  className="ghost small"
                  onClick={async () => {
                    await navigator.clipboard.writeText(result.markdown);
                    notify("Copied.");
                  }}
                >
                  Copy
                </button>
              </span>
            )}
          </div>
          <div className="tool-result-body rich" onClick={richClick} dangerouslySetInnerHTML={{ __html: displayHtml(result.markdown) }} />
        </section>
      )}
    </div>
  );
}
