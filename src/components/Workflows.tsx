// Harvests: reports and documents the Gardener writes from your notes. Write
// one, set them to run on their own (a daily wrap-up, a Friday summary), read
// past ones, and see what you usually write but haven't lately.

import { useEffect, useState } from "react";
import { api } from "../lib/api";
import { AutomationsPanel } from "./Automations";
import { SmallModelNote } from "./Focus";
import type { Almanac, GardenTree, Scope, Seed, Workflows } from "../lib/types";

interface Props {
  tree: GardenTree | null;
  almanac: Almanac | null;
  onAlmanac: (a: Almanac) => void;
  onOpenSeed: (id: string) => void;
  onOpenFarmer: (id: string) => void;
  notify: (msg: string) => void;
  /** A report is being written, here or from anywhere else. */
  writing: boolean;
  onWrite: (title: string, write: () => Promise<Seed>) => Promise<void>;
}

function ago(iso?: string) {
  if (!iso) return "never";
  const d = Math.floor((Date.now() - new Date(iso).getTime()) / 86_400_000);
  return d <= 0 ? "today" : d === 1 ? "yesterday" : `${d} days ago`;
}

export function WorkflowsView({ tree, almanac, onOpenSeed, onOpenFarmer, notify, writing: busy, onWrite }: Props) {
  const [data, setData] = useState<Workflows | null>(null);
  const [scopeKey, setScopeKey] = useState("all");
  const [themes, setThemes] = useState<string[]>([]);
  const [people, setPeople] = useState<{ id: string; name: string }[]>([]);
  const [writing, setWriting] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);

  const load = () => api.workflows().then(setData).catch((e) => notify(String(e)));
  useEffect(() => {
    load();
    api.themes().then((t) => setThemes(t.map((x) => x.slug))).catch(() => undefined);
    api
      .farmers()
      .then((f) => setPeople(f.people.map((p) => ({ id: p.farmer.id, name: p.farmer.name }))))
      .catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const scope = (): Scope => {
    const [kind, ...rest] = scopeKey.split(":");
    const id = rest.join(":");
    return kind === "all" ? { kind: "all" } : ({ kind, id } as Scope);
  };

  const write = (kind: string, s: Scope = scope()) => {
    const name = data?.reports.find((k) => k.key === kind)?.name ?? "report";
    setWriting(kind);
    void onWrite(name.toLowerCase(), () => api.writeReport(kind, s)).finally(() => setWriting(null));
  };

  if (!data) return <div className="page muted">Loading reports…</div>;
  const harvests = [...(tree?.harvests ?? [])].sort((a, b) => b.created.localeCompare(a.created));
  const beds = (tree?.plots ?? []).flatMap((p) => p.beds.map((b) => ({ key: `${p.slug}/${b.slug}`, label: `${p.title} / ${b.title}` })));

  return (
    <div className="page workflows">
      <div className="page-head">
        <div>
          <h1>🧺 Reports</h1>
          <p className="muted">Reports the Gardener writes from your notes: write one now, have them written on a schedule, and read past ones.</p>
        </div>
      </div>

      <SmallModelNote almanac={almanac} task="writing" />
      {data.suggestions.length > 0 && (
        <section className="insight-card suggestions">
          <h3>🧭 You might be missing</h3>
          <ul>
            {data.suggestions.map((s, i) => (
              <li key={i}>
                <span>
                  <span className={`pill ${s.kind === "habit" ? "" : "ok"}`}>{s.kind === "habit" ? "your habit" : "teams expect"}</span> {s.message}
                </span>
                {s.report ? (
                  <button className="small" disabled={busy} onClick={() => write(s.report!, { kind: "all" })}>
                    Write it
                  </button>
                ) : s.farmer ? (
                  <button className="small" onClick={() => onOpenFarmer(s.farmer!)}>
                    Open
                  </button>
                ) : null}
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="insight-card">
        <div className="chart-head">
          <h3>📝 Write a report</h3>
          <label className="scope-pick">
            About
            <select value={scopeKey} onChange={(e) => setScopeKey(e.target.value)}>
              <option value="all">Everything</option>
              {beds.length > 0 && (
                <optgroup label="Topics">
                  {beds.map((b) => (
                    <option key={b.key} value={`bed:${b.key}`}>
                      {b.label}
                    </option>
                  ))}
                </optgroup>
              )}
              {themes.length > 0 && (
                <optgroup label="Tags">
                  {themes.slice(0, 30).map((t) => (
                    <option key={t} value={`theme:${t}`}>
                      #{t}
                    </option>
                  ))}
                </optgroup>
              )}
              {people.length > 0 && (
                <optgroup label="People">
                  {people.map((p) => (
                    <option key={p.id} value={`farmer:${p.id}`}>
                      @{p.name}
                    </option>
                  ))}
                </optgroup>
              )}
            </select>
          </label>
        </div>
        <div className="report-grid">
          {data.reports.map((r) => (
            <button key={r.key} className="report-card" disabled={busy} onClick={() => write(r.key)}>
              <div className="report-icon">{writing === r.key ? "⏳" : r.icon}</div>
              <strong>{r.name}</strong>
              <span className="muted small-text">{r.blurb}</span>
              <span className="muted small-text report-last">Last: {ago(data.last[r.key])}</span>
            </button>
          ))}
        </div>
        {busy && <div className="scratch-thinking">🌿 The Gardener is writing. Carry on: it’ll be in the sidebar when it’s ready.</div>}
      </section>

      <section className="insight-card">
        <h3>🧺 Your reports · {harvests.length}</h3>
        {harvests.length === 0 ? (
          <p className="muted small-text">None yet. Write one above, or turn on an automation below.</p>
        ) : (
          <ul className="harvest-list">
            {harvests.slice(0, showAll ? undefined : 12).map((s) => (
              <li key={s.id}>
                <button className="link-button" onClick={() => onOpenSeed(s.id)}>
                  {s.title || "Untitled"}
                </button>
                <span className="muted small-text">{ago(s.created)}</span>
              </li>
            ))}
          </ul>
        )}
        {harvests.length > 12 && (
          <button className="ghost small" onClick={() => setShowAll(!showAll)}>
            {showAll ? "Show fewer" : `Show all ${harvests.length}`}
          </button>
        )}
      </section>

      <section className="insight-card">
        <h3>⏱ Automatic reports</h3>
        <AutomationsPanel tree={tree} notify={notify} only={["reports"]} />
        <p className="muted small-text">Tidying, backups, the morning brief, nudges and the rest are in Settings → ⏱ Automations.</p>
      </section>

      <section className="insight-card">
        <h3>🧑‍🌾 Tools for a single note</h3>
        <p className="muted small-text">
          Open any note and use <strong>🧑‍🌾 Tools</strong> to: ask for more detail, explain an item, fill in owners and next steps, find what's
          missing, document value &amp; savings, draw a flowchart, or draft a recap to send.
        </p>
      </section>

    </div>
  );
}
