// 📬 From the Gardener: everything it found or suggests, in one place, so
// nothing is lost in a notification. What automations found (the Weekly
// tidy, reports, overdue to-dos), weeds to pull (empty and thin notes,
// duplicates, notes that could rest, mentions that could be links) and
// to-dos it noticed. Nothing changes until you say yes; a "no" is
// remembered, so the same suggestion doesn't come back.

import { useCallback, useEffect, useState } from "react";
import { relativeDateLabel } from "../editor/dates";
import { api } from "../lib/api";
import type { GardenerResult, Inbox, SuggestedTodo, Weed } from "../lib/types";
import type { View } from "./Sidebar";

function ago(iso: string) {
  const mins = Math.round((Date.now() - Date.parse(iso)) / 60000);
  if (mins < 60) return mins <= 1 ? "just now" : `${mins} min ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.round(hours / 24);
  return days === 1 ? "yesterday" : `${days} days ago`;
}

/** Each kind of weed: what it's called, and what saying yes does. */
const KINDS: Record<Weed["kind"], { icon: string; title: string; about: string; yes: string; no: string }> = {
  sensitive: { icon: "🔒", title: "Might be private", about: "Private notes stay out of reports, shared copies and online AI. In the backup they stay locked.", yes: "Make private", no: "It's fine" },
  empty: { icon: "🫙", title: "Empty notes", about: "Started but never written in.", yes: "Archive", no: "Keep" },
  thin: { icon: "🍃", title: "Thin notes", about: "A few words: worth keeping, or part of another note?", yes: "Archive", no: "Keep" },
  duplicate: { icon: "👯", title: "Likely duplicates", about: "Notes that say nearly the same thing. Merging moves everything into the newer one; the older goes to the archive (restorable).", yes: "Merge", no: "Not the same" },
  unlinked: { icon: "🔗", title: "Mentioned but not linked", about: "A note names another without linking it. Linking connects them.", yes: "Link", no: "Leave as text" },
  quiet: { icon: "🍂", title: "Could rest", about: "Untouched for two months, nothing left to do. Resting takes them off the farm (mulch); they stay searchable, and writing in one wakes it.", yes: "Rest", no: "Keep out" },
};
const ORDER: Weed["kind"][] = ["sensitive", "duplicate", "unlinked", "empty", "thin", "quiet"];

/** Where an automation's result opens, if it says. */
function viewFor(open: GardenerResult["open"]): View | null {
  if (!open) return null;
  if (open.kind === "seed" && open.id) return { kind: "seed", id: open.id };
  if (["morning", "wrapup", "sprouts", "practice", "review", "thorns", "insights", "garden"].includes(open.kind)) return { kind: open.kind } as View;
  return null;
}

export function FromGardener({ onNavigate, onChanged, notify }: { onNavigate: (v: View) => void; onChanged: () => void; notify: (m: string) => void }) {
  const [inbox, setInbox] = useState<Inbox | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [confirming, setConfirming] = useState<string | null>(null);

  const load = useCallback(() => {
    api
      .inbox()
      .then((i) => {
        setInbox(i);
        setError("");
      })
      .catch((e) => setError(String(e)));
  }, []);
  useEffect(load, [load]);

  /** Runs one change, then reloads everything (the garden, and this list). */
  const act = async (key: string, f: () => Promise<unknown>, done?: string) => {
    setBusy(key);
    try {
      await f();
      if (done) notify(done);
      onChanged();
    } catch (e) {
      notify(`Couldn't do that: ${e}`);
    } finally {
      setBusy(null);
      load();
    }
  };

  const yes = (w: Weed) => {
    switch (w.kind) {
      case "empty":
      case "thin":
        return api.compostSeed(w.seed_id);
      case "duplicate":
        return api.graftSeed(w.seed_id, w.other_id!);
      case "unlinked":
        return api.linkMention(w.seed_id, w.other_id!);
      case "sensitive":
        return api.setPrivate(w.seed_id, true);
      case "quiet":
        return api.mulchSeeds([w.seed_id], true);
    }
  };

  /** Says yes to several at once, after you confirm. One failing doesn't stop the rest. */
  const applyMany = async (todos: SuggestedTodo[], weeds: Weed[]) => {
    setConfirming(null);
    setBusy("many");
    let done = 0;
    let failed = 0;
    const gone = new Set<string>(); // composted or merged away in this run
    const step = async (f: () => Promise<unknown>) => {
      try {
        await f();
        done++;
      } catch {
        failed++;
      }
    };
    // Last first, since adding one renumbers those after it in the same note.
    for (const t of [...todos].sort((a, b) => b.index - a.index)) await step(() => api.acceptSuggestedSprout(t.seed_id, t.index));
    for (const kind of ["sensitive", "unlinked", "duplicate", "empty", "thin", "quiet"] as const)
      for (const w of weeds.filter((x) => x.kind === kind)) {
        if (gone.has(w.seed_id) || (w.other_id && gone.has(w.other_id))) continue;
        await step(() => yes(w));
        if (kind === "duplicate" || kind === "empty" || kind === "thin") gone.add(w.seed_id);
      }
    setBusy(null);
    notify(failed ? `Applied ${done}; ${failed} couldn't be done.` : `Applied ${done}.`);
    onChanged();
    load();
  };

  /** "Apply all" for a set of suggestions: asks first, saying what will happen. */
  const applyAll = (key: string, label: string, todos: SuggestedTodo[], weeds: Weed[]) => {
    const n = todos.length + weeds.length;
    if (n < 2) return null;
    if (confirming !== key)
      return (
        <button className="ghost" disabled={busy !== null} onClick={() => setConfirming(key)}>
          {busy === "many" ? "Applying…" : `${label} (${n})`}
        </button>
      );
    const count = (k: Weed["kind"]) => weeds.filter((w) => w.kind === k).length;
    const thin = count("empty") + count("thin");
    const many = (k: number, what: string) => `${k} ${what}${k === 1 ? "" : "s"}`;
    const parts = [
      todos.length && `add ${many(todos.length, "to-do")}`,
      count("sensitive") && `make ${many(count("sensitive"), "note")} private`,
      count("unlinked") && `make ${many(count("unlinked"), "link")}`,
      count("duplicate") && `merge ${many(count("duplicate"), "note")}`,
      thin && `archive ${many(thin, "note")}`,
      count("quiet") && `rest ${many(count("quiet"), "note")}`,
    ].filter(Boolean);
    return (
      <span className="fg-confirm" role="alertdialog" aria-label={label}>
        <span>This will {parts.join(", ")}.</span>
        <button onClick={() => void applyMany(todos, weeds)}>Yes, apply</button>
        <button className="ghost" onClick={() => setConfirming(null)}>
          Cancel
        </button>
      </span>
    );
  };

  if (error) return <div className="page"><p className="muted">Couldn't load suggestions: {error}</p></div>;
  if (!inbox) return <div className="page"><p className="muted">Looking…</p></div>;

  const groups = ORDER.map((k) => [k, inbox.weeds.filter((w) => w.kind === k)] as const).filter(([, ws]) => ws.length > 0);
  const nothing = inbox.count === 0;

  return (
    <div className="page from-gardener">
      <header className="page-head">
        <div>
          <h1>📬 From the Gardener</h1>
          <p className="muted">
          What the Gardener found or suggests, from automations like the Weekly tidy and from looking over your notes. Nothing changes until you say yes, and a no is remembered.
          </p>
        </div>
      </header>
      <div className="fg-all">{inbox.weeds.length > 0 && inbox.todos.length > 0 && applyAll("all", "Apply all", inbox.todos, inbox.weeds)}</div>

      {nothing && (
        <div className="empty-state">
          <p>🌿 Nothing waiting. The garden is tidy.</p>
          <p className="muted small-text">Automations you turn on in Settings → Automations put what they find here.</p>
        </div>
      )}

      {inbox.results.length > 0 && (
        <section className="fg-section">
          <h2>Ran for you</h2>
          {inbox.results.map((r) => {
            const to = viewFor(r.open);
            return (
              <div key={r.id} className="fg-item">
                <div className="fg-text">
                  <strong>{r.title}</strong>
                  <span>{r.body}</span>
                  <span className="muted small-text">{ago(r.at)}</span>
                </div>
                <span className="row-actions">
                  {to && (
                    <button className="ghost" onClick={() => onNavigate(to)}>
                      Open
                    </button>
                  )}
                  <button className="ghost" disabled={busy === `r${r.id}`} onClick={() => void act(`r${r.id}`, () => api.dismissOutcome(r.id))}>
                    Done
                  </button>
                </span>
              </div>
            );
          })}
        </section>
      )}

      {inbox.todos.length > 0 && (
        <section className="fg-section">
          <div className="fg-group-head">
            <h2>✅ To-dos the Gardener noticed</h2>
            {applyAll("todos", "Add all", inbox.todos, [])}
          </div>
          <p className="muted small-text">Things your notes say you'll do, not written as to-dos yet. Adding one puts a checkbox in its note.</p>
          {inbox.todos.map((t: SuggestedTodo) => {
            const key = `t${t.seed_id}:${t.index}`;
            return (
              <div key={key} className="fg-item">
                <div className="fg-text">
                  <span>{t.text}{t.due && <span className="muted"> · due {relativeDateLabel(t.due)}</span>}</span>
                  <button className="link-button small-text" onClick={() => onNavigate({ kind: "seed", id: t.seed_id })}>
                    in “{t.title}”
                  </button>
                </div>
                <span className="row-actions">
                  <button disabled={busy === key || busy === "many"} onClick={() => void act(key, () => api.acceptSuggestedSprout(t.seed_id, t.index), "Added as a to-do.")}>
                    Add
                  </button>
                  <button className="ghost" disabled={busy === key || busy === "many"} onClick={() => void act(key, () => api.dismissSuggestedSprout(t.seed_id, t.index))}>
                    No
                  </button>
                </span>
              </div>
            );
          })}
        </section>
      )}

      {groups.length > 0 && <h2 className="fg-weeds-head">🌾 Pull weeds</h2>}
      {groups.map(([kind, ws]) => {
        const k = KINDS[kind];
        return (
          <section key={kind} className="fg-section">
            <div className="fg-group-head">
              <h3>
                {k.icon} {k.title} <span className="count">{ws.length}</span>
              </h3>
              {applyAll(kind, `${k.yes} all`, [], ws)}
            </div>
            <p className="muted small-text">{k.about}</p>
            {ws.map((w) => (
              <div key={w.key} className="fg-item">
                <div className="fg-text">
                  <span>
                    <button className="link-button" onClick={() => onNavigate({ kind: "seed", id: w.seed_id })}>
                      {w.title}
                    </button>
                    {w.other_id && (
                      <>
                        {" "}
                        {kind === "duplicate" ? "→ merge into" : "mentions"}{" "}
                        <button className="link-button" onClick={() => onNavigate({ kind: "seed", id: w.other_id! })}>
                          {w.other_title}
                        </button>
                      </>
                    )}
                  </span>
                  <span className="muted small-text">{w.why}</span>
                </div>
                <span className="row-actions">
                  <button disabled={busy === w.key || busy === "many"} onClick={() => void act(w.key, () => yes(w))}>
                    {k.yes}
                  </button>
                  <button className="ghost" disabled={busy === w.key || busy === "many"} onClick={() => void act(w.key, () => (w.kind === "sensitive" ? api.clearSensitive(w.seed_id) : api.dismissWeed(w.key)))}>
                    {k.no}
                  </button>
                </span>
              </div>
            ))}
          </section>
        );
      })}
    </div>
  );
}
