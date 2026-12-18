// Reviewing a Tidy: each changed line with its words struck out and added.
// Nothing changes until you accept.

import { changedLines } from "../lib/diff";

export function TidyReview({ before, after, onAccept, onCancel }: { before: string; after: string; onAccept: () => void; onCancel: () => void }) {
  const lines = changedLines(before, after);
  return (
    <div className="tidy-review" role="dialog" aria-label="Tidy">
      <div className="tidy-head">
        <strong>✨ Tidy</strong>
        <span className="muted small-text">
          {lines.length === 0 ? "Nothing to fix." : `${lines.length} ${lines.length === 1 ? "line" : "lines"} with spelling, grammar or punctuation fixes. Nothing else changes.`}
        </span>
      </div>
      {lines.length > 0 && (
        <div className="tidy-lines">
          {lines.map((l) => (
            <div key={l.line} className="tidy-line">
              {l.pieces.map((p, i) =>
                p.op === "same" ? (
                  <span key={i}>{p.text}</span>
                ) : p.op === "add" ? (
                  <ins key={i}>{p.text}</ins>
                ) : (
                  <del key={i}>{p.text}</del>
                ),
              )}
            </div>
          ))}
        </div>
      )}
      <div className="tidy-actions">
        {lines.length > 0 && (
          <button className="small" onClick={onAccept}>
            Accept fixes
          </button>
        )}
        <button className="ghost small" onClick={onCancel}>
          {lines.length > 0 ? "Keep mine" : "Close"}
        </button>
      </div>
    </div>
  );
}
