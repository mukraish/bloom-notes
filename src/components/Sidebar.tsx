import { useState, createContext, useContext } from "react";
import { PrivateMark } from "./PrivateMark";
import { api } from "../lib/api";
import type { Attention, GardenTree, OrganizeJob, SeedSummary , TopicLook } from "../lib/types";
import { duration } from "./Strategies";
import { daysAgo, workingOn } from "./Focus";

export type View =
  | { kind: "today" }
  | { kind: "seed"; id: string }
  | { kind: "bed"; plot: string; bed: string }
  | { kind: "field"; plot: string }
  | { kind: "sprouts" }
  | { kind: "bloomed" }
  | { kind: "recap" }
  | { kind: "morning" }
  | { kind: "wrapup" }
  | { kind: "guide"; topic?: string }
  | { kind: "garden" }
  | { kind: "insights" }
  | { kind: "ask"; id?: string }
  | { kind: "review" }
  | { kind: "inbox" }
  | { kind: "vines" }
  | { kind: "ideas" }
  | { kind: "talking" }
  | { kind: "thorns" }
  | { kind: "workflows" }
  | { kind: "practice" }
  | { kind: "farmers" }
  | { kind: "farmer"; id: string }
  | { kind: "themes" }
  | { kind: "theme"; slug: string }
  | { kind: "list"; which: "seedbed" | "harvests" | "compost" };

interface Props {
  tree: GardenTree | null;
  /** Something was moved by dragging: load the garden again. */
  onChanged?: () => void;
  attention?: Attention | null;
  /** A report being written, or one that just got done. */
  report?: { state: "writing" | "ready"; title: string; id?: string } | null;
  onReport?: () => void;
  view: View;
  sproutCount: number;
  nudgeCount: number;
  onNavigate: (view: View) => void;
  threadCount?: number;
  thornCount?: number;
  onNewSeed: () => void;
  onForage: () => void;
  onAlmanac: () => void;
  organize?: OrganizeJob | null;
  practiceCount?: number;
  /** Suggestions waiting in From the Gardener. */
  inboxCount?: number;
}

/** Where every 1:1 lives (see garden.rs). */
export const ONE_ON_ONE_PLOT = "one-on-ones";
export const ONE_ON_ONE_BED = "one-on-ones";

/** Sidebar links, grouped: your work (recaps, views of it), then people & lists. */
const NAV = {
  today: { icon: "☀️", label: "Today" },
  inbox: { icon: "📬", label: "From the Gardener" },
  review: { icon: "🔦", label: "Review", plain: "went quiet" },
  thorns: { icon: "🌵", label: "Friction" },
  workflows: { icon: "🧰", label: "Workflows" },
  practice: { icon: "🪴", label: "Kept", plain: "to keep" },
  garden: { icon: "🌻", label: "Garden", plain: "a map" },
  insights: { icon: "📊", label: "Insights" },
  ask: { icon: "🌿", label: "Ask" },
  vines: { icon: "🪢", label: "Links" },
  ideas: { icon: "💡", label: "Ideas" },
  talking: { icon: "🗣", label: "Talking points" },
  farmers: { icon: "🧑‍🌾", label: "People" },
  themes: { icon: "🏷️", label: "Tags" },
  sprouts: { icon: "🌱", label: "To-dos" },
} satisfies Record<string, { icon: string; label: string; plain?: string }>;
type NavKey = keyof typeof NAV;
const WORK: NavKey[] = ["today", "sprouts", "inbox", "ask", "talking", "farmers"];
const MORE: NavKey[] = ["garden", "review", "thorns", "ideas", "practice", "insights", "vines", "themes"];

function readUses(): Record<string, number> {
  try {
    return JSON.parse(localStorage.getItem("bloom-nav-uses") ?? "{}");
  } catch {
    return {};
  }
}

/** Counts a visit, fading older ones so what you use lately wins. */
function recordUse(key: NavKey) {
  const uses = readUses();
  for (const k of Object.keys(uses)) uses[k] *= 0.97;
  uses[key] = (uses[key] ?? 0) + 1;
  localStorage.setItem("bloom-nav-uses", JSON.stringify(uses));
}

function NavSection(props: { id: string; title: string; collapsed?: boolean; onToggle: (id: string) => void; children: React.ReactNode }) {
  return (
    <div className="nav-section">
      <button className="nav-section-title" onClick={() => props.onToggle(props.id)}>
        <span className="caret">{props.collapsed ? "▸" : "▾"}</span> {props.title}
      </button>
      {!props.collapsed && <div className="nav-group">{props.children}</div>}
    </div>
  );
}

// Dragging in the sidebar: a note onto a topic files it there (or back to
// Unsorted); a topic into Working on puts it in focus, onto Notes takes it
// out, onto Not now sets it aside; a note into Working on puts it in focus.
const NOTE = "application/x-bloom-note";
const TOPIC = "application/x-bloom-topic";
type Dragged = { note: string; topic: string };
type Dnd = {
  dragging: "note" | "topic" | null;
  /** Props for something you can drag. */
  drag: (kind: "note" | "topic", value: string) => Partial<React.HTMLAttributes<HTMLElement>> & { draggable: boolean };
  /** Props for somewhere to drop, and the class that lights it up. */
  zone: (id: string, accepts: ("note" | "topic")[], onDrop: (d: Dragged) => void) => Partial<React.HTMLAttributes<HTMLElement>>;
  lit: (id: string) => string;
};
const DndContext = createContext<Dnd | null>(null);
const ChangedContext = createContext<() => void>(() => undefined);

function useDnd(changed: () => void): Dnd {
  const [dragging, setDragging] = useState<"note" | "topic" | null>(null);
  const [at, setAt] = useState<string | null>(null);
  const done = () => {
    setDragging(null);
    setAt(null);
  };
  return {
    dragging,
    drag: (kind, value) => ({
      draggable: true,
      onDragStart: (e) => {
        e.dataTransfer.setData(kind === "note" ? NOTE : TOPIC, value);
        e.dataTransfer.effectAllowed = "move";
        // After the drag has started: changing the sidebar during dragstart cancels it.
        window.setTimeout(() => setDragging(kind), 0);
      },
      onDragEnd: done,
    }),
    zone: (id, accepts, onDrop) => ({
      onDragOver: (e) => {
        const types = Array.from(e.dataTransfer.types);
        if (!accepts.some((k) => types.includes(k === "note" ? NOTE : TOPIC))) return;
        e.preventDefault();
        e.stopPropagation();
        e.dataTransfer.dropEffect = "move";
        if (at !== id) setAt(id);
      },
      onDragLeave: (e) => {
        if (!(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node | null)) setAt((a) => (a === id ? null : a));
      },
      onDrop: (e) => {
        const d = { note: e.dataTransfer.getData(NOTE), topic: e.dataTransfer.getData(TOPIC) };
        if (!d.note && !d.topic) return;
        e.preventDefault();
        e.stopPropagation();
        done();
        onDrop(d);
        window.setTimeout(changed, 50);
      },
    }),
    lit: (id) => (at === id ? "drop-here" : ""),
  };
}

// A topic's notes, opened right in the sidebar (▸), remembered between visits.
type Shelf = {
  seedsOf: (key: string) => SeedSummary[];
  isOpen: (key: string) => boolean;
  toggle: (key: string) => void;
  seedActive: (id: string) => boolean;
  openSeed: (id: string) => void;
  openTopic: (key: string) => void;
};
const ShelfContext = createContext<Shelf | null>(null);
const SHOWN = 8;

/** ▸ beside a topic: shows its notes underneath. */
function Opener({ k, n }: { k: string; n: number }) {
  const shelf = useContext(ShelfContext);
  if (!shelf || n === 0) return <span className="opener-space" />;
  const open = shelf.isOpen(k);
  return (
    <button className="opener" aria-expanded={open} aria-label={open ? "Hide its notes" : "Show its notes"} title={open ? "Hide its notes" : `Show its ${n} notes`} onClick={() => shelf.toggle(k)}>
      {open ? "▾" : "▸"}
    </button>
  );
}

/** A topic's notes, newest first, when it's open. */
function TopicNotes({ k }: { k: string }) {
  const shelf = useContext(ShelfContext);
  const dnd = useContext(DndContext);
  if (!shelf?.isOpen(k)) return null;
  const seeds = [...shelf.seedsOf(k)].sort((a, b) => b.updated.localeCompare(a.updated));
  if (!seeds.length) return null;
  return (
    <div className="topic-notes">
      {seeds.slice(0, SHOWN).map((s) => (
        <button key={s.id} {...dnd?.drag("note", s.id)} title="Drag onto another topic to move it" className={`nav-row seed-row ${shelf.seedActive(s.id) ? "active" : ""}`} onClick={() => shelf.openSeed(s.id)}>
          <span className="ellipsis">
            <PrivateMark id={s.id} />
            {s.title || "Untitled"}
          </span>
          {s.open_sprouts > 0 && <span className="count" title="Open to-dos">{s.open_sprouts}</span>}
        </button>
      ))}
      {seeds.length > SHOWN && (
        <button className="nav-row seed-row muted" onClick={() => shelf.openTopic(k)}>
          <span>{seeds.length - SHOWN} more…</span>
        </button>
      )}
    </div>
  );
}

const say = (msg: string) => window.dispatchEvent(new CustomEvent("bloom:toast", { detail: msg }));
const after = (p: Promise<unknown>, msg: string, changed: () => void) =>
  p.then(() => {
    say(msg);
    changed();
  }).catch((e) => say(`Couldn't move it: ${e}`));

const isMac =
  typeof navigator !== "undefined" && /Mac/.test(navigator.platform);
export const MOD = isMac ? "⌘" : "Ctrl+";

export function Sidebar({
  tree,
  attention,
  report,
  onReport,
  view,
  sproutCount,
  nudgeCount,
  threadCount = 0,
  thornCount = 0,
  onNavigate,
  onNewSeed,
  onForage,
  onAlmanac,
  organize,
  practiceCount = 0,
  inboxCount = 0,
  onChanged = () => undefined,
}: Props) {
  const dnd = useDnd(onChanged);
  const [openTopics, setOpenTopics] = useState<string[]>(() => JSON.parse(localStorage.getItem("bloom-open-topics") ?? "[]"));
  const shelf: Shelf = {
    seedsOf: (key) => {
      const [p, b] = key.split("/");
      return tree?.plots.find((x) => x.slug === p)?.beds.find((x) => x.slug === b)?.seeds ?? [];
    },
    isOpen: (key) => openTopics.includes(key),
    toggle: (key) =>
      setOpenTopics((o) => {
        const next = o.includes(key) ? o.filter((x) => x !== key) : [...o, key];
        localStorage.setItem("bloom-open-topics", JSON.stringify(next));
        return next;
      }),
    seedActive: (id) => view.kind === "seed" && view.id === id,
    openSeed: (id) => onNavigate({ kind: "seed", id }),
    openTopic: (key) => {
      const [plot, bed] = key.split("/");
      onNavigate({ kind: "bed", plot, bed });
    },
  };
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [closed, setClosed] = useState<Record<string, boolean>>(() => ({ more: true, ...JSON.parse(localStorage.getItem("bloom-nav-closed") ?? "{}") }));
  const toggle = (id: string) =>
    setClosed((c) => {
      const next = { ...c, [id]: !c[id] };
      localStorage.setItem("bloom-nav-closed", JSON.stringify(next));
      return next;
    });
  // The main list stays put, so your hand learns it. More views puts the ones you use first.
  const [uses] = useState(readUses);
  const ordered = (keys: NavKey[]) => [...keys].sort((a, b) => (uses[b] ?? 0) - (uses[a] ?? 0) || keys.indexOf(a) - keys.indexOf(b));
  const active = (v: View) => JSON.stringify(v) === JSON.stringify(view);
  const counts: Partial<Record<NavKey, { n: number; tone?: string; title?: string }>> = {
    garden: { n: nudgeCount, tone: "attention", title: `${nudgeCount} notes need a look` },
    review: { n: threadCount, tone: "warn" },
    inbox: { n: inboxCount, title: `${inboxCount} suggestions waiting for a yes or no` },
    thorns: { n: thornCount, tone: "warn" },
    practice: { n: practiceCount, tone: "attention", title: `${practiceCount} to review` },
    sprouts: { n: sproutCount },
  };
  const render = (key: NavKey) => {
    const item: { icon: string; label: string; plain?: string } = NAV[key];
    const c = counts[key];
    return (
      <button
        key={key}
        className={`nav-row ${active({ kind: key } as View) ? "active" : ""}`}
        title={c?.n ? c.title : undefined}
        onClick={() => {
          recordUse(key);
          onNavigate({ kind: key } as View);
        }}
      >
        <span>
          {item.icon} {item.label}
          {item.plain && <span className="nav-plain"> {item.plain}</span>}
        </span>
        {c && c.n > 0 && <span className={`count ${c.tone ?? ""}`}>{c.n}</span>}
      </button>
    );
  };
  const seedActive = (id: string) => view.kind === "seed" && view.id === id;

  // What you're on leads; what you set aside or let go quiet folds away.
  const leading = attention ? workingOn(attention) : [];
  const loose = (attention?.warm ?? []).slice(0, 4);
  const aside = (standing: "later" | "quiet") => (attention?.topics ?? []).filter((t) => t.standing === standing);
  const elsewhere = new Set([...leading, ...aside("later"), ...aside("quiet")].map((t) => t.key));
  const plots = (tree?.plots ?? [])
    .filter((p) => p.slug !== ONE_ON_ONE_PLOT)
    .map((p) => ({ ...p, beds: p.beds.filter((b) => !elsewhere.has(`${p.slug}/${b.slug}`)) }))
    .filter((p) => p.beds.length > 0);

  // 1:1s have one bed of their own, shown apart from your fields.
  const oneOnOnes = tree?.plots.find((p) => p.slug === ONE_ON_ONE_PLOT)?.beds.find((b) => b.slug === ONE_ON_ONE_BED);
  // Drafts: started (often from a template) but not saved yet, wherever they're filed.
  const drafts = [...(tree?.seedbed ?? []), ...(tree?.plots ?? []).flatMap((p) => p.beds.flatMap((b) => b.seeds))].filter((s) => s.markers.includes("draft"));

  return (
    <DndContext.Provider value={dnd}>
    <ChangedContext.Provider value={onChanged}>
    <ShelfContext.Provider value={shelf}>
    <nav className="sidebar">
      <div className="brand" data-tauri-drag-region>
        {/* The window drags from the strip around it; the name itself opens the recap. */}
        <span className="brand-name clickable" role="button" tabIndex={0} onClick={() => onNavigate({ kind: "recap" })} onKeyDown={(e) => e.key === "Enter" && onNavigate({ kind: "recap" })} title="Your garden so far">
          <span className="brand-mark">🌼</span> Bloom Notes
        </span>
      </div>

      <button className="new-seed" onClick={onNewSeed}>
        <span>＋ New note</span>
        <kbd>{MOD}N</kbd>
      </button>
      <button className="nav-row" onClick={onForage}>
        <span>🔍 Search</span>
        <kbd>{MOD}⇧F</kbd>
      </button>

      <div className="nav-scroll">
        <NavSection id="work" title="Your work" collapsed={closed.work} onToggle={toggle}>
          {WORK.map(render)}
        </NavSection>

        {(leading.length > 0 || loose.length > 0 || dnd.dragging) && (
          <div
            className={`drop-zone ${dnd.lit("focus")}`}
            {...dnd.zone("focus", ["note", "topic"], (d) =>
              d.topic
                ? after(api.setFocus(d.topic, "now", null, null), "🎯 In focus: it's in Working on.", onChanged)
                : after(api.setFocus(d.note, "now", null, null), "🎯 That note is in focus.", onChanged),
            )}
          >
          <NavSection id="focus" title="Working on" collapsed={closed.focus} onToggle={toggle}>
            {dnd.dragging && leading.length + loose.length === 0 && <div className="drop-hint">Drop here to work on it</div>}
            {leading.map((t) => (
              <TopicRow key={t.key} topic={t} view={view} onNavigate={onNavigate} lead />
            ))}
            {loose.map((n) => (
              <button key={n.id} {...dnd.drag("note", n.id)} className={`nav-row seed-row ${seedActive(n.id) ? "active" : ""}`} onClick={() => onNavigate({ kind: "seed", id: n.id })}>
                <span className="ellipsis"><PrivateMark id={n.id} />{n.title || "Untitled"}</span>
              </button>
            ))}
          </NavSection>
          </div>
        )}

        <div
          className={`drop-zone ${dnd.lit("notes")}`}
          {...dnd.zone("notes", ["topic"], (d) => {
            const t = attention?.topics.find((x) => x.key === d.topic);
            if (t && t.standing !== "focus" && t.standing !== "later") {
              say("It's in Working on because you keep coming back to it. Drag it to Not now to set it aside.");
              return;
            }
            void after(api.setFocus(d.topic, null, null, null), "Back with your other notes.", onChanged);
          })}
        >
        <NavSection id="notes" title="Notes" collapsed={closed.notes} onToggle={toggle}>
          {drafts.length > 0 && (
            <Section title="Drafts" hint="Not saved yet: the Gardener leaves them alone" seeds={drafts} onTitle={() => onNavigate({ kind: "seed", id: drafts[0].id })} seedActive={seedActive} onSeed={(id) => onNavigate({ kind: "seed", id })} />
          )}
          {oneOnOnes && (
            <button
              {...dnd.zone("bed:1on1", ["note"], (d) => after(api.moveSeed(d.note, ONE_ON_ONE_PLOT, ONE_ON_ONE_BED), "Filed in 1:1s.", onChanged))}
              className={`nav-row bed-row one-on-ones-row ${dnd.lit("bed:1on1")} ${active({ kind: "bed", plot: ONE_ON_ONE_PLOT, bed: ONE_ON_ONE_BED }) ? "active" : ""}`}
              title="Every 1:1, kept apart from your projects"
              onClick={() => onNavigate({ kind: "bed", plot: ONE_ON_ONE_PLOT, bed: ONE_ON_ONE_BED })}
            >
              <span>🤝 1:1s</span>
              <span className="count">{oneOnOnes.seeds.length}</span>
            </button>
          )}
          {plots.map((plot) => (
            <div className="plot" key={plot.slug}>
              <div className={`plot-head ${active({ kind: "field", plot: plot.slug }) ? "active" : ""}`}>
                <button
                  className="plot-title plot-caret"
                  aria-label={collapsed[plot.slug] ? `Show ${plot.title}` : `Hide ${plot.title}`}
                  onClick={() => setCollapsed((c) => ({ ...c, [plot.slug]: !c[plot.slug] }))}
                >
                  <span className="caret">{collapsed[plot.slug] ? "▸" : "▾"}</span>
                </button>
                <button className="plot-title plot-name" title={`Open ${plot.title}: summary, to-dos, people and notes`} onClick={() => onNavigate({ kind: "field", plot: plot.slug })}>
                  {plot.title}
                </button>
              </div>
              {!collapsed[plot.slug] &&
                plot.beds.map((bed) => (
                  <div key={bed.slug}>
                  <div className="bed-line">
                  <Opener k={`${plot.slug}/${bed.slug}`} n={bed.seeds.length} />
                  <button
                    {...dnd.drag("topic", `${plot.slug}/${bed.slug}`)}
                    {...dnd.zone(`bed:${plot.slug}/${bed.slug}`, ["note"], (d) => after(api.moveSeed(d.note, plot.slug, bed.slug), `Filed in ${bed.title}.`, onChanged))}
                    title="Drag a note here to file it. Drag the topic to Working on to focus on it."
                    className={`nav-row bed-row ${dnd.lit(`bed:${plot.slug}/${bed.slug}`)} ${active({ kind: "bed", plot: plot.slug, bed: bed.slug }) ? "active" : ""}`}
                    onClick={() => onNavigate({ kind: "bed", plot: plot.slug, bed: bed.slug })}
                  >
                    <span>
                      {bed.kind === "one-on-one" ? "🤝" : bed.kind === "meeting" ? "🗓️" : bed.kind === "project" ? "🛠️" : "🌿"} {bed.title}
                    </span>
                    <span className="count">{bed.seeds.length}</span>
                  </button>
                  </div>
                  <TopicNotes k={`${plot.slug}/${bed.slug}`} />
                  </div>
                ))}
            </div>
          ))}
          <Section
            zone="unsorted"
            title="Unsorted"
            hint="Not sorted yet"
            seeds={(tree?.seedbed ?? []).filter((s) => !s.markers.includes("draft"))}
            onTitle={() => onNavigate({ kind: "list", which: "seedbed" })}
            seedActive={seedActive}
            onSeed={(id) => onNavigate({ kind: "seed", id })}
          />
          <Folded title="Not now" hint="Topics you set aside" id="later" topics={aside("later")} view={view} onNavigate={onNavigate} />
          <Folded title="Went quiet" hint="Untouched for three weeks or more" id="quiet" topics={aside("quiet")} view={view} onNavigate={onNavigate} />
        </NavSection>
        </div>

        <NavSection id="more" title="More views" collapsed={closed.more} onToggle={toggle}>
          {ordered(MORE).map(render)}
        </NavSection>
      </div>

      <div className="nav-group bottom">
        {organize && organize.state === "running" && (
          <button className="nav-row organize-row" onClick={onAlmanac} title={organize.step}>
            <span>🧭 Organizing…</span>
            <span className="count">
              {organize.done}/{organize.total || "…"}
              {organize.eta_secs != null ? ` · ${duration(organize.eta_secs)}` : ""}
            </span>
          </button>
        )}
        {organize && organize.state === "ready" && (
          <button className="nav-row organize-row ready" onClick={onAlmanac}>
            <span>🧭 Organize plan ready</span>
            <span className="count attention">review</span>
          </button>
        )}
        {report && (
          <button className={`nav-row organize-row ${report.state === "ready" ? "ready" : ""}`} disabled={report.state === "writing"} onClick={onReport}>
            <span className="ellipsis">{report.state === "writing" ? `Writing: ${report.title}…` : report.title}</span>
            {report.state === "ready" && <span className="count attention">read</span>}
          </button>
        )}
        <button
          className={`nav-row ${active({ kind: "workflows" }) ? "active" : ""}`}
          title="Reports the Gardener writes from your notes: write one, set them to run on their own, read past ones"
          onClick={() => onNavigate({ kind: "workflows" })}
        >
          <span>🧺 Reports</span>
          <span className="count">{tree?.harvests.length ?? 0}</span>
        </button>
        <button className="nav-row" onClick={() => onNavigate({ kind: "list", which: "compost" })}>
          <span>🍂 Archive</span>
          <span className="count">{tree?.compost.length ?? 0}</span>
        </button>
        <button className="nav-row" onClick={onAlmanac}>
          <span>📖 Settings</span>
          <kbd>{MOD},</kbd>
        </button>
        <button className={`nav-row ${active({ kind: "guide" }) ? "active" : ""}`} onClick={() => onNavigate({ kind: "guide" })} title="What everything is, and how a note grows">
          <span>💡 Help</span>
        </button>
      </div>
    </nav>
    </ShelfContext.Provider>
    </ChangedContext.Provider>
    </DndContext.Provider>
  );
}

function Section(props: {
  /** Drop a note here to put it back (Unsorted). */
  zone?: "unsorted";
  title: string;
  hint: string;
  seeds: SeedSummary[];
  onTitle: () => void;
  seedActive: (id: string) => boolean;
  onSeed: (id: string) => void;
}) {
  const dnd = useContext(DndContext);
  const onChanged = useContext(ChangedContext);
  const zone =
    props.zone && dnd
      ? { ...dnd.zone("unsorted", ["note"], (d) => after(api.moveSeed(d.note, null, null), "Back in Unsorted.", onChanged)), className: `plot drop-zone ${dnd.lit("unsorted")}` }
      : { className: "plot" };
  return (
    <div {...zone}>
      <button className="plot-title" onClick={props.onTitle} title={props.hint}>
        {props.title} <span className="muted">· {props.seeds.length}</span>
      </button>
      {props.seeds.slice(0, 4).map((s) => (
        <button
          key={s.id}
          {...dnd?.drag("note", s.id)}
          title="Drag onto a topic to file it there"
          className={`nav-row seed-row ${props.seedActive(s.id) ? "active" : ""}`}
          onClick={() => props.onSeed(s.id)}
        >
          <span className="ellipsis"><PrivateMark id={s.id} />{s.title || "Untitled"}</span>
        </button>
      ))}
      {props.seeds.length > 4 && (
        <button className="nav-row seed-row muted" onClick={props.onTitle}>
          <span>{props.seeds.length - 4} more</span>
        </button>
      )}
    </div>
  );
}

function TopicRow({ topic, view, onNavigate, lead }: { topic: TopicLook; view: View; onNavigate: (v: View) => void; lead?: boolean }) {
  const [plot, bed] = topic.key.split("/");
  const on = view.kind === "bed" && view.plot === plot && view.bed === bed;
  const dnd = useContext(DndContext);
  const onChanged = useContext(ChangedContext);
  return (
    <>
    <div className="bed-line">
    <Opener k={topic.key} n={useContext(ShelfContext)?.seedsOf(topic.key).length ?? 0} />
    <button
      {...dnd?.drag("topic", topic.key)}
      {...dnd?.zone(`bed:${topic.key}`, ["note"], (d) => after(api.moveSeed(d.note, plot, bed), `Filed in ${topic.title}.`, onChanged))}
      className={`nav-row bed-row ${dnd?.lit(`bed:${topic.key}`) ?? ""} ${lead ? "lead" : ""} ${on ? "active" : ""}`} title={lead ? (topic.standing === "focus" ? "In focus" : "You keep coming back to this") : `Last touched ${daysAgo(topic.days_quiet)}`} onClick={() => onNavigate({ kind: "bed", plot, bed })}>
      <span className="ellipsis">
        {topic.standing === "focus" && "🎯 "}
        {topic.title}
      </span>
      {topic.open > 0 && <span className="count">{topic.open}</span>}
    </button>
    </div>
    <TopicNotes k={topic.key} />
    </>
  );
}

/** Topics out of the way, one click from coming back. */
function Folded({ id, title, hint, topics, view, onNavigate }: { id: string; title: string; hint: string; topics: TopicLook[]; view: View; onNavigate: (v: View) => void }) {
  const [open, setOpen] = useState(() => localStorage.getItem(`bloom-fold-${id}`) === "1");
  const dnd = useContext(DndContext);
  const onChanged = useContext(ChangedContext);
  const takes = id === "later" && dnd;
  if (!topics.length && !(takes && dnd.dragging === "topic")) return null;
  return (
    <div
      className={`plot folded ${takes ? `drop-zone ${dnd.lit("later")}` : ""}`}
      {...(takes ? dnd.zone("later", ["topic"], (d) => after(api.setFocus(d.topic, "later", null, null), "Set aside: it's in Not now.", onChanged)) : {})}
    >
      <button
        className="plot-title"
        title={hint}
        aria-expanded={open}
        onClick={() => {
          localStorage.setItem(`bloom-fold-${id}`, open ? "" : "1");
          setOpen(!open);
        }}
      >
        {open ? "▾" : "▸"} {title} <span className="muted">· {topics.length}</span>
      </button>
      {open && topics.map((t) => <TopicRow key={t.key} topic={t} view={view} onNavigate={onNavigate} />)}
    </div>
  );
}
