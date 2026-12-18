// Full-page views other than the editor: Today, a Bed, Sprouts and plain lists.

import { PracticeCard } from "./Practice";
import { useEffect, useState } from "react";
import { BedSummaryPanel } from "./Insights";
import { api } from "../lib/api";
import type { Bed, BedRef, CalendarEvent, GardenTree, SeedSummary, Sprout, Today } from "../lib/types";
import { formatDay, formatTime } from "../lib/format";
import { relativeDateLabel } from "../editor/dates";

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
          <div className="muted snippet">{s.snippet}</div>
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
  onGo: (view: "review" | "thorns" | "practice") => void;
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
        <button onClick={props.onNewSeed}>＋ New seed</button>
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
                {today.reminders.map((r) => (
                  <li key={r.id}>
                    <button className="link-button" onClick={() => props.onOpen(r.id)}>
                      {r.title || "Untitled seed"}
                    </button>
                  </li>
                ))}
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
              <p className="snippet muted">{today.rediscover.seed.snippet}</p>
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
  const open = props.sprouts.filter((s) => s.bed === bed.slug && !s.done);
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
          <SproutRows sprouts={open} onToggle={props.onToggleSprout} onOpen={props.onOpen} showSeed />
        </>
      )}

      <h2>Seeds</h2>
      <GroupedSeedList seeds={bed.seeds} onOpen={props.onOpen} empty="No seeds in this bed yet." />
    </div>
  );
}

// ------------------------------------------------------------ Sprouts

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
          <span className="sprout-text">{s.text}</span>
          {s.due && <span className="chip chip-date">📅 {relativeDateLabel(s.due)}</span>}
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
}) {
  const groups = new Map<string, Sprout[]>();
  for (const s of props.sprouts) {
    const key = s.bed ?? "Seedbed";
    groups.set(key, [...(groups.get(key) ?? []), s]);
  }
  // Due-dated sprouts first, soonest at the top.
  const byDue = (a: Sprout, b: Sprout) => (a.due ?? "9999").localeCompare(b.due ?? "9999");

  return (
    <div className="page">
      <div className="page-head">
        <h1>🌱 Sprouts</h1>
        <label className="toggle">
          <input type="checkbox" checked={props.showDone} onChange={(e) => props.setShowDone(e.target.checked)} /> Show bloomed
        </label>
      </div>
      {props.sprouts.length === 0 && (
        <p className="muted">No open sprouts. Type [] in any seed to plant one.</p>
      )}
      {[...groups.entries()].map(([bed, list]) => (
        <div key={bed}>
          <h2>{bed === "Seedbed" ? "Seedbed" : `#${bed}`}</h2>
          <SproutRows sprouts={list.sort(byDue)} onToggle={props.onToggle} onOpen={props.onOpen} showSeed />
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
              <div className="muted snippet">{s.snippet}</div>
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
