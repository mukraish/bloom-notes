// Farmers: the people in your garden, and Themes: the tags that cut across
// beds. People join Farmers only when you mention them in a note or meet with
// them in a meeting you took notes for. Each farmer ties together every name
// and handle they go by, so @Sam, @slee in Slack and Sam.Lee in Jira are one person.

import { useEffect, useState } from "react";
import { api } from "../lib/api";
import type { Farmer, FarmerPage, Farmers, FarmerSummary, ThemePage, ThemeSummary } from "../lib/types";
import { SeedList } from "./Views";

const SYSTEMS: { key: string; label: string; placeholder: string }[] = [
  { key: "email", label: "Email", placeholder: "sam.lee@company.com" },
  { key: "slack", label: "Slack", placeholder: "@slee" },
  { key: "jira", label: "Jira", placeholder: "Sam.Lee" },
  { key: "github", label: "GitHub", placeholder: "samlee" },
];

function ago(iso?: string | null) {
  if (!iso) return "never";
  const days = Math.floor((Date.now() - new Date(iso).getTime()) / 86_400_000);
  return days <= 0 ? "today" : days === 1 ? "yesterday" : `${days}d ago`;
}

function initials(name: string) {
  return name
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() ?? "")
    .join("");
}

function Avatar({ name }: { name: string }) {
  // A stable hue per name, so each person keeps their color.
  let h = 0;
  for (const c of name) h = (h * 31 + c.charCodeAt(0)) % 360;
  return (
    <span className="avatar" style={{ background: `hsl(${h} 45% 88%)`, color: `hsl(${h} 45% 28%)` }}>
      {initials(name)}
    </span>
  );
}

// ------------------------------------------------------------ the list

interface ListProps {
  onOpenFarmer: (id: string) => void;
  notify: (msg: string) => void;
}

export function FarmersView({ onOpenFarmer, notify }: ListProps) {
  const [data, setData] = useState<Farmers | null>(null);
  const [query, setQuery] = useState("");
  const [adding, setAdding] = useState("");
  const load = () => api.farmers().then(setData).catch((e) => notify(String(e)));
  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  if (!data) return <div className="page muted">Gathering everyone…</div>;

  const byId = new Map(data.people.map((p) => [p.farmer.id, p]));
  const q = query.trim().replace(/^@/, "").toLowerCase();
  const shown = data.people.filter(
    (p) =>
      !q ||
      [p.farmer.name, ...(p.farmer.aliases ?? []), ...Object.values(p.farmer.handles ?? {})].some((n) => n.toLowerCase().includes(q)),
  );

  const merge = async (from: string, into: string) => {
    await api.mergeFarmers(from, into);
    notify(`Merged ${byId.get(from)?.farmer.name} into ${byId.get(into)?.farmer.name}.`);
    load();
  };

  return (
    <div className="page farmers">
      <div className="page-head">
        <div>
          <h1>🧑‍🌾 Farmers</h1>
          <p className="muted">
            The people in your garden: only those you mention or meet with. Tie each person's names and handles together (Slack, Jira, email)
            so every @mention finds them.
          </p>
        </div>
      </div>

      {data.merges.length > 0 && (
        <section className="insight-card suggestions">
          <h3>🔗 The same person?</h3>
          <ul>
            {data.merges.map((m) => (
              <li key={`${m.from}-${m.into}`}>
                <span>
                  <strong>{byId.get(m.from)?.farmer.name}</strong> and <strong>{byId.get(m.into)?.farmer.name}</strong>
                  <span className="muted small-text"> · {m.reason}</span>
                </span>
                <span className="row-actions">
                  <button className="small" onClick={() => merge(m.from, m.into)}>
                    Merge
                  </button>
                  <button
                    className="ghost small"
                    onClick={async () => {
                      await api.distinctFarmers(m.from, m.into);
                      load();
                    }}
                  >
                    Different people
                  </button>
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <div className="farmers-tools">
        <input className="search-input" placeholder="Find someone: @Sam, slee, Sam.Lee…" value={query} onChange={(e) => setQuery(e.target.value)} />
        <form
          className="add-farmer"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!adding.trim()) return;
            await api.saveFarmer({ id: "", name: adding.trim() });
            setAdding("");
            load();
          }}
        >
          <input placeholder="Add someone by hand" value={adding} onChange={(e) => setAdding(e.target.value)} />
          <button className="small" type="submit" disabled={!adding.trim()}>
            Add
          </button>
        </form>
      </div>

      <div className="farmer-grid">
        {shown.map((p) => (
          <FarmerCard key={p.farmer.id} p={p} onOpen={() => onOpenFarmer(p.farmer.id)} />
        ))}
        {shown.length === 0 && <p className="muted">No one matches. Mention someone with @ in a note and they'll show up here.</p>}
      </div>
    </div>
  );
}

function FarmerCard({ p, onOpen }: { p: FarmerSummary; onOpen: () => void }) {
  const handles = Object.entries(p.farmer.handles ?? {});
  return (
    <button className="farmer-card" onClick={onOpen}>
      <div className="farmer-card-top">
        <Avatar name={p.farmer.name} />
        <div className="farmer-card-name">
          <strong>{p.farmer.name}</strong>
          {p.farmer.role && <span className="muted small-text">{p.farmer.role}</span>}
        </div>
      </div>
      <div className="usage-line">
        <span title="Notes that mention them">📝 {p.notes}</span>
        {p.meetings > 0 && <span title="Meetings with notes">🗓️ {p.meetings}</span>}
        {p.open_todos > 0 && (
          <span className="warn" title="Open to-dos that mention them">
            ◻ {p.open_todos}
          </span>
        )}
        <span title="Last mentioned">🕑 {ago(p.last_seen)}</span>
      </div>
      {(handles.length > 0 || (p.farmer.aliases ?? []).length > 0) && (
        <div className="handle-row">
          {handles.map(([sys, h]) => (
            <span key={sys} className="handle">
              {sys}: {h}
            </span>
          ))}
          {(p.farmer.aliases ?? []).slice(0, 3).map((a) => (
            <span key={a} className="handle alias">
              aka {a}
            </span>
          ))}
        </div>
      )}
    </button>
  );
}

// ------------------------------------------------------------ one person

interface PageProps {
  id: string;
  onOpenSeed: (id: string) => void;
  onOpenTheme: (slug: string) => void;
  onBack: () => void;
  notify: (msg: string) => void;
}

export function FarmerView({ id, onOpenSeed, onOpenTheme, onBack, notify }: PageProps) {
  const [page, setPage] = useState<FarmerPage | null>(null);
  const [edit, setEdit] = useState<Farmer | null>(null);
  const [aliasText, setAliasText] = useState("");
  const load = () =>
    api
      .farmer(id)
      .then((p) => {
        setPage(p);
        setEdit(p.summary.farmer);
        setAliasText((p.summary.farmer.aliases ?? []).join(", "));
      })
      .catch((e) => notify(String(e)));
  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);
  if (!page || !edit) return <div className="page muted">Reading…</div>;
  const f = page.summary.farmer;

  const save = async () => {
    const aliases = aliasText
      .split(",")
      .map((a) => a.trim())
      .filter(Boolean);
    await api.saveFarmer({ ...edit, aliases });
    notify(`Saved ${edit.name}.`);
    load();
  };

  return (
    <div className="page farmer-page">
      <button className="link-button small-text" onClick={onBack}>
        ← Farmers
      </button>
      <div className="farmer-head">
        <Avatar name={f.name} />
        <div>
          <h1>{f.name}</h1>
          <div className="usage-line">
            <span>📝 {page.summary.notes} notes</span>
            {page.summary.meetings > 0 && <span>🗓️ {page.summary.meetings} meetings</span>}
            {page.summary.open_todos > 0 && <span className="warn">◻ {page.summary.open_todos} open to-dos</span>}
            <span>🕑 last mentioned {ago(page.summary.last_seen)}</span>
          </div>
        </div>
      </div>

      <div className="farmer-columns">
        <div>
          {page.todos.length > 0 && (
            <section className="insight-card">
              <h3>◻ Open to-dos with {f.name.split(" ")[0]}</h3>
              <ul className="seed-rank">
                {page.todos.map((t) => (
                  <li key={`${t.seed_id}-${t.line}`}>
                    <button className="link-button" onClick={() => onOpenSeed(t.seed_id)}>
                      {t.text}
                    </button>
                    <span className="muted small-text">
                      {t.seed_title}
                      {t.due ? ` · due ${t.due}` : ""}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          )}
          {page.themes.length > 0 && (
            <div className="theme-row">
              {page.themes.map(([t, n]) => (
                <button key={t} className="chip chip-theme theme-button" onClick={() => onOpenTheme(t)}>
                  #{t} <span className="muted">{n}</span>
                </button>
              ))}
            </div>
          )}
          <h2>Notes</h2>
          <SeedList seeds={page.seeds} onOpen={onOpenSeed} empty="No notes mention them yet." />
        </div>

        <aside className="insight-card farmer-edit">
          <h3>Who they are</h3>
          <label className="field">
            <span>Name</span>
            <input value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} />
          </label>
          <label className="field">
            <span>Role or team</span>
            <input value={edit.role ?? ""} placeholder="Staff engineer, Platform" onChange={(e) => setEdit({ ...edit, role: e.target.value || null })} />
          </label>
          <label className="field">
            <span>Also goes by</span>
            <input value={aliasText} placeholder="Sammy, S. Lee" onChange={(e) => setAliasText(e.target.value)} />
            <small className="muted">Comma-separated. Any of these in a note means {edit.name.split(" ")[0] || "them"}.</small>
          </label>
          <div className="route-label">Handles in other systems</div>
          {SYSTEMS.map((s) => (
            <label key={s.key} className="field inline-field">
              <span>{s.label}</span>
              <input
                value={edit.handles?.[s.key] ?? ""}
                placeholder={s.placeholder}
                onChange={(e) => setEdit({ ...edit, handles: { ...(edit.handles ?? {}), [s.key]: e.target.value } })}
              />
            </label>
          ))}
          <label className="field">
            <span>Notes about them</span>
            <textarea rows={3} value={edit.notes ?? ""} onChange={(e) => setEdit({ ...edit, notes: e.target.value || null })} />
          </label>
          <div className="row-actions">
            <button onClick={save}>Save</button>
            <button
              className="ghost small compost"
              onClick={async () => {
                await api.removeFarmer(f.id);
                notify(`${f.name} won't be added back when mentioned.`);
                onBack();
              }}
            >
              Remove
            </button>
          </div>
        </aside>
      </div>
    </div>
  );
}

// ------------------------------------------------------------ themes

export function ThemesView({ onOpenTheme, notify }: { onOpenTheme: (slug: string) => void; notify: (msg: string) => void }) {
  const [themes, setThemes] = useState<ThemeSummary[] | null>(null);
  useEffect(() => {
    api.themes().then(setThemes).catch((e) => notify(String(e)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  if (!themes) return <div className="page muted">Gathering themes…</div>;
  const max = Math.max(1, ...themes.map((t) => t.count));
  return (
    <div className="page themes">
      <div className="page-head">
        <div>
          <h1>🏷️ Themes</h1>
          <p className="muted">
            Tags that cut across beds. A note lives in one bed but can carry many themes: type <code>#hiring</code> in a note, or let the
            Gardener tag it.
          </p>
        </div>
      </div>
      {themes.length === 0 ? (
        <p className="muted">No themes yet. Type # in a note to add one.</p>
      ) : (
        <div className="theme-cloud">
          {themes.map((t) => (
            <button key={t.slug} className="theme-tile" onClick={() => onOpenTheme(t.slug)} style={{ fontSize: `${13 + (t.count / max) * 9}px` }}>
              #{t.slug}
              <span className="muted small-text">
                {" "}
                {t.count} · {t.beds.length} {t.beds.length === 1 ? "bed" : "beds"}
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export function ThemeView(props: {
  slug: string;
  onOpenSeed: (id: string) => void;
  onOpenFarmer: (id: string) => void;
  onBack: () => void;
  notify: (msg: string) => void;
}) {
  const [page, setPage] = useState<ThemePage | null>(null);
  useEffect(() => {
    api.theme(props.slug).then(setPage).catch((e) => props.notify(String(e)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.slug]);
  if (!page) return <div className="page muted">Reading…</div>;
  return (
    <div className="page">
      <button className="link-button small-text" onClick={props.onBack}>
        ← Themes
      </button>
      <div className="page-head">
        <div>
          <h1>#{page.summary.slug}</h1>
          <p className="muted">
            {page.summary.count} {page.summary.count === 1 ? "note" : "notes"} across {page.summary.beds.length || "no"}{" "}
            {page.summary.beds.length === 1 ? "bed" : "beds"}
            {page.summary.beds.length > 0 && `: ${page.summary.beds.map((b) => b.split("/")[1].replace(/-/g, " ")).join(", ")}`}
          </p>
        </div>
      </div>
      {page.people.length > 0 && (
        <div className="theme-row">
          {page.people.map(([id, name, n]) => (
            <button key={id} className="chip chip-person theme-button" onClick={() => props.onOpenFarmer(id)}>
              @{name} <span className="muted">{n}</span>
            </button>
          ))}
        </div>
      )}
      <SeedList seeds={page.seeds} onOpen={props.onOpenSeed} empty="No notes carry this theme." />
    </div>
  );
}
