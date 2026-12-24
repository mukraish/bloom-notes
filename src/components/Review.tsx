// Review: things discussed, decided or promised in your notes that never went
// anywhere. Thorns: friction (scope creep, blockers, interruptions, rework,
// and things working against how you organize). Both use the same cards:
// turn an item into a to-do, note the ticket it became, snooze it, or let it go.

import { useEffect, useMemo, useState } from "react";
import { api } from "../lib/api";
import type { Almanac, ThornCategory, Thread, ThreadAction, ThreadKind } from "../lib/types";

const KIND: Record<ThreadKind, { label: string; icon: string }> = {
  "follow-up": { label: "Follow-up", icon: "↩️" },
  todo: { label: "Open to-do", icon: "◻️" },
  decision: { label: "Decision", icon: "⚖️" },
  idea: { label: "Idea", icon: "💡" },
  question: { label: "Question", icon: "❓" },
  structure: { label: "Garden", icon: "🧭" },
  thorn: { label: "Friction", icon: "🌵" },
};

export const THORN: Record<ThornCategory, { label: string; icon: string; push: string }> = {
  "scope-creep": { label: "Scope creep", icon: "🎈", push: "Push back on" },
  blocker: { label: "Blocker", icon: "🧱", push: "Chase" },
  interruption: { label: "Interruption", icon: "🚨", push: "Decide on" },
  rework: { label: "Rework / slip", icon: "🔁", push: "Find the cause of" },
  friction: { label: "Friction", icon: "🌵", push: "Fix" },
  "against-strategy": { label: "Against your strategy", icon: "🧭", push: "Fix" },
};

interface Props {
  mode: "review" | "thorns";
  almanac: Almanac | null;
  onOpenSeed: (id: string) => void;
  onChanged: () => void;
  notify: (msg: string) => void;
}

type Group = string;

export function ReviewView({ mode, almanac, onOpenSeed, onChanged, notify }: Props) {
  const [items, setItems] = useState<Thread[] | null>(null);
  const [filter, setFilter] = useState<Group | "all">("all");
  const [typing, setTyping] = useState<{ key: string; action: ThreadAction; text: string } | null>(null);
  const [leaving, setLeaving] = useState<Set<string>>(new Set());
  const thorns = mode === "thorns";

  const load = () => (thorns ? api.thorns() : api.looseThreads()).then(setItems).catch((e) => notify(String(e)));
  useEffect(() => {
    setItems(null);
    setFilter("all");
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode]);

  const groupOf = (t: Thread): Group => (thorns ? (t.category ?? "friction") : t.kind);
  const label = (g: Group) => (thorns ? THORN[g as ThornCategory] : KIND[g as ThreadKind]) ?? { label: g, icon: "•" };

  const counts = useMemo(() => {
    const c = new Map<Group, number>();
    (items ?? []).forEach((t) => c.set(groupOf(t), (c.get(groupOf(t)) ?? 0) + 1));
    return c;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items]);

  const act = async (t: Thread, action: ThreadAction, text?: string) => {
    try {
      await api.resolveThread(t, action, text);
      setLeaving((s) => new Set(s).add(t.key));
      setTyping(null);
      window.setTimeout(() => {
        setItems((ts) => ts && ts.filter((x) => x.key !== t.key));
        setLeaving((s) => {
          const n = new Set(s);
          n.delete(t.key);
          return n;
        });
      }, 260);
      const said: Partial<Record<ThreadAction, string>> = {
        todo: "Added a to-do. You'll find it in To-dos.",
        ticket: "Added the ticket to the note.",
        snooze: "Snoozed for a week.",
        archive: "Archived the project.",
      };
      if (said[action]) notify(said[action]!);
      if (action === "todo" || action === "ticket" || action === "archive") onChanged();
    } catch (e) {
      notify(String(e));
    }
  };

  if (!items) return <div className="page muted">{thorns ? "Looking for friction…" : "Looking for loose threads…"}</div>;
  const shown = items.filter((t) => filter === "all" || groupOf(t) === filter);
  const strategy = almanac?.strategy ?? "topics";
  const order = thorns ? (Object.keys(THORN) as Group[]) : (Object.keys(KIND) as Group[]);

  return (
    <div className={`page review ${thorns ? "thorns" : ""}`}>
      <div className="page-head">
        <div>
          {thorns ? (
            <>
              <h1>🌵 Friction</h1>
              <p className="muted">
                Friction in how you work: scope creep, blockers, interruptions, rework, and things working against how you organize. Deal with
                each one deliberately: push back, chase, re-plan, or note it and move on. Mark anything with 🌵 in a note to add it here.
              </p>
            </>
          ) : (
            <>
              <h1>🔦 Review</h1>
              <p className="muted">
                Things talked about, decided or promised in your notes that never went anywhere: no ticket, no to-do, and the note has gone quiet
                for a week or more. Deal with each one so you can focus on what's real.
              </p>
            </>
          )}
        </div>
      </div>

      <div className="review-filters">
        <button className={filter === "all" ? "on" : ""} onClick={() => setFilter("all")}>
          All <span className="count">{items.length}</span>
        </button>
        {order
          .filter((k) => counts.get(k))
          .map((k) => (
            <button key={k} className={filter === k ? "on" : ""} onClick={() => setFilter(k)}>
              {label(k).icon} {label(k).label} <span className="count">{counts.get(k)}</span>
            </button>
          ))}
      </div>

      {shown.length === 0 && (
        <div className="review-empty">
          <div className="review-empty-icon">{thorns ? "🌿" : "🌤️"}</div>
          <strong>{thorns ? "Nothing in the way." : "No loose threads."}</strong>
          <p className="muted">
            {thorns ? "Nothing is fighting you right now." : "Everything you've talked about has a to-do, a ticket, or recent attention."}
          </p>
        </div>
      )}

      <div className="thread-list">
        {shown.map((t) => {
          const g = label(groupOf(t));
          const isTyping = typing?.key === t.key;
          const bedLabel = t.bed ? t.bed.replace(/-/g, " ") : "Unsorted";
          const isBed = t.line == null;
          const push = thorns ? THORN[(t.category ?? "friction") as ThornCategory].push : "";
          return (
            <article key={t.key} className={`thread kind-${t.kind} ${t.category ? `cat-${t.category}` : ""} ${leaving.has(t.key) ? "leaving" : ""}`}>
              <div className="thread-top">
                <span className="thread-kind">
                  {g.icon} {g.label}
                </span>
                {!thorns && <span className={`thread-age ${t.quiet_days >= 30 ? "old" : ""}`}>quiet {t.quiet_days}d</span>}
                {thorns && t.quiet_days > 0 && <span className="thread-age">noted {t.quiet_days}d ago</span>}
              </div>
              <blockquote className="thread-text">{t.text}</blockquote>
              <div className="thread-meta">
                <button className="link-button" onClick={() => onOpenSeed(t.seed_id)}>
                  {t.seed_title || "Untitled"}
                </button>
                <span className="muted"> · {bedLabel}</span>
              </div>
              <p className="thread-reason">{t.reason}</p>

              {isTyping ? (
                <form
                  className="thread-input"
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (typing.text.trim()) void act(t, typing.action, typing.text);
                  }}
                >
                  {typing.action === "todo" && <span className="muted small-text">New to-do in “{t.seed_title || "Untitled"}”:</span>}
                  <input
                    autoFocus
                    value={typing.text}
                    placeholder={typing.action === "ticket" ? "PLAT-123, an epic or a link" : "The to-do, starting with a verb"}
                    onChange={(e) => setTyping({ ...typing, text: e.target.value })}
                  />
                  <button type="submit" className="small">
                    Save
                  </button>
                  <button type="button" className="ghost small" onClick={() => setTyping(null)}>
                    Cancel
                  </button>
                </form>
              ) : (
                <div className="thread-actions">
                  {thorns ? (
                    <button
                      className="small"
                      title={`Add a to-do to “${t.seed_title || "Untitled"}” so this gets dealt with. It starts as “${push} …”, and you can change the words before saving.`}
                      onClick={() => setTyping({ key: t.key, action: "todo", text: `${push} ${/^[A-Z][a-z]/.test(t.text) && !/^[A-Z][a-z]+ [A-Z]/.test(t.text) ? t.text[0].toLowerCase() + t.text.slice(1) : t.text}`.slice(0, 140) })}
                    >
                      ◻️ Make it a to-do <span className="muted small-text">· {push.toLowerCase()}…</span>
                    </button>
                  ) : (
                    <>
                      {t.kind !== "structure" && t.kind !== "todo" && (
                        <button className="small" onClick={() => act(t, "todo")}>
                          ◻️ Make it a to-do
                        </button>
                      )}
                      {t.kind === "structure" && strategy === "para" && t.key.includes(":archive") && (
                        <button className="small" onClick={() => act(t, "archive")}>
                          📦 Archive project
                        </button>
                      )}
                      {t.kind !== "structure" && (
                        <button className="ghost small" onClick={() => setTyping({ key: t.key, action: "ticket", text: "" })}>
                          🎫 It has a ticket
                        </button>
                      )}
                    </>
                  )}
                  {isBed && (
                    <button className="ghost small" onClick={() => onOpenSeed(t.seed_id)}>
                      Open note
                    </button>
                  )}
                  <button className="ghost small" onClick={() => act(t, "done")}>
                    ✓ {thorns ? "Dealt with" : "Done"}
                  </button>
                  <button className="ghost small" onClick={() => act(t, "snooze")}>
                    💤 In a week
                  </button>
                  <button className="ghost small" onClick={() => act(t, "dismiss")}>
                    {thorns ? "Accept it" : "Let it go"}
                  </button>
                </div>
              )}
            </article>
          );
        })}
      </div>
    </div>
  );
}
