// Recall: while you write, what your other notes already say about the people,
// themes and tickets you just mentioned. A card beside the note; nothing goes
// in unless you make it a vine.

import { useEffect, useRef, useState } from "react";
import { api } from "../lib/api";
import type { RecallCard } from "../lib/types";
import { Inline } from "./Rich";

const KEY = (id: string) => `bloom-recall-skip:${id}`;

/** The lines that are new or changed since `before`: what you just wrote. */
export function justWritten(before: string, now: string): string {
  const old = new Set(before.split("\n").map((l) => l.trim()));
  return now
    .split("\n")
    .filter((l) => l.trim() && !old.has(l.trim()))
    .join("\n");
}

export function RecallCards({ seedId, body, onOpenSeed }: { seedId: string; body: string; onOpenSeed: (id: string) => void }) {
  const [cards, setCards] = useState<RecallCard[]>([]);
  const checked = useRef(body);
  const lastAsk = useRef(0);
  const skip = () => JSON.parse(localStorage.getItem(KEY(seedId)) ?? "[]") as string[];

  useEffect(() => {
    checked.current = body;
    setCards([]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seedId]);

  // A pause in typing (4s), at most every 30s, and only if something new was written.
  useEffect(() => {
    const t = window.setTimeout(() => {
      const recent = justWritten(checked.current, body);
      if (recent.trim().length < 8 || Date.now() - lastAsk.current < 30_000) return;
      lastAsk.current = Date.now();
      checked.current = body;
      api
        .recall(seedId, recent, skip())
        .then((found) => found.length && setCards((c) => [...found, ...c.filter((x) => !found.some((f) => f.text === x.text))].slice(0, 2)))
        .catch(() => {});
    }, 4000);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [body, seedId]);

  const dismiss = (c: RecallCard) => {
    localStorage.setItem(KEY(seedId), JSON.stringify([...skip(), c.text].slice(-100)));
    setCards((cs) => cs.filter((x) => x !== c));
  };
  const link = async (c: RecallCard) => {
    await api.saveConnection({ a: seedId, b: c.seed_id, kind: "related", why: c.text, manual: true, hidden: false }).catch(() => {});
    dismiss(c);
    window.dispatchEvent(new CustomEvent("bloom:toast", { detail: `🌱 Made “${c.title}” a vine of this note.` }));
  };

  if (!cards.length) return null;
  return (
    <div className="recall-cards" aria-live="polite">
      {cards.map((c) => (
        <div key={c.seed_id + c.text} className="recall-card">
          <div className="recall-head">
            <span className="recall-icon">🧠</span>
            <button className="link-button recall-from" onClick={() => onOpenSeed(c.seed_id)} title="Open that note">
              {c.when} · {c.title}
            </button>
            <span className="muted small-text">about {c.about}</span>
          </div>
          <div className="recall-text">
            <Inline text={c.text} />
          </div>
          <div className="recall-actions">
            <button className="ghost small" onClick={() => link(c)} title="Connect this note to that one">
              🌱 Link it
            </button>
            <button className="ghost small" onClick={() => dismiss(c)} title="Don't show this again here">
              Dismiss
            </button>
          </div>
        </div>
      ))}
    </div>
  );
}
