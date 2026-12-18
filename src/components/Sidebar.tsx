import { useState } from "react";
import type { GardenTree, OrganizeJob, SeedSummary } from "../lib/types";
import { duration } from "./Strategies";

export type View =
  | { kind: "today" }
  | { kind: "seed"; id: string }
  | { kind: "bed"; plot: string; bed: string }
  | { kind: "field"; plot: string }
  | { kind: "sprouts" }
  | { kind: "garden" }
  | { kind: "insights" }
  | { kind: "scratchpad" }
  | { kind: "review" }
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
}

/** Sidebar links, grouped: your work (recaps, views of it), then people & lists. */
const NAV = {
  today: { icon: "☀️", label: "Today" },
  review: { icon: "🔦", label: "Review" },
  thorns: { icon: "🌵", label: "Thorns" },
  workflows: { icon: "🧰", label: "Workflows" },
  practice: { icon: "🪴", label: "Cuttings" },
  garden: { icon: "🌻", label: "Garden" },
  insights: { icon: "📊", label: "Insights" },
  scratchpad: { icon: "📝", label: "Scratchpad" },
  farmers: { icon: "🧑‍🌾", label: "Farmers" },
  themes: { icon: "🏷️", label: "Themes" },
  sprouts: { icon: "🌱", label: "Sprouts" },
} as const;
type NavKey = keyof typeof NAV;
const WORK: NavKey[] = ["today", "review", "thorns", "practice", "garden", "insights"];
const MORE: NavKey[] = ["farmers", "themes", "sprouts"];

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
}: Props) {
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [closed, setClosed] = useState<Record<string, boolean>>(() => JSON.parse(localStorage.getItem("bloom-nav-closed") ?? "{}"));
  const toggle = (id: string) =>
    setClosed((c) => {
      const next = { ...c, [id]: !c[id] };
      localStorage.setItem("bloom-nav-closed", JSON.stringify(next));
      return next;
    });
  // Most-used first, decided once per launch so rows don't jump while you click.
  const [uses] = useState(readUses);
  const ordered = (keys: NavKey[]) => [...keys].sort((a, b) => (uses[b] ?? 0) - (uses[a] ?? 0) || keys.indexOf(a) - keys.indexOf(b));
  const active = (v: View) => JSON.stringify(v) === JSON.stringify(view);
  const counts: Partial<Record<NavKey, { n: number; tone?: string; title?: string }>> = {
    garden: { n: nudgeCount, tone: "attention", title: `${nudgeCount} plants need tending` },
    review: { n: threadCount, tone: "warn" },
    thorns: { n: thornCount, tone: "warn" },
    practice: { n: practiceCount, tone: "attention", title: `${practiceCount} to review` },
    sprouts: { n: sproutCount },
  };
  const render = (key: NavKey) => {
    const item = NAV[key];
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
        </span>
        {c && c.n > 0 && <span className={`count ${c.tone ?? ""}`}>{c.n}</span>}
      </button>
    );
  };
  const seedActive = (id: string) => view.kind === "seed" && view.id === id;

  return (
    <nav className="sidebar">
      <div className="brand" data-tauri-drag-region>
        <span className="brand-mark">🌼</span> Bloom Notes
      </div>

      <button className="new-seed" onClick={onNewSeed}>
        <span>＋ New seed</span>
        <kbd>{MOD}N</kbd>
      </button>
      {onSwitch && (
        <button className="nav-row" onClick={onSwitch}>
          <span>📄 Open a note</span>
          <kbd>{MOD}O</kbd>
        </button>
      )}
      <button className="nav-row" onClick={onForage}>
        <span>🔍 Forage</span>
        <kbd>{MOD}⇧F</kbd>
      </button>

      <div className="nav-scroll">
        <NavSection id="work" title="Your work" collapsed={closed.work} onToggle={toggle}>
          {ordered(WORK).map(render)}
        </NavSection>

        <NavSection id="notes" title="Notes" collapsed={closed.notes} onToggle={toggle}>
          {render("scratchpad")}
          <Section
            title="Seedbed"
            hint="Not sorted yet"
            seeds={tree?.seedbed ?? []}
            onTitle={() => onNavigate({ kind: "list", which: "seedbed" })}
            seedActive={seedActive}
            onSeed={(id) => onNavigate({ kind: "seed", id })}
          />
          {(tree?.plots ?? []).map((plot) => (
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
        </NavSection>

        <NavSection id="more" title="People & lists" collapsed={closed.more} onToggle={toggle}>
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
        <button
          className={`nav-row ${active({ kind: "workflows" }) ? "active" : ""}`}
          title="Reports the Gardener writes from your notes: write one, set them to run on their own, read past ones"
          onClick={() => onNavigate({ kind: "workflows" })}
        >
          <span>🧺 Harvests</span>
          <span className="count">{tree?.harvests.length ?? 0}</span>
        </button>
        <button className="nav-row" onClick={() => onNavigate({ kind: "list", which: "compost" })}>
          <span>🍂 Compost</span>
          <span className="count">{tree?.compost.length ?? 0}</span>
        </button>
        <button className="nav-row" onClick={onAlmanac}>
          <span>📖 Almanac</span>
          <kbd>{MOD},</kbd>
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
      {props.seeds.slice(0, 12).map((s) => (
        <button
          key={s.id}
          className={`nav-row seed-row ${props.seedActive(s.id) ? "active" : ""}`}
          onClick={() => props.onSeed(s.id)}
        >
          <span className="ellipsis">{s.title || "Untitled seed"}</span>
        </button>
      ))}
    </div>
  );
}
