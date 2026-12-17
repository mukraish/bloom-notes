import { useState } from "react";
import type { GardenTree, SeedSummary } from "../lib/types";

export type View =
  | { kind: "today" }
  | { kind: "seed"; id: string }
  | { kind: "bed"; plot: string; bed: string }
  | { kind: "sprouts" }
  | { kind: "garden" }
  | { kind: "list"; which: "seedbed" | "harvests" | "compost" };

interface Props {
  tree: GardenTree | null;
  view: View;
  sproutCount: number;
  nudgeCount: number;
  onNavigate: (view: View) => void;
  onNewSeed: () => void;
  onForage: () => void;
  onAlmanac: () => void;
}

const isMac = typeof navigator !== "undefined" && /Mac/.test(navigator.platform);
export const MOD = isMac ? "⌘" : "Ctrl+";

export function Sidebar({ tree, view, sproutCount, nudgeCount, onNavigate, onNewSeed, onForage, onAlmanac }: Props) {
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const active = (v: View) => JSON.stringify(v) === JSON.stringify(view);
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
      <button className="nav-row" onClick={onForage}>
        <span>🔍 Forage</span>
        <kbd>{MOD}P</kbd>
      </button>

      <div className="nav-group">
        <button className={`nav-row ${active({ kind: "today" }) ? "active" : ""}`} onClick={() => onNavigate({ kind: "today" })}>
          <span>☀️ Today</span>
        </button>
        <button
          className={`nav-row ${active({ kind: "garden" }) ? "active" : ""}`}
          onClick={() => onNavigate({ kind: "garden" })}
          title={nudgeCount ? `${nudgeCount} plants need tending` : "Your garden"}
        >
          <span>🌻 Garden</span>
          {nudgeCount > 0 && <span className="count attention">{nudgeCount}</span>}
        </button>
        <button className={`nav-row ${active({ kind: "sprouts" }) ? "active" : ""}`} onClick={() => onNavigate({ kind: "sprouts" })}>
          <span>🌱 Sprouts</span>
          {sproutCount > 0 && <span className="count">{sproutCount}</span>}
        </button>
      </div>

      <div className="nav-scroll">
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
            <button
              className="plot-title"
              onClick={() => setCollapsed((c) => ({ ...c, [plot.slug]: !c[plot.slug] }))}
            >
              <span className="caret">{collapsed[plot.slug] ? "▸" : "▾"}</span> {plot.title}
            </button>
            {!collapsed[plot.slug] &&
              plot.beds.map((bed) => (
                <button
                  key={bed.slug}
                  className={`nav-row bed-row ${active({ kind: "bed", plot: plot.slug, bed: bed.slug }) ? "active" : ""}`}
                  onClick={() => onNavigate({ kind: "bed", plot: plot.slug, bed: bed.slug })}
                >
                  <span>
                    {bed.kind === "one-on-one" ? "🤝" : bed.kind === "meeting" ? "🗓️" : bed.kind === "project" ? "🛠️" : "🌿"}{" "}
                    {bed.title}
                  </span>
                  <span className="count">{bed.seeds.length}</span>
                </button>
              ))}
          </div>
        ))}

        <div className="nav-group bottom">
          <button className="nav-row" onClick={() => onNavigate({ kind: "list", which: "harvests" })}>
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
