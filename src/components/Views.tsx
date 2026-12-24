// Full-page views other than the editor: Today, a Bed, Sprouts and plain lists.

import { PrivateMark } from "./PrivateMark";
import { focusText } from "../lib/wrapup";
import { PracticeCard } from "./Practice";
import { useEffect, useRef, useState } from "react";
import { BedSummaryPanel } from "./Insights";
import { api } from "../lib/api";
import type { Attention, Bed, BedRef, CalendarEvent, RankedTodo, GardenTree, SeedSummary, Sprout, Today } from "../lib/types";
import { formatDay, formatTime } from "../lib/format";
import { relativeDateLabel } from "../editor/dates";
import { Inline } from "./Rich";
import { FocusControl, TodoLines, TwoVersions, WhatsNext, WhereYouLeft, WorkingOn, workingOn } from "./Focus";

export function SeedList({ seeds, onOpen, empty }: { seeds: SeedSummary[]; onOpen: (id: string) => void; empty: string }) {
  if (!seeds.length) return <p className="muted">{empty}</p>;
  return (
    <div className="seed-list">
      {seeds.map((s) => (
        <button key={s.id} className="seed-card" onClick={() => onOpen(s.id)}>
          <div className="seed-card-top">
            <strong className="ellipsis">
              {s.priority === "high" && "⭐ "}
              {s.title || "Untitled"}
            </strong>
            <span className="muted small-text">{formatDay(s.created)}</span>
          </div>
          <Inline className="muted snippet" text={s.snippet} />
          <div className="seed-card-meta">
            {s.open_sprouts > 0 && <span className="pill">🌱 {s.open_sprouts}</span>}
            {s.markers.map((m) => (
              <span key={m} className="marker">
                {m}
              </span>
            ))}
          </div>
        </button>
      ))}
    </div>
  );
}

type Grouping = "time" | "priority" | "due";

/** When a note was last touched, as a heading. */
export function timeBucket(iso: string, now = new Date()): string {
  const d = new Date(iso);
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const days = (start - new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()) / 86_400_000;
  if (days <= 0) return "Today";
  if (days < 7) return "This week";
  if (days < 31) return "This month";
  if (days < 92) return "This quarter";
  return "Older";
}

/** A seed list you can group by when it was touched, priority, or what's due. */
export function GroupedSeedList({ seeds, onOpen, empty }: { seeds: SeedSummary[]; onOpen: (id: string) => void; empty: string }) {
  const [by, setBy] = useState<Grouping>(() => (localStorage.getItem("bloom-grouping") as Grouping) || "time");
  const choose = (g: Grouping) => {
    setBy(g);
    localStorage.setItem("bloom-grouping", g);
  };
  const today = new Date().toISOString().slice(0, 10);
  const week = new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10);
  const groupOf = (s: SeedSummary): string => {
    if (by === "priority") return s.priority === "high" ? "⭐ High" : s.priority === "low" ? "↓ Low" : "Normal";
    if (by === "due") {
      if (!s.next_due) return "Nothing due";
      if (s.next_due < today) return "⏰ Overdue";
      return s.next_due <= week ? "Due this week" : "Due later";
    }
    return timeBucket(s.updated);
  };
  const order: Record<Grouping, string[]> = {
    time: ["Today", "This week", "This month", "This quarter", "Older"],
    priority: ["⭐ High", "Normal", "↓ Low"],
    due: ["⏰ Overdue", "Due this week", "Due later", "Nothing due"],
  };
  const sorted = [...seeds].sort((a, b) => (by === "due" ? (a.next_due ?? "9").localeCompare(b.next_due ?? "9") : b.updated.localeCompare(a.updated)));
  const groups = order[by].map((g) => [g, sorted.filter((s) => groupOf(s) === g)] as const).filter(([, list]) => list.length > 0);
  if (!seeds.length) return <p className="muted">{empty}</p>;
  return (
    <div className="grouped-seeds">
      <div className="segmented group-toggle">
        {(["time", "priority", "due"] as Grouping[]).map((g) => (
          <button key={g} className={by === g ? "on" : ""} onClick={() => choose(g)}>
            {g === "time" ? "🕑 Time" : g === "priority" ? "⭐ Priority" : "⏰ Due"}
          </button>
        ))}
      </div>
      {groups.map(([g, list]) => (
        <div key={g} className="seed-group">
          <h3 className="seed-group-title">
            {g} <span className="muted">· {list.length}</span>
          </h3>
          <SeedList seeds={list} onOpen={onOpen} empty="" />
        </div>
      ))}
    </div>
  );
}

// ------------------------------------------------------------ Today

/** Which of the two ways of using Today you chose, and the day you did. */
const MODE = "bloom:today-mode";
/** When "Not now" on grouping notes runs out. */
const GROUP_LATER = "bloom:group-later";

export function TodayView(props: {
  onOrganize: () => void;
  tree: GardenTree | null;
  onOpen: (id: string) => void;
  onNotesFor: (event: CalendarEvent) => void;
  onNewSeed: () => void;
  onToggleSprout: (s: Sprout, done: boolean) => void;
  onGo: (view: "review" | "thorns" | "practice" | "morning" | "wrapup" | "sprouts" | "inbox") => void;
  attention: Attention | null;
  onTopic: (key: string) => void;
  onChanged: () => void;
}) {
  // No room today, or looking for the next thing? Starts each day heads down.
  const [mode, setModeNow] = useState<"down" | "next">(() => (localStorage.getItem(MODE) === `next ${new Date().toDateString()}` ? "next" : "down"));
  const setMode = (m: "down" | "next") => {
    localStorage.setItem(MODE, m === "next" ? `next ${new Date().toDateString()}` : "");
    setModeNow(m);
  };
  const [more, setMore] = useState(false);
  const [events, setEvents] = useState<CalendarEvent[] | null>(null);
  const [today, setToday] = useState<Today | null>(null);
  const [laterGroup, setLaterGroup] = useState(() => Number(localStorage.getItem(GROUP_LATER) ?? 0) > Date.now());
  useEffect(() => {
    api.upcomingEvents().then(setEvents).catch(() => setEvents([]));
  }, []);
  useEffect(() => {
    api.today().then(setToday).catch(() => undefined);
  }, [props.tree]);

  const recent = [
    ...(props.tree?.seedbed ?? []),
    ...(props.tree?.plots.flatMap((p) => p.beds.flatMap((b) => b.seeds)) ?? []),
  ]
    .sort((a, b) => b.updated.localeCompare(a.updated))
    .slice(0, 5);
  const a = props.attention;
  // Ticked to-dos stay, struck through, until you leave.
  const { rows, toggle } = useLingering(a?.todos ?? [], props.onToggleSprout);
  const todos = rows as RankedTodo[];
  const due = todos.filter((t) => t.group === "due");
  const rest = todos.filter((t) => t.group !== "due" && t.group !== "later" && !t.theirs);
  const working = Boolean(a && (workingOn(a).length > 0 || a.warm.length > 0));
  const onShow = working && a ? workingOn(a).reduce((n, t) => n + Math.min(3, a.todos.filter((x) => x.topic === t.title && x.group === "focus" && !x.theirs).length), 0) : Math.min(6, rest.length);
  const waiting = Math.max(0, (a?.todos ?? []).filter((t) => t.group !== "due").length - onShow);
  // A brand new garden: say what to do first, instead of five empty sections.
  const empty = Boolean(props.tree) && recent.length === 0;
  // New notes only go into topics that exist, so offer to make some once a few pile up.
  const unsorted = (props.tree?.seedbed ?? []).filter((s) => !s.markers.includes("draft")).length;
  const topics = (props.tree?.plots ?? []).some((p) => p.slug !== "one-on-ones" && p.beds.length > 0);
  const hour = new Date().getHours();
  const greeting = hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";

  return (
    <div className="page today">
      <div className="today-head">
        <div>
          <div className="muted">{greeting} 🌱</div>
          <h1>{new Date().toLocaleDateString([], { weekday: "long", month: "long", day: "numeric" })}</h1>
        </div>
        <div className="today-head-actions">
          {empty ? null : hour < 14 ? (
            <button className="ghost" onClick={() => props.onGo("morning")} title="Yesterday, this week, today's meetings and what's due">
              ☀️ Morning brief
            </button>
          ) : (
            <button className="ghost" onClick={() => props.onGo("wrapup")} title="What you did today, and tomorrow's focus">
              🌇 Wrap up my day
            </button>
          )}
          <button onClick={props.onNewSeed}>＋ New note</button>
        </div>
      </div>

      {empty && (
        <section className="today-card start-here">
          <h2>🌱 Start with one note</h2>
          <p>
            Write it however you like: a meeting, a to-do, a half thought. No titles, folders or tags needed. A few minutes after you stop typing, the Gardener names it,
            tags it, and points out anything you said you&apos;d do.
          </p>
          <div className="row-actions">
            <button onClick={props.onNewSeed}>Write your first note</button>
          </div>
          <p className="muted small-text">Write first. Bloom names, files and finds to-dos for you, and you can change any of it.</p>
        </section>
      )}
      {!empty && (
        <div className="segmented today-mode" role="radiogroup" aria-label="What kind of day is it?">
          <button role="radio" aria-checked={mode === "down"} className={mode === "down" ? "on" : ""} title="Only what can’t wait, and what you’re working on" onClick={() => setMode("down")}>
            Heads down
          </button>
          <button role="radio" aria-checked={mode === "next"} className={mode === "next" ? "on" : ""} title="You have room: things to finish, pick back up, or start" onClick={() => setMode("next")}>
            What’s next?
          </button>
        </div>
      )}

      <TwoVersions versions={a?.versions ?? []} onChanged={props.onChanged} />
      {!empty && mode === "next" && <WhatsNext onOpen={props.onOpen} onTopic={props.onTopic} onChanged={props.onChanged} refreshKey={props.attention} />}
      {mode === "next" && (
        <>
      {unsorted >= (topics ? 6 : 4) && !laterGroup && (
        <section className="today-card group-notes">
          <p>
            🧭 <strong>{unsorted} notes have no topic yet.</strong> The Gardener can suggest {topics ? "where they go" : "a few topics to group them under"}. You see the plan first, and nothing moves until you say yes.
          </p>
          <div className="row-actions">
            <button className="small" onClick={props.onOrganize}>Suggest topics</button>
            <button
              className="ghost small"
              onClick={() => {
                localStorage.setItem(GROUP_LATER, String(Date.now() + 7 * 86_400_000));
                setLaterGroup(true);
              }}
            >
              Not now
            </button>
          </div>
        </section>
      )}
        </>
      )}

      {!empty && mode === "down" && (
        <>
          {due.length > 0 && (
            <section className="today-card due">
              <h2>Can’t wait</h2>
              <TodoLines todos={due} onOpen={props.onOpen} onToggle={toggle} showPlace />
            </section>
          )}
          {today && today.reminders.length > 0 && (
            <section className="today-card">
              <h3>🔔 You asked to be reminded</h3>
              <ul className="plain-list">
                {today.reminders.map((r) => {
                  const drop = () => setToday({ ...today, reminders: today.reminders.filter((x) => x.id !== r.id) });
                  return (
                    <li key={r.id} className="reminder-row">
                      <button className="link-button" onClick={() => props.onOpen(r.id)}>
                        {r.title || "Untitled"}
                      </button>
                      <span className="row-actions">
                        <button className="ghost small" title="Done (a repeating reminder moves to its next time)" onClick={() => void api.reminderDone(r.id).then(drop)}>
                          ✓ Done
                        </button>
                        <button className="ghost small" title="Remind me again in an hour" onClick={() => void api.reminderLater(r.id, 60).then(drop)}>
                          ⏰ In an hour
                        </button>
                      </span>
                    </li>
                  );
                })}
              </ul>
            </section>
          )}
          {events && events.length > 0 && (
            <>
              <h2>Today’s meetings</h2>
      <div className="event-list">
        {events?.map((e) => (
          <div key={e.id} className="card event-row">
            <div>
              <div className="event-title">
                {e.is_one_on_one ? "🤝" : "🗓️"} {e.title}
              </div>
              <div className="muted small-text">
                {formatTime(e.start)} – {formatTime(e.end)} · {e.attendees.length} people
              </div>
            </div>
            <button onClick={() => props.onNotesFor(e)}>Take notes</button>
          </div>
        ))}
      </div>

            </>
          )}

          {a && working && (
            <>
              <h2>Working on</h2>
              <WorkingOn attention={a} onOpen={props.onOpen} onTopic={props.onTopic} onToggle={toggle} />
            </>
          )}
          {a && !working && rest.length > 0 && (
            <section className="today-card">
              <h2>Your to-dos</h2>
              <TodoLines todos={rest.slice(0, 6)} onOpen={props.onOpen} onToggle={toggle} showPlace />
            </section>
          )}
          {a && due.length + a.todos.length === 0 && !working && <p className="muted">Nothing is due. Type “[ ]” at the start of a line in a note to make a to-do.</p>}

          <p className="muted small-text can-wait">
            {a && waiting > 0 && (
              <button className="link-button small-text" onClick={() => props.onGo("sprouts")}>
                {waiting} other {waiting === 1 ? "to-do" : "to-dos"} can wait
              </button>
            )}
            {today && (today.suggested ?? 0) > 0 && (
              <button className="link-button small-text" onClick={() => props.onGo("inbox")}>
                {today.suggested} suggested {today.suggested === 1 ? "to-do" : "to-dos"} to look over
              </button>
            )}
          </p>

          <h2>Recent notes</h2>
          <div className="recent-rows">
            {recent.map((n) => (
              <button key={n.id} className="nav-row" onClick={() => props.onOpen(n.id)}>
                <span className="ellipsis"><PrivateMark id={n.id} />{n.title || "Untitled"}</span>
                <span className="muted small-text">{formatDay(n.updated)}</span>
              </button>
            ))}
          </div>

          {today && today.practice.length + today.thorns.length + today.threads.length > 0 && (
            <button className="link-button muted small-text" onClick={() => setMore(!more)}>
              {more ? "Less" : "More for today: things to practice, friction, loose ends"}
            </button>
          )}
          {more && (
            <div className="today-grid">
          {today && today.practice.length > 0 && (
            <section className="today-card practice-today">
              <h2>🔁 Keep practicing</h2>
              <PracticeCard
                key={today.practice[0].key}
                card={today.practice[0]}
                onOpen={props.onOpen}
                onAnswered={() => setToday({ ...today, practice: today.practice.slice(1) })}
              />
              {today.practice.length > 1 && <p className="muted small-text">One more after this.</p>}
              <button className="link-button small-text" onClick={() => props.onGo("practice")}>
                Kept →
              </button>
            </section>
          )}

          {today && (today.thorns.length > 0 || today.threads.length > 0) && (
            <section className="today-card">
              {today.thorns.length > 0 && (
                <>
                  <h2>🌵 Friction</h2>
                  <ul className="plain-list">
                    {today.thorns.map((t) => (
                      <li key={t.key}>
                        <button className="link-button" onClick={() => props.onGo("thorns")}>
                          {t.text}
                        </button>
                      </li>
                    ))}
                  </ul>
                </>
              )}
              {today.threads.length > 0 && (
                <>
                  <h2>🔦 Went quiet</h2>
                  <ul className="plain-list">
                    {today.threads.map((t) => (
                      <li key={t.key}>
                        <button className="link-button" onClick={() => props.onGo("review")}>
                          {t.text}
                        </button>
                        <span className="muted small-text"> · {t.seed_title}</span>
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </section>
          )}

            </div>
          )}
        </>
      )}
    </div>
  );
}

// ------------------------------------------------------------ Bed

export function BedView(props: {
  bed: Bed;
  onOpen: (id: string) => void;
  onNewSeedIn: (bed: BedRef) => void;
  onToggleSprout: (s: Sprout, done: boolean) => void;
  sprouts: Sprout[];
  attention: Attention | null;
  onChanged: () => void;
}) {
  const { bed } = props;
  const key = `${bed.plot}/${bed.slug}`;
  const look = props.attention?.topics.find((t) => t.key === key);
  // "Where you left off" lists the to-dos itself when you come back to something idle.
  const [came] = useState(look && (look.standing === "quiet" || look.standing === "later") ? "idle" : "open");
  useEffect(() => {
    api.visitTopic(key).catch(() => undefined);
  }, [key]);
  const { rows: open, toggle } = useLingering(props.sprouts.filter((s) => s.bed === bed.slug && !s.done), props.onToggleSprout);
  return (
    <div className="page">
      <div className="page-head">
        <div>
          <div className="muted small-text">{bed.kind === "topic" ? "topic" : `${bed.kind.replace(/-/g, " ")} topic`}</div>
          <h1>{bed.title}</h1>
          {bed.description && <p className="muted">{bed.description}</p>}
        </div>
        <button onClick={() => props.onNewSeedIn({ slug: bed.slug, plot: bed.plot, title: bed.title })}>＋ New note here</button>
      </div>
      {look && <FocusControl target={key} standing={look.standing} until={look.until} why={look.why} onChanged={props.onChanged} />}
      {look && <WhereYouLeft key={key} target={key} standing={look.standing} onOpen={props.onOpen} onToggle={props.onToggleSprout} onChanged={props.onChanged} />}
      {look && look.top.length > 1 && (
        <div className="working-notes">
          <span className="muted small-text">You use these most</span>
          {look.top.map((n) => (
            <button key={n.id} className="chip-button" onClick={() => props.onOpen(n.id)}>
              {n.title || "Untitled"}
            </button>
          ))}
        </div>
      )}

      <BedSummaryPanel bedKey={`${bed.plot}/${bed.slug}`} refreshKey={bed.seeds.map((s) => s.updated).join()} />

      {open.length > 0 && came === "open" && (
        <>
          <h2>To-dos</h2>
          <SproutRows sprouts={open} onToggle={toggle} onOpen={props.onOpen} showSeed />
        </>
      )}

      <h2>Notes</h2>
      <GroupedSeedList seeds={bed.seeds} onOpen={props.onOpen} empty="No seeds in this bed yet." />
    </div>
  );
}

// ------------------------------------------------------------ Sprouts

/** How long a bloomed sprout stays on the Sprouts page. */
export const RECENT_BLOOM_DAYS = 14;

const localDay = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

/** The first day (YYYY-MM-DD) that still counts as recently bloomed. */
export function recentBloomSince(now = new Date()) {
  const d = new Date(now);
  d.setDate(d.getDate() - RECENT_BLOOM_DAYS);
  return localDay(d);
}

/** "today", "yesterday", "Tue", or "Dec 3". */
function bloomedLabel(day: string, now = new Date()) {
  const today = localDay(now);
  const y = new Date(now);
  y.setDate(y.getDate() - 1);
  if (day === today) return "today";
  if (day === localDay(y)) return "yesterday";
  const d = new Date(`${day}T12:00:00`);
  const days = (now.getTime() - d.getTime()) / 86400000;
  return days < 7 ? d.toLocaleDateString(undefined, { weekday: "short" }) : d.toLocaleDateString(undefined, { month: "short", day: "numeric", year: d.getFullYear() === now.getFullYear() ? undefined : "numeric" });
}

/** Newest bloom first. */
const byBloom = (a: Sprout, b: Sprout) => (b.done_on ?? "").localeCompare(a.done_on ?? "");

const sproutKey = (s: Sprout) => `${s.seed_id}:${s.line}`;

/** Open sprouts, plus the ones you tick off while you're here: those stay in
 * place, struck through, until you leave the page, so you can work down the
 * list and undo a slip. */
export function useLingering(open: Sprout[], onToggle: (s: Sprout, done: boolean) => void) {
  const [ticked, setTicked] = useState<Map<string, Sprout>>(new Map());
  const order = useRef(new Map<string, number>());
  for (const s of open) if (!order.current.has(sproutKey(s))) order.current.set(sproutKey(s), order.current.size);
  const rows = [...open.filter((s) => !ticked.has(sproutKey(s))), ...ticked.values()].sort((a, b) => order.current.get(sproutKey(a))! - order.current.get(sproutKey(b))!);
  const toggle = (s: Sprout, done: boolean) => {
    setTicked((t) => {
      const next = new Map(t);
      if (done) next.set(sproutKey(s), { ...s, done: true, done_on: localDay(new Date()) });
      else next.delete(sproutKey(s));
      return next;
    });
    onToggle(s, done);
  };
  return { rows, toggle, ticked };
}

function SproutRows(props: {
  sprouts: Sprout[];
  onToggle: (s: Sprout, done: boolean) => void;
  onOpen: (id: string) => void;
  showSeed?: boolean;
}) {
  return (
    <ul className="sprout-list">
      {props.sprouts.map((s) => (
        <li key={`${s.seed_id}:${s.line}`} className={s.done ? "done" : ""}>
          <input type="checkbox" checked={s.done} onChange={(e) => props.onToggle(s, e.target.checked)} />
          <Inline className="sprout-text" text={focusText(s.text)} />
          {s.due && !s.done && <span className="chip chip-date">📅 {relativeDateLabel(s.due)}</span>}
          {s.done && s.done_on && <span className="muted small-text bloomed-on">🌸 {bloomedLabel(s.done_on)}</span>}
          {props.showSeed && (
            <button className="link-button muted" onClick={() => props.onOpen(s.seed_id)}>
              {s.seed_title || "Untitled"}
            </button>
          )}
        </li>
      ))}
    </ul>
  );
}

type TodoTab = "mine" | "others" | "people";

export function SproutsView(props: {
  sprouts: Sprout[];
  attention: Attention | null;
  showDone: boolean;
  setShowDone: (v: boolean) => void;
  onToggle: (s: Sprout, done: boolean) => void;
  onOpen: (id: string) => void;
  onAllBloomed: () => void;
  onChanged: () => void;
}) {
  const { rows, toggle, ticked } = useLingering(props.attention?.todos ?? [], props.onToggle);
  const todos = rows as RankedTodo[];
  const [tab, setTab] = useState<TodoTab>("mine");
  const [shown, setShown] = useState<Record<string, boolean>>({});
  const done = props.sprouts.filter((s) => s.done && !ticked.has(sproutKey(s))).sort(byBloom);
  const mine = todos.filter((t) => !t.theirs);
  const theirs = todos.filter((t) => t.theirs);
  const group = (g: RankedTodo["group"]) => mine.filter((t) => t.group === g);
  const lines = (list: RankedTodo[]) => <TodoLines todos={list} onOpen={props.onOpen} onToggle={toggle} showPlace />;
  // A guess from the words, until you say.
  const whose = (list: RankedTodo[]) => <TodoLines todos={list} onOpen={props.onOpen} onToggle={toggle} showPlace onWhose={props.onChanged} />;
  const people = new Map<string, RankedTodo[]>();
  for (const t of todos) for (const p of t.people) people.set(p, [...(people.get(p) ?? []), t]);

  const section = (g: RankedTodo["group"], title: string, about: string, folded = false) => {
    const list = group(g);
    if (!list.length) return null;
    const open = !folded || shown[g];
    return (
      <section key={g} className={folded ? "todo-folded" : ""}>
        {folded ? (
          <button className="link-button todo-fold" onClick={() => setShown({ ...shown, [g]: !open })}>
            {open ? "▾" : "▸"} {title} · {list.length} <span className="muted small-text">{about}</span>
          </button>
        ) : (
          <h2>
            {title} <span className="muted small-text">{about}</span>
          </h2>
        )}
        {open && lines(list)}
      </section>
    );
  };

  return (
    <div className="page">
      <div className="page-head">
        <h1>To-dos</h1>
        <div className="row">
          <label className="toggle" title={`Ticked off in the last ${RECENT_BLOOM_DAYS} days`}>
            <input type="checkbox" checked={props.showDone} onChange={(e) => props.setShowDone(e.target.checked)} /> Show recently done
          </label>
          <button className="ghost small" onClick={props.onAllBloomed}>
            Everything done
          </button>
        </div>
      </div>
      <div className="segmented">
        {(
          [
            ["mine", `Mine · ${mine.filter((t) => !t.done).length}`],
            ["others", `Waiting on others · ${theirs.filter((t) => !t.done).length}`],
            ["people", "By person"],
          ] as [TodoTab, string][]
        ).map(([k, label]) => (
          <button key={k} className={tab === k ? "on" : ""} onClick={() => setTab(k)}>
            {label}
          </button>
        ))}
      </div>
      {tab === "mine" && (
        <>
          {mine.length === 0 && <p className="muted">No open to-dos. Type [] in any note to make one.</p>}
          {section("due", "Can’t wait", "due in the next three days, or late")}
          {section("focus", "Working on", "in topics you’re on")}
          {section("open", mine.some((t) => t.group === "focus" || t.group === "due") ? "Everything else" : "Open", "")}
          {section("quiet", "Went quiet", "untouched for three weeks or more", true)}
          {section("later", "Not now", "in things you set aside", true)}
        </>
      )}
      {tab === "others" && (theirs.length ? lines(theirs) : <p className="muted">Nobody owes you anything. Start a to-do with “@Sam” or “Sam to…” and it shows here.</p>)}
      {tab === "people" &&
        (people.size ? (
          [...people.entries()]
            .sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]))
            .map(([name, list]) => (
              <section key={name}>
                <h2>{name}</h2>
                {list.some((t) => !t.theirs) && <h3 className="muted">You owe</h3>}
                {whose(list.filter((t) => !t.theirs))}
                {list.some((t) => t.theirs) && <h3 className="muted">Owes you</h3>}
                {whose(list.filter((t) => t.theirs))}
              </section>
            ))
        ) : (
          <p className="muted">No to-dos name anyone yet.</p>
        ))}
      {props.showDone && (
        <div className="recent-blooms">
          <h2>Done in the last 2 weeks</h2>
          {done.length ? <SproutRows sprouts={done} onToggle={props.onToggle} onOpen={props.onOpen} showSeed /> : <p className="muted">Nothing ticked off in the last 2 weeks.</p>}
          <button className="link-button" onClick={props.onAllBloomed}>
            See everything you’ve done →
          </button>
        </div>
      )}
    </div>
  );
}

/** Every sprout ever ticked off, newest first by month, with a filter. */
export function BloomedView(props: {
  onToggle: (s: Sprout, done: boolean) => void;
  onOpen: (id: string) => void;
  onBack: () => void;
  /** Changes when sprouts change elsewhere, to reload. */
  refreshKey: unknown;
}) {
  const [all, setAll] = useState<Sprout[] | null>(null);
  const [filter, setFilter] = useState("");
  useEffect(() => {
    api
      .sprouts(true)
      .then((sp) => setAll(sp.filter((s) => s.done).sort(byBloom)))
      .catch(() => setAll([]));
  }, [props.refreshKey]);

  const words = filter.toLowerCase().split(/\s+/).filter(Boolean);
  const shown = (all ?? []).filter((s) => words.every((w) => `${s.text} ${s.seed_title} ${s.bed ?? ""}`.toLowerCase().includes(w)));
  const months = new Map<string, Sprout[]>();
  for (const s of shown) {
    const key = s.done_on?.slice(0, 7) ?? "";
    months.set(key, [...(months.get(key) ?? []), s]);
  }
  const monthName = (k: string) =>
    k ? new Date(`${k}-15T12:00:00`).toLocaleDateString(undefined, { month: "long", year: "numeric" }) : "Date unknown";

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <button className="link-button muted" onClick={props.onBack}>
            ← To-dos
          </button>
          <h1>🌸 Everything you finished</h1>
          <p className="muted">{all ? `${all.length} to-dos ticked off, newest first.` : "Gathering…"}</p>
        </div>
        <input className="bloomed-filter" placeholder="Filter…" value={filter} onChange={(e) => setFilter(e.target.value)} />
      </div>
      {all && shown.length === 0 && <p className="muted">{all.length ? "Nothing matches." : "Nothing finished yet."}</p>}
      {[...months.entries()].map(([k, list]) => (
        <div key={k}>
          <h2>
            {monthName(k)} <span className="muted small-text">· {list.length}</span>
          </h2>
          <SproutRows sprouts={list} onToggle={props.onToggle} onOpen={props.onOpen} showSeed />
        </div>
      ))}
    </div>
  );
}

// ------------------------------------------------------------ plain lists

export function ListView(props: {
  which: "seedbed" | "harvests" | "compost";
  tree: GardenTree | null;
  onOpen: (id: string) => void;
  onRestore: (id: string) => void;
  onHarvest: () => void;
  onOrganize: () => void;
}) {
  const seeds = props.tree?.[props.which] ?? [];
  const meta = {
    seedbed: { title: "Unsorted", hint: "Notes not sorted yet. The Gardener files a new note into a topic that fits it; new topics come from organizing, which you approve." },
    harvests: { title: "🧺 Reports", hint: "Summaries the Gardener wrote from your recent notes." },
    compost: { title: "🍂 Archive", hint: "Archived notes. They still feed search and links." },
  }[props.which];
  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>{meta.title}</h1>
          <p className="muted">{meta.hint}</p>
        </div>
        {props.which === "seedbed" && seeds.length >= 3 && <button onClick={props.onOrganize}>🧭 Organize these</button>}
        {props.which === "harvests" && <button onClick={props.onHarvest}>Summarize the last 7 days</button>}
      </div>
      {props.which === "seedbed" && seeds.length > 0 && <BedSummaryPanel bedKey="seedbed" refreshKey={seeds.map((s) => s.updated).join()} />}
      {props.which === "compost" ? (
        <div className="seed-list">
          {seeds.map((s) => (
            <div key={s.id} className="seed-card">
              <div className="seed-card-top">
                <strong>{s.title || "Untitled"}</strong>
                <button className="small" onClick={() => props.onRestore(s.id)}>
                  Restore
                </button>
              </div>
              <Inline className="muted snippet" text={s.snippet} />
            </div>
          ))}
          {seeds.length === 0 && <p className="muted">The archive is empty.</p>}
        </div>
      ) : (
        <GroupedSeedList seeds={seeds} onOpen={props.onOpen} empty="Nothing here yet." />
      )}
    </div>
  );
}
