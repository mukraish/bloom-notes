// Practice: a point from a note you keep coming back to. Each point comes
// back on its own schedule: practice it and it waits longer next time; need
// more and it's back tomorrow. Shown on Today and on Cuttings.

import { useState } from "react";
import { api } from "../lib/api";
import type { PracticeAnswer, PracticeCard as Card } from "../lib/types";
import { displayHtml } from "../lib/display";
import { richClick } from "./Rich";

/** One point to practice, with the three answers. */
export function PracticeCard({ card, onAnswered, onOpen }: { card: Card; onAnswered: (a: PracticeAnswer, due: string) => void; onOpen?: (id: string) => void }) {
  const [busy, setBusy] = useState(false);
  const answer = async (a: PracticeAnswer) => {
    setBusy(true);
    try {
      onAnswered(a, await api.practiceReview(card.key, a));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="practice-card">
      <div className="practice-from">
        {onOpen ? (
          <button className="link-button" onClick={() => onOpen(card.seed_id)}>
            {card.seed_title || "Practice note"}
          </button>
        ) : (
          <span>{card.seed_title}</span>
        )}
        <span className="muted small-text">
          {" "}
          · point {card.n} of {card.of}
          {card.new ? " · new" : card.streak > 0 ? ` · practiced ${card.streak}× in a row` : ""}
        </span>
      </div>
      <div className="practice-text rich" onClick={richClick} dangerouslySetInnerHTML={{ __html: displayHtml(card.text) }} />
      <p className="muted small-text">Think of a moment today or this week to use it, or try it out loud.</p>
      <div className="row-actions">
        <button className="small" disabled={busy} onClick={() => answer("good")} title="It comes back later each time">
          ✅ Practiced it
        </button>
        <button className="ghost small" disabled={busy} onClick={() => answer("again")} title="Bring it back tomorrow">
          🔁 Need more
        </button>
        <button className="ghost small" disabled={busy} onClick={() => answer("retire")} title="You've got this one: stop reminding">
          🗄 Retire
        </button>
      </div>
    </div>
  );
}
