// Automations: everything Bloom does on its own, one per line, each with its
// own switch, schedule, last run and "Run now". You can add scheduled reports
// about everything, or about one bed, theme or person.

import { useEffect, useState } from "react";
import { api } from "../lib/api";
import type { Automation, AutoSetting, GardenTree, Scope } from "../lib/types";

const GROUPS: { key: Automation["group"]; title: string; hint: string }[] = [
  { key: "garden", title: "🌱 The garden", hint: "Keeping your notes sorted, current and backed up." },
  { key: "day", title: "☀️ Your day", hint: "Timed to the rhythm the Gardener learns from you, and to your calendar." },
  { key: "nudges", title: "🔔 Nudges", hint: "A notification when something needs you." },
  { key: "reports", title: "🧺 Reports", hint: "The Gardener writes these into Reports." },
];
const DAYS = ["M", "T", "W", "T", "F", "S", "S"];
const DAY_NAMES = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const EVERY = [5, 10, 15, 30, 60, 120, 240];

// Which reports suit what they're about.
const FITS: Record<Scope["kind"], string[]> = {
  all: ["weekly", "daily", "value", "quarterly", "decisions", "risks"],
  bed: ["status", "weekly", "decisions", "risks", "brief"],
  theme: ["brief", "weekly", "decisions", "risks"],
  farmer: ["weekly", "brief", "status"],
};

// Used until the full list arrives from the Gardener.
const REPORTS = [
  { key: "daily", name: "Daily wrap-up", icon: "🌇" },
  { key: "weekly", name: "Weekly summary", icon: "🗓️" },
  { key: "quarterly", name: "Quarterly review", icon: "📈" },
  { key: "status", name: "Status report", icon: "🚦" },
  { key: "value", name: "Value & savings", icon: "💰" },
  { key: "decisions", name: "Decision log", icon: "⚖️" },
  { key: "risks", name: "Risks & blockers", icon: "🧱" },
  { key: "brief", name: "One-page brief", icon: "📄" },
];

function ago(t?: string | null) {
  if (!t) return "Hasn't run yet";
  const mins = Math.round((Date.now() - new Date(t).getTime()) / 60_000);
  if (mins < 1) return "Ran just now";
  if (mins < 60) return `Ran ${mins} min ago`;
  if (mins < 24 * 60) return `Ran ${Math.round(mins / 60)} h ago`;
  return `Ran ${new Date(t).toLocaleDateString(undefined, { month: "short", day: "numeric" })}`;
}

function Schedule({ a, set }: { a: Automation; set: (p: Partial<AutoSetting>) => void }) {
  const s = a.setting;
  const time = <input type="time" value={s.at} onChange={(e) => set({ at: e.target.value })} disabled={!s.on} />;
  switch (a.when) {
    case "every":
      return (
        <span className="auto-when">
          every
          <select value={s.every} onChange={(e) => set({ every: Number(e.target.value) })} disabled={!s.on}>
            {[...new Set([...EVERY, s.every])].sort((x, y) => x - y).map((m) => (
              <option key={m} value={m}>
                {m < 60 ? `${m} min` : `${m / 60} h`}
              </option>
            ))}
          </select>
        </span>
      );
    case "daily":
      return (
        <span className="auto-when">
          <span className="auto-days">
            {DAYS.map((d, i) => {
              const n = i + 1;
              const on = s.days.includes(n);
              return (
                <button
                  key={n}
                  className={on ? "on" : ""}
                  title={DAY_NAMES[i]}
                  disabled={!s.on}
                  onClick={() => set({ days: on ? s.days.filter((x) => x !== n) : [...s.days, n].sort() })}
                >
                  {d}
                </button>
              );
            })}
          </span>
          at {time}
        </span>
      );
    case "weekly":
      return (
        <span className="auto-when">
          <select value={s.weekday} onChange={(e) => set({ weekday: Number(e.target.value) })} disabled={!s.on}>
            {DAY_NAMES.map((d, i) => (
              <option key={d} value={i + 1}>
                {d}s
              </option>
            ))}
          </select>
          at {time}
        </span>
      );
    case "monthly":
      return (
        <span className="auto-when">
          on the
          <select value={s.monthday} onChange={(e) => set({ monthday: Number(e.target.value) })} disabled={!s.on}>
            {Array.from({ length: 28 }, (_, i) => i + 1).map((d) => (
              <option key={d} value={d}>
                {d}
                {d === 1 || d === 21 ? "st" : d === 2 || d === 22 ? "nd" : d === 3 || d === 23 ? "rd" : "th"}
              </option>
            ))}
          </select>
          at {time}
        </span>
      );
    case "learned":
      return (
        <span className="auto-when">
          {s.at ? <>at {time}</> : <span className="muted">when the Gardener learns suits you</span>}
          {s.at ? (
            <button className="link-button small-text" onClick={() => set({ at: "" })} disabled={!s.on}>
              let it learn
            </button>
          ) : (
            <button className="link-button small-text" onClick={() => set({ at: a.id === "wrapup" ? "17:00" : "09:00" })} disabled={!s.on}>
              set a time
            </button>
          )}
        </span>
      );
    default:
      return (
        <span className="auto-when">
          {a.amount_label ? (
            <>
              <input type="number" min={1} max={60} value={s.amount} onChange={(e) => set({ amount: Number(e.target.value) || 1 })} disabled={!s.on} /> {a.amount_label}
            </>
          ) : (
            <span className="muted">as it happens</span>
          )}
        </span>
      );
  }
}

function NewReport({ tree, kinds, onAdd, onCancel }: { tree: GardenTree | null; kinds: { key: string; name: string; icon: string }[]; onAdd: (s: AutoSetting) => void; onCancel: () => void }) {
  const [scopeKey, setScopeKey] = useState("all");
  const [themes, setThemes] = useState<string[]>([]);
  const [people, setPeople] = useState<{ id: string; name: string }[]>([]);
  const [report, setReport] = useState("weekly");
  const [when, setWhen] = useState<"daily" | "weekly" | "monthly">("weekly");
  useEffect(() => {
    api.themes().then((t) => setThemes(t.map((x) => x.slug))).catch(() => undefined);
    api
      .farmers()
      .then((f) => setPeople(f.people.map((p) => ({ id: p.farmer.id, name: p.farmer.name }))))
      .catch(() => undefined);
  }, []);
  const [kind, ...rest] = scopeKey.split(":");
  const scope = (kind === "all" ? { kind: "all" } : { kind, id: rest.join(":") }) as Scope;
  const fits = FITS[scope.kind];
  const sorted = [...kinds].sort((a, b) => (fits.includes(a.key) ? fits.indexOf(a.key) : 99) - (fits.includes(b.key) ? fits.indexOf(b.key) : 99));
  const beds = tree?.plots.flatMap((p) => (p.slug === "harvests" ? [] : p.beds).map((b) => ({ key: `${p.slug}/${b.slug}`, title: `${p.title} › ${b.title}` }))) ?? [];

  return (
    <div className="auto-new">
      <label>
        About
        <select
          value={scopeKey}
          onChange={(e) => {
            setScopeKey(e.target.value);
            const k = e.target.value.split(":")[0] as Scope["kind"];
            if (!FITS[k].includes(report)) setReport(FITS[k][0]);
          }}
        >
          <option value="all">Everything</option>
          {beds.length > 0 && (
            <optgroup label="A topic">
              {beds.map((b) => (
                <option key={b.key} value={`bed:${b.key}`}>
                  {b.title}
                </option>
              ))}
            </optgroup>
          )}
          {themes.length > 0 && (
            <optgroup label="A tag">
              {themes.map((t) => (
                <option key={t} value={`theme:${t}`}>
                  #{t}
                </option>
              ))}
            </optgroup>
          )}
          {people.length > 0 && (
            <optgroup label="A person">
              {people.map((p) => (
                <option key={p.id} value={`farmer:${p.id}`}>
                  {p.name}
                </option>
              ))}
            </optgroup>
          )}
        </select>
      </label>
      <label>
        Report
        <select value={report} onChange={(e) => setReport(e.target.value)}>
          {sorted.map((k) => (
            <option key={k.key} value={k.key}>
              {k.icon} {k.name}
              {fits.includes(k.key) && fits.indexOf(k.key) < 2 ? " (suits this)" : ""}
            </option>
          ))}
        </select>
      </label>
      <label>
        How often
        <select value={when} onChange={(e) => setWhen(e.target.value as typeof when)}>
          <option value="daily">Every weekday</option>
          <option value="weekly">Every week</option>
          <option value="monthly">Every month</option>
        </select>
      </label>
      <div className="auto-new-actions">
        <button
          onClick={() =>
            onAdd({ on: true, report, scope, when, at: when === "daily" ? "17:00" : "09:00", days: [1, 2, 3, 4, 5], weekday: 5, monthday: 1, every: 0, amount: 0 })
          }
        >
          Add
        </button>
        <button className="ghost" onClick={onCancel}>
          Cancel
        </button>
      </div>
      <p className="muted small-text">
        A person's report gathers notes that mention them and your meetings with them: handy before a 1:1 or a review. A topic's suits a project status update.
      </p>
    </div>
  );
}

export function AutomationsPanel({ tree, notify, only }: { tree: GardenTree | null; notify: (m: string) => void; only?: Automation["group"][] }) {
  const [list, setList] = useState<Automation[] | null>(null);
  const [kinds, setKinds] = useState<{ key: string; name: string; icon: string }[]>(REPORTS);
  const [adding, setAdding] = useState(false);
  const [running, setRunning] = useState<string | null>(null);
  useEffect(() => {
    api.automations().then(setList).catch((e) => notify(String(e)));
    api
      .workflows()
      .then((w) => w.reports?.length && setKinds(w.reports))
      .catch(() => undefined);
  }, [notify]);

  const change = async (a: Automation, patch: Partial<AutoSetting>) => {
    const next = { ...a.setting, ...patch };
    setList((l) => l?.map((x) => (x.id === a.id ? { ...x, setting: next } : x)) ?? l);
    try {
      setList(await api.setAutomation(a.id, next));
    } catch (e) {
      notify(String(e));
    }
  };
  const run = async (a: Automation) => {
    setRunning(a.id);
    try {
      const said = await api.runAutomation(a.id);
      if (a.id === "morning_brief") window.dispatchEvent(new CustomEvent("bloom:navigate", { detail: { kind: "morning" } }));
      else if (a.id === "wrapup") window.dispatchEvent(new CustomEvent("bloom:navigate", { detail: { kind: "wrapup" } }));
      else notify(said === "Done." ? `${a.icon} ${a.name}: done.` : said);
      setList(await api.automations());
    } catch (e) {
      notify(`${a.name}: ${e}`);
    } finally {
      setRunning(null);
    }
  };

  if (!list) return <p className="muted small-text">Loading automations…</p>;
  const groups = GROUPS.filter((g) => !only || only.includes(g.key));
  return (
    <div className="automations">
      {groups.map((g) => (
        <section key={g.key} className="auto-group">
          <h4>{g.title}</h4>
          <p className="muted small-text">{g.hint}</p>
          <ul className="auto-list">
            {list
              .filter((a) => a.group === g.key)
              .map((a) => (
                <li key={a.id} className={`auto-row ${a.setting.on ? "" : "off"}`}>
                  <label className="switch" title={a.setting.on ? "On" : "Off"}>
                    <input type="checkbox" checked={a.setting.on} onChange={(e) => change(a, { on: e.target.checked })} />
                    <span />
                  </label>
                  <div className="auto-what">
                    <strong>
                      {a.icon} {a.name}
                    </strong>
                    <span className="muted small-text">{a.blurb}</span>
                    {a.needs && a.setting.on && <span className="auto-needs small-text">⚠️ {a.needs}</span>}
                  </div>
                  <Schedule a={a} set={(p) => change(a, p)} />
                  <div className="auto-run">
                    <span className="muted small-text">{a.when === "live" ? "" : ago(a.last_run)}</span>
                    {a.can_run && (
                      <button className="ghost small" disabled={running !== null || Boolean(a.needs)} onClick={() => run(a)}>
                        {running === a.id ? "Running…" : "Run now"}
                      </button>
                    )}
                    {a.custom && (
                      <button
                        className="ghost small"
                        title="Remove this report"
                        onClick={async () => {
                          setList(await api.removeAutomation(a.id));
                        }}
                      >
                        ×
                      </button>
                    )}
                  </div>
                </li>
              ))}
          </ul>
          {g.key === "reports" &&
            (adding ? (
              <NewReport
                tree={tree}
                kinds={kinds}
                onCancel={() => setAdding(false)}
                onAdd={async (s) => {
                  try {
                    setList(await api.setAutomation("new", s));
                    setAdding(false);
                  } catch (e) {
                    notify(String(e));
                  }
                }}
              />
            ) : (
              <button className="ghost small auto-add" onClick={() => setAdding(true)}>
                ＋ Add a report for a topic, tag or person
              </button>
            ))}
        </section>
      ))}
    </div>
  );
}
