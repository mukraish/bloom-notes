// The morning brief and the end-of-day wrap-up. The Gardener brings them up at
// the times it has learned you start and finish (see rhythm.rs); they're also
// on Today and in the menu-bar icon.

import { PrivateMark } from "./PrivateMark";
import { useEffect, useState } from "react";
import { api } from "../lib/api";
import type { CalendarEvent, DayBrief, DayNote, DayReview, Sprout } from "../lib/types";
import { relativeDateLabel } from "../editor/dates";
import { composeWrapup, focusText, plainSprout } from "../lib/wrapup";
import { Inline } from "./Rich";
import { useLingering } from "./Views";

const pad = (n: number) => String(n).padStart(2, "0");
const iso = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const longDay = (day: string) => new Date(`${day}T12:00:00`).toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" });
const time = (ts: string) => {
  const t = new Date(ts);
  return isNaN(t.getTime()) ? "" : t.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
};
const tomorrowOf = (day: string) => {
  const d = new Date(`${day}T12:00:00`);
  d.setDate(d.getDate() + 1);
  return iso(d);
};

function NoteChips({ notes, onOpen }: { notes: DayNote[]; onOpen: (id: string) => void }) {
  return (
    <div className="day-notes">
      {notes.map((n) => (
        <button key={n.id} className="day-note" onClick={() => onOpen(n.id)}>
          {n.new && <span className="day-new">new</span>}
          <strong>{n.title || "Untitled"}</strong>
          {n.bed && <span className="muted small-text"> · {n.bed}</span>}
          {n.snippet && <Inline className="muted day-snippet" text={n.snippet} />}
        </button>
      ))}
    </div>
  );
}

function SproutLine({ s, onToggle, onOpen, onMove, moveLabel = "→ Tomorrow" }: { s: Sprout; onToggle: (s: Sprout, done: boolean) => void; onOpen: (id: string) => void; onMove?: () => void; moveLabel?: string }) {
  const overdue = !s.done && s.due && s.due < iso(new Date());
  return (
    <li className={s.done ? "done" : overdue ? "overdue" : ""}>
      <input type="checkbox" checked={s.done} onChange={(e) => onToggle(s, e.target.checked)} />
      <Inline className="sprout-text" text={focusText(s.text)} />
      {s.due && !s.done && <span className={`chip chip-date ${overdue ? "late" : ""}`}>📅 {relativeDateLabel(s.due)}</span>}
      <button className="link-button muted" onClick={() => onOpen(s.seed_id)}>
        {s.seed_title || "Untitled"}
      </button>
      {onMove && !s.done && (
        <button className="ghost small" onClick={onMove}>
          {moveLabel}
        </button>
      )}
    </li>
  );
}

function Meetings({ meetings, onOpen, onNotesFor }: { meetings: DayBrief["meetings"]; onOpen: (id: string) => void; onNotesFor: (e: CalendarEvent) => void }) {
  return (
    <ul className="day-meetings">
      {meetings.map((m) => (
        <li key={m.event.id}>
          <span className="day-time">{time(m.event.start)}</span>
          <strong>{m.event.title}</strong>
          {m.event.attendees.length > 0 && <span className="muted small-text"> · {m.event.attendees.length} people</span>}
          {m.seed_id ? (
            <button className="ghost small" onClick={() => onOpen(m.seed_id!)}>
              Open notes
            </button>
          ) : (
            <button className="small" onClick={() => onNotesFor(m.event)}>
              Take notes
            </button>
          )}
        </li>
      ))}
    </ul>
  );
}

// ------------------------------------------------------------ morning

export function MorningView(props: { onOpen: (id: string) => void; onNotesFor: (e: CalendarEvent) => void; onToggle: (s: Sprout, done: boolean) => void; onDone: () => void; refreshKey: unknown }) {
  const [b, setB] = useState<DayBrief | null>(null);
  const [error, setError] = useState("");
  const load = () =>
    api
      .dayBrief()
      .then(setB)
      .catch((e) => setError(String(e)));
  useEffect(() => {
    load();
  }, [props.refreshKey]); // eslint-disable-line react-hooks/exhaustive-deps

  // What you tick stays, struck through, until you leave the page.
  const focus = useLingering(b?.focus ?? [], props.onToggle);
  const due = useLingering(b?.due ?? [], props.onToggle);
  const upcoming = useLingering(b?.upcoming ?? [], props.onToggle);

  const move = async (s: Sprout) => {
    await api.rescheduleSprout(s.seed_id, s.line, tomorrowOf(iso(new Date())));
    load();
  };

  if (!b) return <div className="page">{error ? <p className="muted">{error}</p> : <p className="muted">Gathering your morning…</p>}</div>;
  const nothing = !focus.rows.length && !b.meetings.length && !due.rows.length && !b.reminders.length && !upcoming.rows.length;
  return (
    <div className="page day-page morning">
      <div className="day-hero">
        <div className="day-sun" aria-hidden>
          ☀️
        </div>
        <div>
          <div className="muted">Good morning</div>
          <h1>{longDay(b.today)}</h1>
          <p className="muted">Here's where you left off and what today holds.</p>
        </div>
      </div>

      <section className="today-card">
        <h2>🎯 Your focus for today</h2>
        {focus.rows.length ? (
          <>
            <ul className="sprout-list">
              {focus.rows.map((s) => (
                <SproutLine key={`${s.seed_id}:${s.line}`} s={s} onToggle={focus.toggle} onOpen={props.onOpen} />
              ))}
            </ul>
            {b.focus_from && <p className="muted small-text">From your wrap-up on {longDay(b.focus_from)}.</p>}
          </>
        ) : (
          <p className="muted">Nothing set. Tonight's wrap-up asks what to focus on tomorrow.</p>
        )}
      </section>

      {b.meetings.length > 0 && (
        <section className="today-card">
          <h2>📅 Meetings today</h2>
          <Meetings meetings={b.meetings} onOpen={props.onOpen} onNotesFor={props.onNotesFor} />
        </section>
      )}

      {(due.rows.length > 0 || b.reminders.length > 0) && (
        <section className="today-card due">
          <h2>⏰ Due today</h2>
          <ul className="sprout-list">
            {due.rows.map((s) => (
              <SproutLine key={`${s.seed_id}:${s.line}`} s={s} onToggle={due.toggle} onOpen={props.onOpen} onMove={() => move(s)} />
            ))}
          </ul>
          {b.reminders.map((r) => (
            <button key={r.id} className="day-reminder" onClick={() => props.onOpen(r.id)}>
              🔔 {r.title || "Untitled"}
            </button>
          ))}
        </section>
      )}

      {b.last_day && (
        <section className="today-card">
          <h2>📒 Where you left off · {longDay(b.last_day)}</h2>
          {b.last_notes.length ? <NoteChips notes={b.last_notes} onOpen={props.onOpen} /> : <p className="muted">No notes that day.</p>}
        </section>
      )}

      {b.week_notes.length > 0 && (
        <details className="today-card day-week">
          <summary>
            <h2>🗓 This week so far · {b.week_notes.length} {b.week_notes.length === 1 ? "note" : "notes"}</h2>
          </summary>
          <NoteChips notes={b.week_notes} onOpen={props.onOpen} />
        </details>
      )}

      {(upcoming.rows.length > 0 || b.upcoming_reminders.length > 0) && (
        <section className="today-card">
          <h2>🔭 Coming up this week</h2>
          <ul className="sprout-list">
            {upcoming.rows.map((s) => (
              <SproutLine key={`${s.seed_id}:${s.line}`} s={s} onToggle={upcoming.toggle} onOpen={props.onOpen} />
            ))}
          </ul>
          {b.upcoming_reminders.map((r) => (
            <button key={r.id} className="day-reminder" onClick={() => props.onOpen(r.id)}>
              🔔 {r.title || "Untitled"} <span className="muted small-text">{r.remind ? relativeDateLabel(r.remind.slice(0, 10)) : ""}</span>
            </button>
          ))}
        </section>
      )}

      {nothing && <p className="muted">A clear day. 🌤 Good time for the thing you keep putting off.</p>}

      <div className="day-actions">
        <button onClick={props.onDone}>Let's go 🌱</button>
      </div>
    </div>
  );
}

// ------------------------------------------------------------ wrap-up

export function WrapUpView(props: { onOpen: (id: string) => void; onNotesFor: (e: CalendarEvent) => void; onToggle: (s: Sprout, done: boolean) => void; notify: (m: string) => void }) {
  const [r, setR] = useState<DayReview | null>(null);
  const [error, setError] = useState("");
  const [context, setContext] = useState<Record<string, string>>({});
  const [skip, setSkip] = useState<string[]>([]);
  const [missed, setMissed] = useState("");
  const [focus, setFocus] = useState<string[]>([""]);
  // A suggestion reads plainly in its box but keeps its people and links in the note.
  const [rich, setRich] = useState<Record<string, string>>({});
  const [moved, setMoved] = useState<string[]>([]);
  const [saved, setSaved] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const load = () =>
    api
      .dayReview()
      .then((x) => {
        setR(x);
        setSaved(x.wrapup_id ?? null);
      })
      .catch((e) => setError(String(e)));
  useEffect(() => {
    load();
  }, []);

  // What you tick stays, struck through, until you leave the page.
  const still = useLingering((r?.due ?? []).filter((s) => !moved.includes(`${s.seed_id}:${s.line}`)), (s, done) => {
    props.onToggle(s, done);
    window.setTimeout(load, 300);
  });

  if (!r) return <div className="page">{error ? <p className="muted">{error}</p> : <p className="muted">Gathering your day…</p>}</div>;

  const key = (s: Sprout) => `${s.seed_id}:${s.line}`;
  const toggleSkip = (id: string) => setSkip((k) => (k.includes(id) ? k.filter((x) => x !== id) : [...k, id]));
  const addFocus = (s: Sprout) => {
    const text = plainSprout(s.text);
    setRich((r) => ({ ...r, [text]: focusText(s.text) }));
    setFocus((f) => {
      if (f.some((x) => x.trim() === text.trim())) return f;
      const blank = f.findIndex((x) => !x.trim());
      return blank >= 0 ? f.map((x, i) => (i === blank ? text : x)) : [...f, text];
    });
  };
  const move = async (s: Sprout) => {
    await api.rescheduleSprout(s.seed_id, s.line, r.tomorrow);
    setMoved((m) => [...m, key(s)]);
  };
  const save = async () => {
    setSaving(true);
    try {
      const seed = await api.saveWrapup(r.day, composeWrapup(r, { context, skip, missed, focus: focus.map((f) => rich[f] ?? f) }));
      setSaved(seed.id);
      props.notify("🌇 Wrapped up. Tomorrow's focus will be waiting in the morning.");
    } catch (e) {
      props.notify(`Couldn't save the wrap-up: ${e}`);
    } finally {
      setSaving(false);
    }
  };

  const pending = still.rows;
  const unfinished = pending.filter((s) => !s.done);
  return (
    <div className="page day-page wrapup">
      <div className="day-hero">
        <div className="day-sun" aria-hidden>
          🌇
        </div>
        <div>
          <div className="muted">Wrapping up</div>
          <h1>{longDay(r.day)}</h1>
          <p className="muted">The Gardener filled in what it could. Add context where it helps, and anything it missed.</p>
        </div>
      </div>
      {saved && (
        <p className="day-saved">
          ✓ You've wrapped up today.{" "}
          <button className="link-button" onClick={() => props.onOpen(saved)}>
            Open it
          </button>{" "}
          · saving again updates it.
        </p>
      )}

      <section className="today-card">
        <h2>✍️ What you worked on</h2>
        {r.notes.length ? (
          <ul className="wrap-list">
            {r.notes.map((n) => (
              <li key={n.id} className={skip.includes(n.id) ? "skipped" : ""}>
                <label className="wrap-include" title="Include in the wrap-up">
                  <input type="checkbox" checked={!skip.includes(n.id)} onChange={() => toggleSkip(n.id)} />
                </label>
                <div className="wrap-main">
                  <button className="link-button" onClick={() => props.onOpen(n.id)}>
                    {n.new && <span className="day-new">new</span>} <PrivateMark id={n.id} />{n.title || "Untitled"}
                  </button>
                  <input className="wrap-context" placeholder="Add context (optional): what changed, what's next…" value={context[n.id] ?? ""} onChange={(e) => setContext({ ...context, [n.id]: e.target.value })} />
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <p className="muted">No notes written today. Add what you did below.</p>
        )}
      </section>

      {r.meetings.length > 0 && (
        <section className="today-card">
          <h2>📅 Meetings</h2>
          <ul className="wrap-list">
            {r.meetings.map((m) => (
              <li key={m.event.id} className={skip.includes(m.event.id) ? "skipped" : ""}>
                <label className="wrap-include">
                  <input type="checkbox" checked={!skip.includes(m.event.id)} onChange={() => toggleSkip(m.event.id)} />
                </label>
                <div className="wrap-main">
                  <span>
                    <span className="day-time">{time(m.event.start)}</span> <strong>{m.event.title}</strong>{" "}
                    {m.seed_id ? (
                      <button className="link-button" onClick={() => props.onOpen(m.seed_id!)}>
                        notes ✓
                      </button>
                    ) : (
                      <span className="muted small-text">no notes</span>
                    )}
                  </span>
                  <input className="wrap-context" placeholder={m.seed_id ? "Add context (optional)" : "What happened? Decisions, owners…"} value={context[m.event.id] ?? ""} onChange={(e) => setContext({ ...context, [m.event.id]: e.target.value })} />
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      {r.bloomed.length > 0 && (
        <section className="today-card">
          <h2>🌸 Done today</h2>
          <ul className="sprout-list">
            {r.bloomed.map((s) => (
              <SproutLine key={key(s)} s={s} onToggle={props.onToggle} onOpen={props.onOpen} />
            ))}
          </ul>
        </section>
      )}

      {pending.length > 0 && (
        <section className="today-card due">
          <h2>⏰ Still due</h2>
          <p className="muted small-text">Finish it, move it to tomorrow, or add it to tomorrow's focus.</p>
          <ul className="sprout-list">
            {pending.map((s) => (
              <SproutLine key={key(s)} s={s} onToggle={still.toggle} onOpen={props.onOpen} onMove={() => move(s)} />
            ))}
          </ul>
        </section>
      )}

      <section className="today-card">
        <h2>➕ Anything else today?</h2>
        <textarea className="wrap-missed" rows={3} placeholder="Calls, quick fixes, things you unblocked… one per line" value={missed} onChange={(e) => setMissed(e.target.value)} />
      </section>

      <section className="today-card">
        <h2>🎯 Focus for tomorrow</h2>
        {r.suggested.length + unfinished.length > 0 && (
          <div className="wrap-suggest">
            <span className="muted small-text">Suggestions:</span>
            {[...unfinished, ...r.suggested].slice(0, 8).map((s) => (
              <button key={key(s)} className="chip-button" onClick={() => addFocus(s)} title={s.seed_title}>
                ＋ {plainSprout(s.text)}
              </button>
            ))}
          </div>
        )}
        {focus.map((f, i) => (
          <div key={i} className="wrap-focus">
            <span>☐</span>
            <input
              value={f}
              placeholder={i === 0 ? "The one thing that matters most tomorrow" : "And then…"}
              onChange={(e) => setFocus(focus.map((x, j) => (j === i ? e.target.value : x)))}
              onKeyDown={(e) => e.key === "Enter" && f.trim() && setFocus([...focus.slice(0, i + 1), "", ...focus.slice(i + 1)])}
            />
            {focus.length > 1 && (
              <button className="ghost small" onClick={() => setFocus(focus.filter((_, j) => j !== i))} title="Remove">
                ×
              </button>
            )}
          </div>
        ))}
        <button className="ghost small" onClick={() => setFocus([...focus, ""])}>
          ＋ Add
        </button>
      </section>

      <div className="day-actions">
        <button onClick={save} disabled={saving}>
          {saving ? "Saving…" : saved ? "Update wrap-up 🌇" : "Save wrap-up 🌇"}
        </button>
        <span className="muted small-text">Saved with your reports. Tomorrow's focus comes back in the morning brief.</span>
      </div>
    </div>
  );
}
