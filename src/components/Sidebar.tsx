import { useState } from "react";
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
  | { kind: "scratchpad" }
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
  /** The ⌘O quick switcher. */
  onSwitch?: () => void;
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
  scratchpad: { icon: "📝", label: "Scratchpad" },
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
  onSwitch,
  onAlmanac,
  organize,
  practiceCount = 0,
  inboxCount = 0,
}: Props) {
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
      {onSwitch && (
        <button className="nav-row" onClick={onSwitch}>
          <span>📄 Open a note</span>
          <kbd>{MOD}O</kbd>
        </button>
      )}
      <button className="nav-row" onClick={onForage}>
        <span>🔍 Search</span>
        <kbd>{MOD}⇧F</kbd>
      </button>

      <div className="nav-scroll">
        <NavSection id="work" title="Your work" collapsed={closed.work} onToggle={toggle}>
          {WORK.map(render)}
        </NavSection>

        {(leading.length > 0 || loose.length > 0) && (
          <NavSection id="focus" title="Working on" collapsed={closed.focus} onToggle={toggle}>
            {leading.map((t) => (
              <TopicRow key={t.key} topic={t} view={view} onNavigate={onNavigate} lead />
            ))}
            {loose.map((n) => (
              <button key={n.id} className={`nav-row seed-row ${seedActive(n.id) ? "active" : ""}`} onClick={() => onNavigate({ kind: "seed", id: n.id })}>
                <span className="ellipsis">{n.title || "Untitled"}</span>
              </button>
            ))}
          </NavSection>
        )}

        <NavSection id="notes" title="Notes" collapsed={closed.notes} onToggle={toggle}>
          {render("scratchpad")}
          {drafts.length > 0 && (
            <Section title="Drafts" hint="Not saved yet: the Gardener leaves them alone" seeds={drafts} onTitle={() => onNavigate({ kind: "seed", id: drafts[0].id })} seedActive={seedActive} onSeed={(id) => onNavigate({ kind: "seed", id })} />
          )}
          {oneOnOnes && (
            <button
              className={`nav-row bed-row one-on-ones-row ${active({ kind: "bed", plot: ONE_ON_ONE_PLOT, bed: ONE_ON_ONE_BED }) ? "active" : ""}`}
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
                  <button
                    key={bed.slug}
                    className={`nav-row bed-row ${active({ kind: "bed", plot: plot.slug, bed: bed.slug }) ? "active" : ""}`}
                    onClick={() => onNavigate({ kind: "bed", plot: plot.slug, bed: bed.slug })}
                  >
                    <span>
                      {bed.kind === "one-on-one" ? "🤝" : bed.kind === "meeting" ? "🗓️" : bed.kind === "project" ? "🛠️" : "🌿"} {bed.title}
                    </span>
                    <span className="count">{bed.seeds.length}</span>
                  </button>
                ))}
            </div>
          ))}
          <Section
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
  );
}

function Section(props: {
  title: string;
  hint: string;
  seeds: SeedSummary[];
  onTitle: () => void;
  seedActive: (id: string) => boolean;
  onSeed: (id: string) => void;
}) {
  return (
    <div className="plot">
      <button className="plot-title" onClick={props.onTitle} title={props.hint}>
        {props.title} <span className="muted">· {props.seeds.length}</span>
      </button>
      {props.seeds.slice(0, 4).map((s) => (
        <button
          key={s.id}
          className={`nav-row seed-row ${props.seedActive(s.id) ? "active" : ""}`}
          onClick={() => props.onSeed(s.id)}
        >
          <span className="ellipsis">{s.title || "Untitled"}</span>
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
  return (
    <button className={`nav-row bed-row ${lead ? "lead" : ""} ${on ? "active" : ""}`} title={lead ? (topic.standing === "focus" ? "In focus" : "You keep coming back to this") : `Last touched ${daysAgo(topic.days_quiet)}`} onClick={() => onNavigate({ kind: "bed", plot, bed })}>
      <span className="ellipsis">
        {topic.standing === "focus" && "🎯 "}
        {topic.title}
      </span>
      {topic.open > 0 && <span className="count">{topic.open}</span>}
    </button>
  );
}

/** Topics out of the way, one click from coming back. */
function Folded({ id, title, hint, topics, view, onNavigate }: { id: string; title: string; hint: string; topics: TopicLook[]; view: View; onNavigate: (v: View) => void }) {
  const [open, setOpen] = useState(() => localStorage.getItem(`bloom-fold-${id}`) === "1");
  if (!topics.length) return null;
  return (
    <div className="plot folded">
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
