// Full-page views other than the editor: Today, a Bed, Sprouts and plain lists.

import { useEffect, useState } from "react";
import { api } from "../lib/api";
import type { Bed, BedRef, CalendarEvent, GardenTree, SeedSummary, Sprout } from "../lib/types";
import { formatDay, formatTime } from "../lib/format";
import { relativeDateLabel } from "../editor/dates";

function SeedList({ seeds, onOpen, empty }: { seeds: SeedSummary[]; onOpen: (id: string) => void; empty: string }) {
  if (!seeds.length) return <p className="muted">{empty}</p>;
  return (
    <div className="seed-list">
      {seeds.map((s) => (
        <button key={s.id} className="seed-card" onClick={() => onOpen(s.id)}>
          <div className="seed-card-top">
            <strong className="ellipsis">{s.title || "Untitled seed"}</strong>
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

// ------------------------------------------------------------ Today

export function TodayView(props: {
  tree: GardenTree | null;
  onOpen: (id: string) => void;
  onNotesFor: (event: CalendarEvent) => void;
  onNewSeed: () => void;
}) {
  const [events, setEvents] = useState<CalendarEvent[] | null>(null);
  useEffect(() => {
    api.upcomingEvents().then(setEvents).catch(() => setEvents([]));
  }, []);

  const recent = [
    ...(props.tree?.seedbed ?? []),
    ...(props.tree?.plots.flatMap((p) => p.beds.flatMap((b) => b.seeds)) ?? []),
  ]
    .sort((a, b) => b.updated.localeCompare(a.updated))
    .slice(0, 8);

  return (
    <div className="page">
      <h1>{new Date().toLocaleDateString([], { weekday: "long", month: "long", day: "numeric" })}</h1>

      <h2>Today's meetings</h2>
      {events === null && <p className="muted">Checking your calendar…</p>}
      {events?.length === 0 && (
        <p className="muted">No meetings found. Connect Google Calendar in the Almanac to see them here.</p>
      )}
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
      <button className="ghost" onClick={props.onNewSeed}>
        ＋ Start a blank seed
      </button>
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

      {open.length > 0 && (
        <>
          <h2>Open sprouts</h2>
          <SproutRows sprouts={open} onToggle={props.onToggleSprout} onOpen={props.onOpen} showSeed />
        </>
      )}

      <h2>Seeds</h2>
      <SeedList seeds={bed.seeds} onOpen={props.onOpen} empty="No seeds in this bed yet." />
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
        <SeedList seeds={seeds} onOpen={props.onOpen} empty="Nothing here yet." />
      )}
    </div>
  );
}
