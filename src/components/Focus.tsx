// What you're on, what you've set aside, and what went quiet: the control that
// says which, the way back into something idle, and "What's next?".

import { PrivateMark } from "./PrivateMark";
import { useEffect, useState } from "react";
import { api } from "../lib/api";
import { weakWriter } from "../lib/models";
import type { Almanac, Attention, Candidate, NextUp, RankedTodo, Sprout, Standing, TopicLook, Versions, WhereLeft } from "../lib/types";
import { focusText } from "../lib/wrapup";
import { relativeDateLabel } from "../editor/dates";
import { Inline } from "./Rich";

export const STANDING: Record<Standing, { icon: string; label: string }> = {
  focus: { icon: "🎯", label: "In focus" },
  open: { icon: "", label: "" },
  later: { icon: "⏸", label: "Not now" },
  quiet: { icon: "💤", label: "Went quiet" },
};

export const daysAgo = (d: number) => (d <= 0 ? "today" : d === 1 ? "yesterday" : d < 60 ? `${d} days ago` : `${Math.round(d / 30.4)} months ago`);

const inDays = (n: number) => {
  const d = new Date(Date.now() + n * 86_400_000);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

const say = (msg: string) => window.dispatchEvent(new CustomEvent("bloom:toast", { detail: msg }));

/** The small form behind "Not now": why, and until when. Both optional. */
export function NotNow({ target, onDone, onCancel }: { target: string; onDone: () => void; onCancel: () => void }) {
  const [why, setWhy] = useState("");
  const [until, setUntil] = useState("");
  const save = () =>
    void api
      .setFocus(target, "later", until || null, why || null)
      .then(() => {
        say(until ? "Set aside. It comes back on that day, or whenever you ask What’s next?" : "Set aside. It’s there when you ask What’s next?");
        onDone();
      })
      .catch((e) => say(`Couldn’t set it aside: ${e}`));
  return (
    <form
      className="not-now"
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
    >
      <input autoFocus placeholder="What’s it waiting for? (optional)" value={why} onChange={(e) => setWhy(e.target.value)} />
      <select aria-label="Bring it back" value={until} onChange={(e) => setUntil(e.target.value)}>
        <option value="">Until I look for something new</option>
        <option value={inDays(14)}>For two weeks</option>
        <option value={inDays(30)}>For a month</option>
        <option value={inDays(91)}>For three months</option>
      </select>
      <button className="small" type="submit">
        Set aside
      </button>
      <button className="ghost small" type="button" onClick={onCancel}>
        Cancel
      </button>
    </form>
  );
}

/** In focus, neither, or not now: for a topic ("plot/bed") or a note. */
export function FocusControl({ target, standing, own = true, until, why, onChanged }: { target: string; standing: Standing; own?: boolean; until?: string | null; why?: string | null; onChanged: () => void }) {
  const [asking, setAsking] = useState(false);
  const set = (focus: "now" | null) => void api.setFocus(target, focus, null, null).then(onChanged).catch((e) => say(`Couldn’t change it: ${e}`));
  const inherited = !own && (standing === "focus" || standing === "later");
  return (
    <div className="focus-control">
      <div className="segmented" role="radiogroup" aria-label="Where this stands">
        <button role="radio" aria-checked={standing === "focus"} className={standing === "focus" ? "on" : ""} title="You’re working on this: it leads everywhere" onClick={() => set(standing === "focus" && own ? null : "now")}>
          🎯 In focus
        </button>
        <button role="radio" aria-checked={standing === "later"} className={standing === "later" ? "on" : ""} title="You want to, but there’s no time for it: out of the way until you look for something new" onClick={() => (standing === "later" && own ? set(null) : setAsking(!asking))}>
          ⏸ Not now
        </button>
      </div>
      {inherited && <span className="muted small-text">from its topic</span>}
      {standing === "later" && !asking && (why || until) && (
        <span className="muted small-text">
          {[why, until && `back ${relativeDateLabel(until)}`].filter(Boolean).join(" · ")}
        </span>
      )}
      {asking && (
        <NotNow
          target={target}
          onCancel={() => setAsking(false)}
          onDone={() => {
            setAsking(false);
            onChanged();
          }}
        />
      )}
    </div>
  );
}

/** Where you were with something you haven't touched for a while. */
export function WhereYouLeft({ target, standing, onOpen, onToggle, onChanged }: { target: string; standing: Standing; onOpen: (id: string) => void; onToggle: (s: Sprout, done: boolean) => void; onChanged: () => void }) {
  const [left, setLeft] = useState<WhereLeft | null>(null);
  // Kept as it was when you arrived, so it doesn't vanish the moment you bring it back.
  const [came] = useState(standing);
  const [ticked, setTicked] = useState<string[]>([]);
  useEffect(() => {
    if (came === "quiet" || came === "later") api.whereLeft(target).then(setLeft).catch(() => undefined);
  }, [target, came]);
  if (!left || (came !== "quiet" && came !== "later")) return null;
  const back = standing === "focus";
  return (
    <section className="today-card where-left">
      <div className="where-left-head">
        <h2>{back ? "Welcome back. Here’s where you were" : "Where you left off"}</h2>
        <span className="muted small-text">last touched {daysAgo(left.days_quiet)}</span>
      </div>
      {left.last && (
        <p>
          <span className="muted small-text">Last note </span>
          <button className="link-button" onClick={() => onOpen(left.last!.id)}>
            {left.last.title || "Untitled"}
          </button>
          <Inline className="muted snippet" text={left.last.snippet} />
        </p>
      )}
      {left.todos.length > 0 && (
        <>
          <h3>Still open</h3>
          <ul className="due-list">
            {left.todos.map((t) => {
              const k = `${t.seed_id}:${t.line}`;
              return (
                <li key={k} className={ticked.includes(k) ? "done" : ""}>
                  <input
                    type="checkbox"
                    aria-label={`Done: ${t.text}`}
                    checked={ticked.includes(k)}
                    onChange={(e) => {
                      setTicked((x) => (e.target.checked ? [...x, k] : x.filter((y) => y !== k)));
                      onToggle(t, e.target.checked);
                    }}
                  />
                  <div>{focusText(t.text)}</div>
                  <button className="link-button small-text" onClick={() => onOpen(t.seed_id)}>
                    {t.seed_title}
                  </button>
                </li>
              );
            })}
          </ul>
        </>
      )}
      <Links title="You used these most" notes={left.most_used} onOpen={onOpen} />
      <Links title="Written elsewhere since" notes={left.since} onOpen={onOpen} />
      {!back && (
        <div className="row-actions">
          <button
            className="small"
            onClick={() =>
              void api
                .revive(target)
                .then(() => {
                  say("Back in focus.");
                  onChanged();
                })
                .catch((e) => say(`Couldn’t bring it back: ${e}`))
            }
          >
            🎯 Bring it back into focus
          </button>
        </div>
      )}
    </section>
  );
}

function Links({ title, notes, onOpen }: { title: string; notes: { id: string; title: string }[]; onOpen: (id: string) => void }) {
  if (!notes.length) return null;
  return (
    <p className="small-text">
      <span className="muted">{title}: </span>
      {notes.map((n, i) => (
        <span key={n.id}>
          {i > 0 && " · "}
          <button className="link-button" onClick={() => onOpen(n.id)}>
            <PrivateMark id={n.id} />{n.title || "Untitled"}
          </button>
        </span>
      ))}
    </p>
  );
}

/** What you're working on: each topic with the notes you use and what's next in it. */
export function WorkingOn({ attention, onOpen, onTopic, onToggle }: { attention: Attention; onOpen: (id: string) => void; onTopic: (key: string) => void; onToggle: (s: Sprout, done: boolean) => void }) {
  const topics = workingOn(attention);
  const loose = attention.warm.filter((n) => !topics.some((t) => t.key === `${n.plot}/${n.bed}`));
  if (!topics.length && !loose.length) return null;
  return (
    <>
      <div className="working-on">
        {topics.map((t) => {
          const todos = attention.todos.filter((x) => x.topic === t.title && x.group === "focus" && !x.theirs).slice(0, 3);
          return (
            <section key={t.key} className="today-card">
              <button className="link-button focus-title" onClick={() => onTopic(t.key)}>
                {t.title}
              </button>
              <div className="muted small-text">{t.standing === "focus" ? "🎯 In focus" : "You keep coming back to this"}</div>
              {t.top.length > 0 && (
                <div className="working-notes">
                  {t.top.map((n) => (
                    <button key={n.id} className="chip-button" onClick={() => onOpen(n.id)}>
                      <PrivateMark id={n.id} />{n.title || "Untitled"}
                    </button>
                  ))}
                </div>
              )}
              <TodoLines todos={todos} onOpen={onOpen} onToggle={onToggle} />
            </section>
          );
        })}
      </div>
      {loose.length > 0 && (
        <p className="small-text">
          <span className="muted">Also on your mind: </span>
          {loose.map((n, i) => (
            <span key={n.id}>
              {i > 0 && " · "}
              <button className="link-button" onClick={() => onOpen(n.id)}>
                <PrivateMark id={n.id} />{n.title || "Untitled"}
              </button>
            </span>
          ))}
        </p>
      )}
    </>
  );
}

/** The topics to lead with: the ones you chose, then the ones you keep opening. */
export function workingOn(a: Attention): TopicLook[] {
  const chosen = a.topics.filter((t) => t.standing === "focus");
  const shown = [...chosen, ...a.topics.filter((t) => t.drawn && t.standing !== "focus")].slice(0, Math.max(4, chosen.length));
  // A to Z, the ones you chose first: rows don't trade places as you work.
  const az = (x: TopicLook, y: TopicLook) => x.title.localeCompare(y.title, undefined, { sensitivity: "base" });
  return [...shown.filter((t) => t.standing === "focus").sort(az), ...shown.filter((t) => t.standing !== "focus").sort(az)];
}

/** To-dos as plain lines; the note each is from opens from its text. */
export function TodoLines({ todos, onOpen, onToggle, showPlace, onWhose }: { onWhose?: () => void; todos: RankedTodo[]; onOpen: (id: string) => void; onToggle: (s: Sprout, done: boolean) => void; showPlace?: boolean }) {
  const today = new Date().toLocaleDateString("en-CA");
  if (!todos.length) return null;
  return (
    <ul className="todo-lines">
      {todos.map((t) => {
        const late = !!t.due && t.due < today;
        return (
          <li key={`${t.seed_id}:${t.line}`} className={t.done ? "done" : ""}>
            <input type="checkbox" aria-label={`Done: ${t.text}`} checked={t.done} onChange={(e) => onToggle(t, e.target.checked)} />
            <button className="todo-text" title={`Open “${t.seed_title}”`} onClick={() => onOpen(t.seed_id)}>
              <Inline text={focusText(t.text)} />
              {showPlace && <span className="muted small-text"> {t.topic ?? t.seed_title}</span>}
            </button>
            {t.theirs && <span className="pill">waiting on {t.people[0] ?? "them"}</span>}
            {onWhose && t.people.length > 0 && !t.settled && (
              <span className="whose small-text">
                <span className="muted">{t.theirs ? `${t.people[0]} does this?` : "You do this?"}</span>
                {([true, false] as const).map((yes) => (
                  <button key={String(yes)} className="ghost small" onClick={() => void api.setWhose(t.seed_id, t.text, yes ? t.theirs : !t.theirs).then(onWhose).catch((e) => say(String(e)))}>
                    {yes ? "Yes" : t.theirs ? "No, I do" : `No, ${t.people[0]}`}
                  </button>
                ))}
              </span>
            )}
            {t.due && <span className={`due-pill ${late ? "overdue" : ""}`}>{late ? "overdue · " : ""}{relativeDateLabel(t.due)}</span>}
          </li>
        );
      })}
    </ul>
  );
}

// ------------------------------------------------------------ what's next

const PAGE = 3;

/** For when you have room: finish something, pick something back up, or start. */
export function WhatsNext({ onOpen, onTopic, onChanged, refreshKey }: { onOpen: (id: string) => void; onTopic: (key: string) => void; onChanged: () => void; refreshKey: unknown }) {
  const [next, setNext] = useState<NextUp | null>(null);
  const [page, setPage] = useState({ finish: 0, pick_up: 0, start: 0 });
  const [asking, setAsking] = useState("");
  useEffect(() => {
    api.whatsNext().then(setNext).catch((e) => say(String(e)));
  }, [refreshKey]);
  if (!next) return <p className="muted">Looking through your notes…</p>;

  const take = (c: Candidate) =>
    void api
      .revive(c.target)
      .then(() => {
        onChanged();
        if (c.topic) onTopic(c.target);
        else onOpen(c.target);
      })
      .catch((e) => say(`Couldn’t take it up: ${e}`));

  const card = (c: Candidate, kind: "finish" | "pick_up" | "start" | "back") => (
    <div key={c.target + c.step} className="next-card">
      <button className="link-button focus-title" onClick={() => (c.topic ? onTopic(c.target) : onOpen(c.target))}>
        {kind === "finish" && c.step ? c.step : c.title || "Untitled"}
      </button>
      <div className="muted small-text">
        {kind === "finish" ? `${c.because} · ${c.title}` : c.because}
      </div>
      {kind !== "finish" && (c.step ? <div className="small-text">Next: {c.step}</div> : <Inline className="muted snippet" text={c.snippet} />)}
      {asking === c.target ? (
        <NotNow
          target={c.target}
          onCancel={() => setAsking("")}
          onDone={() => {
            setAsking("");
            onChanged();
          }}
        />
      ) : (
        <div className="row-actions">
          {kind === "finish" ? (
            <button className="small" onClick={() => onOpen(c.target)}>
              Do this
            </button>
          ) : (
            <button className="small" onClick={() => take(c)}>
              🎯 {kind === "pick_up" ? "Pick it back up" : "Start this"}
            </button>
          )}
          {kind !== "start" && (
            <button className="ghost small" onClick={() => setAsking(c.target)}>
              ⏸ Not now
            </button>
          )}
        </div>
      )}
    </div>
  );

  const group = (kind: "finish" | "pick_up" | "start", title: string, about: string, none: string) => {
    const all = next[kind];
    const pages = Math.max(1, Math.ceil(all.length / PAGE));
    const at = (page[kind] % pages) * PAGE;
    return (
      <section className="next-group">
        <div className="next-head">
          <h2>{title}</h2>
          <span className="muted small-text">{about}</span>
          {pages > 1 && (
            <button className="link-button small-text" onClick={() => setPage({ ...page, [kind]: page[kind] + 1 })}>
              Show me others
            </button>
          )}
        </div>
        {all.length ? <div className="next-cards">{all.slice(at, at + PAGE).map((c) => card(c, kind))}</div> : <p className="muted small-text">{none}</p>}
      </section>
    );
  };

  return (
    <div className="whats-next">
      {next.in_focus >= 4 && (
        <p className="today-card">
          You already have <strong>{next.in_focus} topics in focus</strong>. Finishing or setting one aside first may serve you better than starting another.
        </p>
      )}
      {next.back.length > 0 && (
        <section className="next-group">
          <div className="next-head">
            <h2>Back today</h2>
            <span className="muted small-text">you set these aside until now</span>
          </div>
          <div className="next-cards">{next.back.map((c) => card(c, "back"))}</div>
        </section>
      )}
      {group("finish", "Finish", "already under way", "Nothing half-done. Nice.")}
      {group("pick_up", "Pick back up", "went quiet with something left in it", "Nothing has gone quiet with work left in it.")}
      {group("start", "Start", "you wanted to, and set it aside", "Nothing set aside yet. Mark a topic or note “Not now” and it waits here.")}
    </div>
  );
}

/** Notes changed on two Macs at once: pick one, or keep both. */
export function TwoVersions({ versions, onChanged }: { versions: Versions[]; onChanged: () => void }) {
  const [busy, setBusy] = useState(false);
  if (!versions.length) return null;
  const v = versions[0];
  const keep = (which: "yours" | "theirs" | "both") => {
    setBusy(true);
    void api
      .settleVersions(v.copy, which)
      .then(() => {
        say(which === "both" ? "Kept both." : "Done. The other version is in the archive.");
        onChanged();
      })
      .catch((e) => say(`Couldn’t settle it: ${e}`))
      .finally(() => setBusy(false));
  };
  return (
    <section className="today-card due">
      <h2>“{v.title}” was changed on two Macs</h2>
      <p className="muted small-text">Both versions are safe. Which should the note say?{versions.length > 1 && ` ${versions.length - 1} more after this.`}</p>
      <div className="two-versions">
        {(
          [
            ["theirs", "Backed up first", v.theirs],
            ["yours", "Backed up second", v.yours],
          ] as const
        ).map(([which, label, body]) => (
          <div key={which}>
            <strong className="small-text">{label}</strong>
            <pre>{body.trim()}</pre>
            <button className="small" disabled={busy} onClick={() => keep(which)}>
              Keep this one
            </button>
          </div>
        ))}
      </div>
      <button className="ghost small" disabled={busy} onClick={() => keep("both")}>
        Keep both as separate notes
      </button>
    </section>
  );
}

/** Says plainly when the model in use is too small to trust for this. */
export function SmallModelNote({ almanac, task }: { almanac: Almanac | null | undefined; task: "writing" | "ask" }) {
  const weak = weakWriter(almanac, task);
  if (!weak) return null;
  return (
    <p className="small-model">
      ⚠️ <strong>{weak} is a small model.</strong> It’s fine for naming and filing notes, but its {task === "ask" ? "answers" : "reports"} can say the opposite of what you wrote. Check each one, or pick a larger model in Settings → Gardener.
    </p>
  );
}
