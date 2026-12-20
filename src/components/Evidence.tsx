// Each claim the Gardener wrote, beside the words of the note it came from,
// so a wrong detail can be caught before it's passed on.

import { useEffect, useState } from "react";
import { api } from "../lib/api";
import type { Evidence as Check } from "../lib/types";

export function Evidence({ conversation, turn, seedId, onOpen, refreshKey }: { conversation?: string; turn?: number; seedId?: string; onOpen: (id: string) => void; refreshKey?: unknown }) {
  const [checks, setChecks] = useState<Check[]>([]);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    api.evidence(conversation ?? null, turn ?? null, seedId ?? null).then(setChecks).catch(() => setChecks([]));
  }, [conversation, turn, seedId, refreshKey]);
  if (!checks.length) return null;
  const unsure = checks.filter((c) => !c.sure).length;
  // The ones to look at first.
  const list = [...checks].sort((a, b) => Number(a.sure) - Number(b.sure));
  return (
    <div className="evidence">
      <button className={`link-button small-text ${unsure ? "unsure" : "muted"}`} aria-expanded={open} onClick={() => setOpen(!open)}>
        {open ? "▾" : "▸"} {unsure ? `${unsure} of ${checks.length} ${checks.length === 1 ? "point" : "points"} not clearly in your notes: compare` : `Compare with what you wrote (${checks.length} ${checks.length === 1 ? "point" : "points"})`}
      </button>
      {open && (
        <ul>
          {list.map((c, i) => (
            <li key={i} className={c.sure ? "" : "unsure"}>
              <div>{c.claim}</div>
              <div className="muted small-text">
                {c.quote ? <>You wrote: “{c.quote}” </> : "Nothing in the note says this directly. "}
                <button className="link-button small-text" onClick={() => onOpen(c.id)}>
                  {c.title || "Untitled"}
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
