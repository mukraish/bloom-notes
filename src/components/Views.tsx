// Full-page views other than the editor: Today, a Bed, Sprouts and plain lists.

import { focusText } from "../lib/wrapup";
import { PracticeCard } from "./Practice";
import { useEffect, useRef, useState } from "react";
import { BedSummaryPanel } from "./Insights";
import { api } from "../lib/api";
import type { Bed, BedRef, CalendarEvent, GardenTree, SeedSummary, Sprout, Today } from "../lib/types";
import { formatDay, formatTime } from "../lib/format";
import { relativeDateLabel } from "../editor/dates";
import { Inline } from "./Rich";

export function SeedList({ seeds, onOpen, empty }: { seeds: SeedSummary[]; onOpen: (id: string) => void; empty: string }) {
  if (!seeds.length) return <p className="muted">{empty}</p>;
  return (
    <div className="seed-list">
      {seeds.map((s) => (
        <button key={s.id} className="seed-card" onClick={() => onOpen(s.id)}>
          <div className="seed-card-top">
            <strong className="ellipsis">
              {s.priority === "high" && "⭐ "}
              {s.title || "Untitled seed"}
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

export function TodayView(props: {
  tree: GardenTree | null;
  onOpen: (id: string) => void;
  onNotesFor: (event: CalendarEvent) => void;
  onNewSeed: () => void;
  onToggleSprout: (s: Sprout, done: boolean) => void;
  onGo: (view: "review" | "thorns" | "practice" | "morning" | "wrapup") => void;
  onMulch: (id: string) => void;
}) {
  const [events, setEvents] = useState<CalendarEvent[] | null>(null);
  const [today, setToday] = useState<Today | null>(null);
  const [skipRediscover, setSkipRediscover] = useState(false);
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
  const todayIso = new Date().toISOString().slice(0, 10);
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
          {hour < 14 ? (
            <button className="ghost" onClick={() => props.onGo("morning")} title="Yesterday, this week, today's meetings and what's due">
              ☀️ Morning brief
            </button>
          ) : (
            <button className="ghost" onClick={() => props.onGo("wrapup")} title="What you did today, and tomorrow's focus">
              🌇 Wrap up my day
            </button>
          )}
          <button onClick={props.onNewSeed}>＋ New seed</button>
        </div>
      </div>

      {today && today.due.length > 0 && (
        <section className="today-card due">
          <h2>⏰ Promised and coming due</h2>
          <ul className="due-list">
            {today.due.map((d) => {
              const overdue = (d.due ?? "") < todayIso;
              return (
                <li key={`${d.seed_id}-${d.line}`} className={overdue ? "overdue" : ""}>
                  <input type="checkbox" onChange={(e) => props.onToggleSprout(d, e.target.checked)} />
                  <div>
                    <div>{d.text}</div>
                    <button className="link-button small-text" onClick={() => props.onOpen(d.seed_id)}>
                      {d.seed_title || "Untitled seed"}
                    </button>
                  </div>
                  <span className={`due-pill ${overdue ? "overdue" : ""}`}>{overdue ? "overdue · " : ""}{relativeDateLabel(d.due ?? "")}</span>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      <div className="today-grid">
        <section className="today-card">
          <h2>🎯 Focus today</h2>
          {!today ? (
            <p className="muted">Reading your garden…</p>
          ) : today.focus.length === 0 ? (
            <p className="muted">Nothing is pressing. A good day to tend something you care about, or to clear Review.</p>
          ) : (
            <ol className="focus-list">
              {today.focus.map((f) => (
                <li key={f.seed.id}>
                  <button className="link-button focus-title" onClick={() => props.onOpen(f.seed.id)}>
                    {f.seed.priority === "high" && "⭐ "}
                    {f.seed.title || "Untitled seed"}
                  </button>
                  <div className="muted small-text">{f.why.join(" · ")}</div>
                </li>
              ))}
            </ol>
          )}
          {today && today.reminders.length > 0 && (
            <>
              <h3>🔔 You asked to be reminded</h3>
              <ul className="plain-list">
                {today.reminders.map((r) => {
                  const drop = () => setToday({ ...today, reminders: today.reminders.filter((x) => x.id !== r.id) });
                  return (
                    <li key={r.id} className="reminder-row">
                      <button className="link-button" onClick={() => props.onOpen(r.id)}>
                        {r.title || "Untitled seed"}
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
            </>
          )}
        </section>

        <div className="today-side">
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
                Cuttings →
              </button>
            </section>
          )}
          {today?.rediscover && !skipRediscover && (
            <section className="today-card rediscover">
              <h2>🌾 Rediscover</h2>
              <p className="muted small-text">Quiet for {today.rediscover.days_quiet} days. Does it still need tending?</p>
              <button className="link-button focus-title" onClick={() => props.onOpen(today.rediscover!.seed.id)}>
                {today.rediscover.seed.title || "Untitled seed"}
              </button>
              <p className="snippet muted"><Inline text={today.rediscover.seed.snippet} /></p>
              <div className="row-actions">
                <button className="small" onClick={() => props.onOpen(today.rediscover!.seed.id)}>
                  ☀️ Tend it
                </button>
                <button
                  className="ghost small"
                  onClick={() => {
                    props.onMulch(today.rediscover!.seed.id);
                    setSkipRediscover(true);
                  }}
                >
                  🌾 Rest it
                </button>
                <button className="ghost small" onClick={() => setSkipRediscover(true)}>
                  Still fine
                </button>
              </div>
            </section>
          )}
          {today && (today.thorns.length > 0 || today.threads.length > 0) && (
            <section className="today-card">
              {today.thorns.length > 0 && (
                <>
                  <h2>🌵 Thorns</h2>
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
      </div>

      <h2>Today's meetings</h2>
      {events === null && <p className="muted">Checking your calendar…</p>}
      {events?.length === 0 && <p className="muted">No meetings found. Connect Google Calendar in the Almanac to see them here.</p>}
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

      <h2>Recently tended</h2>
      <SeedList seeds={recent} onOpen={props.onOpen} empty="Nothing planted yet." />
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
}) {
  const { bed } = props;
  const { rows: open, toggle } = useLingering(props.sprouts.filter((s) => s.bed === bed.slug && !s.done), props.onToggleSprout);
  return (
    <div className="page">
      <div className="page-head">
        <div>
          <div className="muted small-text">{bed.kind.replace(/-/g, " ")} bed</div>
          <h1>{bed.title}</h1>
          {bed.description && <p className="muted">{bed.description}</p>}
        </div>
        <button onClick={() => props.onNewSeedIn({ slug: bed.slug, plot: bed.plot, title: bed.title })}>
          ＋ New seed here
        </button>
      </div>

      <BedSummaryPanel bedKey={`${bed.plot}/${bed.slug}`} refreshKey={bed.seeds.map((s) => s.updated).join()} />

      {open.length > 0 && (
        <>
          <h2>Open sprouts</h2>
          <SproutRows sprouts={open} onToggle={toggle} onOpen={props.onOpen} showSeed />
        </>
      )}

      <h2>Seeds</h2>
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
              {s.seed_title || "Untitled seed"}
            </button>
          )}
        </li>
      ))}
    </ul>
  );
}

export function SproutsView(props: {
  sprouts: Sprout[];
  showDone: boolean;
  setShowDone: (v: boolean) => void;
  onToggle: (s: Sprout, done: boolean) => void;
  onOpen: (id: string) => void;
  onAllBloomed: () => void;
}) {
  const { rows: open, toggle, ticked } = useLingering(props.sprouts.filter((s) => !s.done), props.onToggle);
  const bloomed = props.sprouts.filter((s) => s.done && !ticked.has(sproutKey(s))).sort(byBloom);
  const groups = new Map<string, Sprout[]>();
  for (const s of open) {
    const key = s.bed ?? "Seedbed";
    groups.set(key, [...(groups.get(key) ?? []), s]);
  }
  // Due-dated sprouts first, soonest at the top.
  const byDue = (a: Sprout, b: Sprout) => (a.due ?? "9999").localeCompare(b.due ?? "9999");

  return (
    <div className="page">
      <div className="page-head">
        <h1>🌱 Sprouts</h1>
        <div className="row">
          <label className="toggle" title={`Sprouts you ticked off in the last ${RECENT_BLOOM_DAYS} days`}>
            <input type="checkbox" checked={props.showDone} onChange={(e) => props.setShowDone(e.target.checked)} /> Show recently bloomed
          </label>
          <button className="ghost small" onClick={props.onAllBloomed}>
            🌸 Everything that bloomed
          </button>
        </div>
      </div>
      {open.length === 0 && <p className="muted">No open sprouts. Type [] in any seed to plant one.</p>}
      {[...groups.entries()].map(([bed, list]) => (
        <div key={bed}>
          <h2>{bed === "Seedbed" ? "Seedbed" : `#${bed}`}</h2>
          <SproutRows sprouts={list.sort(byDue)} onToggle={toggle} onOpen={props.onOpen} showSeed />
        </div>
      ))}
      {props.showDone && (
        <div className="recent-blooms">
          <h2>🌸 Bloomed in the last 2 weeks</h2>
          {bloomed.length ? (
            <SproutRows sprouts={bloomed} onToggle={props.onToggle} onOpen={props.onOpen} showSeed />
          ) : (
            <p className="muted">Nothing ticked off in the last 2 weeks.</p>
          )}
          <button className="link-button" onClick={props.onAllBloomed}>
            See everything that ever bloomed →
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
            ← Sprouts
          </button>
          <h1>🌸 Everything that bloomed</h1>
          <p className="muted">{all ? `${all.length} sprouts ticked off, newest first.` : "Gathering…"}</p>
        </div>
        <input className="bloomed-filter" placeholder="Filter…" value={filter} onChange={(e) => setFilter(e.target.value)} />
      </div>
      {all && shown.length === 0 && <p className="muted">{all.length ? "Nothing matches." : "Nothing has bloomed yet."}</p>}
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
}) {
  const seeds = props.tree?.[props.which] ?? [];
  const meta = {
    seedbed: { title: "Seedbed", hint: "Seeds the Gardener hasn't sorted into a bed yet." },
    harvests: { title: "🧺 Harvests", hint: "Summaries the Gardener wrote from your recent seeds." },
    compost: { title: "🍂 Compost", hint: "Archived seeds. They still feed search and vines." },
  }[props.which];
  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>{meta.title}</h1>
          <p className="muted">{meta.hint}</p>
        </div>
        {props.which === "harvests" && <button onClick={props.onHarvest}>Harvest the last 7 days</button>}
      </div>
      {props.which === "seedbed" && seeds.length > 0 && <BedSummaryPanel bedKey="seedbed" refreshKey={seeds.map((s) => s.updated).join()} />}
      {props.which === "compost" ? (
        <div className="seed-list">
          {seeds.map((s) => (
            <div key={s.id} className="seed-card">
              <div className="seed-card-top">
                <strong>{s.title || "Untitled seed"}</strong>
                <button className="small" onClick={() => props.onRestore(s.id)}>
                  Restore
                </button>
              </div>
              <Inline className="muted snippet" text={s.snippet} />
            </div>
          ))}
          {seeds.length === 0 && <p className="muted">The compost heap is empty.</p>}
        </div>
      ) : (
        <GroupedSeedList seeds={seeds} onOpen={props.onOpen} empty="Nothing here yet." />
      )}
    </div>
  );
}
