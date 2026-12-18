// A root between two plants: what the two notes share, and what you say about
// why they're connected (a kind like "depends on", and a sentence). Saved in
// the garden's _connections.toml, so it's there for search, assistants and you.

import { useEffect, useState } from "react";
import { api } from "../lib/api";
import type { ConnectionInfo } from "../lib/types";

interface Props {
  a: string;
  b: string;
  onClose: () => void;
  onOpen: (id: string) => void;
  onSaved: () => void;
  notify: (msg: string) => void;
}

export function ConnectionCard({ a, b, onClose, onOpen, onSaved, notify }: Props) {
  const [info, setInfo] = useState<ConnectionInfo | null>(null);
  const [kind, setKind] = useState("");
  const [why, setWhy] = useState("");
  const [effects, setEffects] = useState("");
  const [flip, setFlip] = useState(false);

  useEffect(() => {
    api
      .connectionInfo(a, b)
      .then((i) => {
        setInfo(i);
        setKind(i.saved?.kind ?? "");
        setWhy(i.saved?.why ?? "");
        setEffects(i.saved?.effects ?? "");
        setFlip(Boolean(i.saved && i.saved.a === b));
      })
      .catch((e) => notify(String(e)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [a, b]);

  if (!info) return null;
  const [from, to] = flip ? [info.b, info.a] : [info.a, info.b];
  const manual = info.saved?.manual ?? info.score == null;

  const save = async (hidden = false) => {
    try {
      await api.saveConnection({ a: from.id, b: to.id, kind, why, effects, manual, hidden });
      notify(hidden ? "Root cut: they won't show as connected." : "Saved why they're connected. 🪢");
      onSaved();
      onClose();
    } catch (e) {
      notify(String(e));
    }
  };

  return (
    <div className="plant-card connection-card">
      <div className="plant-card-head">
        <div className="plant-card-icon">🪢</div>
        <div className="plant-card-heading">
          <h3 className="plant-card-title">How these connect</h3>
          <p className="muted small-text">{manual ? "You connected these." : "The Gardener found these related."}</p>
        </div>
        <button className="ghost small close" onClick={onClose} aria-label="Close">
          ✕
        </button>
      </div>

      <div className="connection-ends">
        <button className="root-chip" onClick={() => onOpen(from.id)}>
          {from.title || "Untitled seed"}
        </button>
        <span className="connection-kind">{kind || "related to"} →</span>
        <button className="root-chip" onClick={() => onOpen(to.id)}>
          {to.title || "Untitled seed"}
        </button>
        <button className="link-button small-text" onClick={() => setFlip(!flip)} title="Swap direction">
          ⇄
        </button>
      </div>

      {info.shared.length > 0 && (
        <div className="plant-section">
          <div className="plant-section-label">What they share</div>
          <ul className="connection-shared">
            {info.shared.map((s) => (
              <li key={s}>{s}</li>
            ))}
          </ul>
        </div>
      )}

      <div className="plant-section">
        <div className="plant-section-label">Why they're connected</div>
        <div className="connection-kinds">
          {info.kinds.map((k) => (
            <button key={k} className={`chip-button ${kind === k ? "on" : ""}`} onClick={() => setKind(kind === k ? "" : k)}>
              {k}
            </button>
          ))}
        </div>
        <input className="connection-kind-input" value={kind} onChange={(e) => setKind(e.target.value)} placeholder="Or your own: “budget for”, “replaces”…" />
        <textarea className="connection-why" value={why} onChange={(e) => setWhy(e.target.value)} placeholder="In a sentence: e.g. the cutover can't start until the token service moves." rows={3} />
        <div className="plant-section-label">Downstream effects</div>
        <textarea className="connection-why" value={effects} onChange={(e) => setEffects(e.target.value)} placeholder="If one changes or slips, what happens to the other?" rows={2} />
      </div>

      <div className="plant-card-actions">
        <button className="small" onClick={() => save(false)}>
          Save
        </button>
        <button className="small compost" onClick={() => save(true)} title="They aren't really connected">
          ✂️ Cut this root
        </button>
      </div>
    </div>
  );
}
