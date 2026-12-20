// Hand someone a copy of your notes: readable ones as plain files, private ones
// locked with a key made for that copy. And open a copy someone gave you.

import { useEffect, useState } from "react";
import { api } from "../lib/api";
import type { GardenTree, SharedCopy, SharePlan } from "../lib/types";
import { EVERYTHING, ScopePick } from "./ScopePick";

const notes = (n: number) => `${n} ${n === 1 ? "note" : "notes"}`;

export function ShareNotes() {
  const [tree, setTree] = useState<GardenTree | null>(null);
  const [what, setWhat] = useState(EVERYTHING);
  const [plan, setPlan] = useState<SharePlan | null>(null);
  const [priv, setPriv] = useState(false);
  const [anyway, setAnyway] = useState<Set<string>>(new Set());
  const [into, setInto] = useState("~/Desktop");
  const [made, setMade] = useState<SharedCopy | null>(null);
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [round, setRound] = useState(0);

  useEffect(() => {
    api.gardenTree().then(setTree).catch(() => undefined);
  }, []);
  useEffect(() => {
    let on = true;
    setPlan(null);
    api
      .sharePlan(what.scope)
      .then((p) => on && setPlan(p))
      .catch((e) => on && setError(String(e)));
    return () => {
      on = false;
    };
  }, [what, round]);

  const left = (plan?.sensitive ?? []).filter((s) => !anyway.has(s.id)).map((s) => s.id);
  const readable = (plan?.open.length ?? 0) - left.length;
  const locked = priv ? (plan?.private.length ?? 0) : 0;

  const make = async () => {
    setBusy(true);
    setError("");
    try {
      setMade(await api.shareNotes(what.scope, priv, left, into.trim()));
      setCopied(false);
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="share-notes">
      <h3>Share a copy of your notes</h3>
      <small className="muted">
        Makes a folder you can send. Private notes are left out, or locked with a key you send separately. What you keep about people, and your
        conversations with the Gardener, never go in.
      </small>
      {made ? (
        <div className="card recovery-key">
          <strong>
            {notes(made.open)} anyone can read{made.locked ? `, ${made.locked} locked` : ""}
          </strong>
          <p className="small-text">{made.path}</p>
          {made.key && (
            <>
              <code>{made.key}</code>
              <p className="muted small-text">
                Shown once. Send it a different way than the folder, like a phone call or a password manager. It opens only this copy, not your
                backup. You can't take it back: whoever has the folder and the key keeps what's in it.
              </p>
            </>
          )}
          <div className="row-actions">
            {made.key && (
              <button className="ghost small" onClick={() => void navigator.clipboard.writeText(made.key!).then(() => setCopied(true))}>
                {copied ? "Copied" : "Copy key"}
              </button>
            )}
            <button className="small" onClick={() => setMade(null)}>
              Done
            </button>
          </div>
        </div>
      ) : (
        <>
          <ScopePick tree={tree} value={what} onChange={setWhat} />
          {plan && plan.sensitive.length > 0 && (
            <div className="card">
              <strong>These look private. They're left out unless you say otherwise.</strong>
              <ul>
                {plan.sensitive.map((s) => (
                  <li key={s.id}>
                    <span>
                      {s.title} <span className="muted small-text">· {s.why}</span>
                    </span>
                    <span className="row-actions">
                      <button className="ghost small" onClick={() => void api.setPrivate(s.id, true).then(() => setRound((r) => r + 1), (e) => setError(String(e)))}>
                        🔒 Make private
                      </button>
                      <label className="check">
                        <input
                          type="checkbox"
                          checked={anyway.has(s.id)}
                          onChange={(e) => {
                            const next = new Set(anyway);
                            if (e.target.checked) next.add(s.id);
                            else next.delete(s.id);
                            setAnyway(next);
                          }}
                        />
                        <span>Share it</span>
                      </label>
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {plan && plan.private.length > 0 && (
            <label className="check">
              <input type="checkbox" checked={priv} onChange={(e) => setPriv(e.target.checked)} />
              <span>
                Include {notes(plan.private.length)} that {plan.private.length === 1 ? "is" : "are"} private (1:1s too), locked with a key
              </span>
            </label>
          )}
          <div className="row">
            <input value={into} onChange={(e) => setInto(e.target.value)} aria-label="Folder to make the copy in" style={{ flex: 1 }} />
            <button onClick={() => void make()} disabled={busy || !plan || readable + locked === 0 || !into.trim()}>
              {busy ? "Making…" : "Make the copy"}
            </button>
          </div>
          {plan && (
            <small className="muted">
              {notes(readable)} anyone can read{locked ? `, ${locked} locked` : ""}.
            </small>
          )}
        </>
      )}
      {error && <div className="status-line warn">● {error}</div>}
      <OpenShared />
    </div>
  );
}

function OpenShared() {
  const [from, setFrom] = useState("");
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<{ ok: boolean; text: string } | null>(null);
  const open = async () => {
    setBusy(true);
    setSaid(null);
    try {
      const r = await api.openShared(from.trim(), key.trim() || null);
      const parts = [`Added ${notes(r.added)} to Unsorted`, r.already && `${r.already} already here`, r.locked && `${r.locked} locked ${r.locked === 1 ? "file" : "files"}: add the key to open them`].filter(Boolean);
      setSaid({ ok: true, text: parts.join(" · ") });
      if (!r.locked) setKey("");
    } catch (e) {
      setSaid({ ok: false, text: String(e) });
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <h3>Open notes someone shared</h3>
      <div className="row">
        <input value={from} onChange={(e) => setFrom(e.target.value)} placeholder="~/Downloads/Bloom notes 2026-12-20  or  https://github.com/them/notes.git" aria-label="Folder or repository of shared notes" style={{ flex: 2 }} />
        <input value={key} onChange={(e) => setKey(e.target.value)} placeholder="Key, if you have it" aria-label="Key for the locked notes" style={{ flex: 1 }} />
        <button onClick={() => void open()} disabled={busy || !from.trim()}>
          {busy ? "Opening…" : "Open"}
        </button>
      </div>
      {said && <div className={`status-line ${said.ok ? "ok" : "warn"}`}>● {said.text}</div>}
    </>
  );
}
