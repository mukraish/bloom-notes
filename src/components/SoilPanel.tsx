// The right-hand panel: the soil a seed was planted in (meeting, people,
// tickets, pages), where it lives, what it's connected to, and the
// Gardener's suggestions.

import { useEffect, useState } from "react";
import { api, openExternal } from "../lib/api";
import type { Attention, BedRef, CalendarEvent, Seed } from "../lib/types";
import { MeetingPicker } from "./MeetingPicker";
import { Evidence } from "./Evidence";
import { FocusControl } from "./Focus";
import { VinesPanel } from "./VinesPanel";
import { formatTime } from "../lib/format";

interface Props {
  seed: Seed;
  look?: Attention["notes"][string];
  onRefresh: () => void;
  onOpenSeed: (id: string) => void;
  onSeedChanged: (seed: Seed) => void;
  onTend: () => void;
  onCompost: () => void;
}

export function SoilPanel({ seed, look, onRefresh, onOpenSeed, onSeedChanged, onTend, onCompost }: Props) {
  const [beds, setBeds] = useState<BedRef[]>([]);
  const [picking, setPicking] = useState(false);
  const event = seed.soil.event;
  // "Link a meeting" from the palette (with no meeting on right now) opens the picker.
  useEffect(() => {
    const open = () => setPicking(true);
    window.addEventListener("bloom:pick-meeting", open);
    return () => window.removeEventListener("bloom:pick-meeting", open);
  }, []);
  const pick = async (e: CalendarEvent | null) => {
    setPicking(false);
    onSeedChanged(await api.saveSeed({ ...seed, soil: { ...seed.soil, event: e } }));
  };

  useEffect(() => {
    api.beds().then(setBeds).catch(() => setBeds([]));
  }, [seed.bed]);

  const [naming, setNaming] = useState(false);
  const [name, setName] = useState("");
  const [areas, setAreas] = useState<[string, string][]>([]);
  const [area, setArea] = useState("");
  const [problem, setProblem] = useState("");
  useEffect(() => {
    if (naming && areas.length === 0) api.topicAreas().then((a) => (setAreas(a), setArea(a[0]?.[0] ?? ""))).catch(() => undefined);
  }, [naming, areas.length]);
  const plant = async () => {
    try {
      onSeedChanged(await api.newTopic(seed.id, name, area || null));
      setNaming(false);
      setName("");
      setProblem("");
      setBeds(await api.beds());
    } catch (e) {
      setProblem(String(e));
    }
  };

  const move = async (value: string) => {
    if (value === "+new") return setNaming(true);
    const ref = beds.find((b) => `${b.plot}/${b.slug}` === value);
    const moved = await api.moveSeed(seed.id, ref?.plot ?? null, ref?.slug ?? null);
    onSeedChanged(moved);
  };

  return (
    <aside className="soil">
      {seed.plot === "harvests" ? (
        <section>
          <Evidence seedId={seed.id} onOpen={onOpenSeed} refreshKey={seed.body} />
        </section>
      ) : (
        <section>
          <FocusControl target={seed.id} standing={look?.standing ?? "open"} own={look?.own ?? false} onChanged={onRefresh} />
        </section>
      )}
      <section>
        <h3>Soil <span className="nav-plain">where it came from</span></h3>
        {event ? (
          <div className="card event-card">
            <div className="event-title">
              {event.is_one_on_one ? "🤝" : "🗓️"} {event.title}
            </div>
            <div className="muted">
              {new Date(event.start).toDateString() === new Date().toDateString() ? "" : `${new Date(event.start).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" })} · `}
              {formatTime(event.start)} – {formatTime(event.end)}
            </div>
            {event.attendees.length > 0 && (
              <div className="attendees">
                {event.attendees.map((a) => (
                  <span key={a.email ?? a.name} className="chip chip-person" title={a.email ?? ""}>
                    {a.name}
                  </span>
                ))}
              </div>
            )}
            <div className="event-actions">
              {event.html_link && (
                <button className="link-button" onClick={() => openExternal(event.html_link!)}>
                  Open in Calendar ↗
                </button>
              )}
              {!picking && (
                <button className="link-button muted" onClick={() => setPicking(true)}>
                  Change…
                </button>
              )}
            </div>
          </div>
        ) : (
          !picking && (
            <button className="ghost" onClick={() => setPicking(true)}>
              🔗 Link a meeting…
            </button>
          )
        )}
        {picking && <MeetingPicker seed={seed} onPick={pick} onClose={() => setPicking(false)} />}

        {seed.soil.jira.length > 0 && (
          <div className="soil-row">
            <span className="label">Jira</span>
            {seed.soil.jira.map((k) => (
              <span key={k} className="chip chip-jira">
                {k}
              </span>
            ))}
          </div>
        )}
        {seed.soil.confluence.length > 0 && (
          <div className="soil-row column">
            <span className="label">Confluence</span>
            {seed.soil.confluence.map((p) => (
              <button key={p.url} className="link-button" onClick={() => openExternal(p.url)}>
                📄 {p.title}
              </button>
            ))}
          </div>
        )}
        {seed.soil.people.length > 0 && (
          <div className="soil-row">
            <span className="label">People</span>
            {seed.soil.people.map((p) => (
              <span key={p.email ?? p.name} className="chip chip-person">
                {p.name}
              </span>
            ))}
          </div>
        )}
      </section>

      <section>
        <h3>Planted in <span className="nav-plain">its topic</span></h3>
        <select value={seed.bed ? `${seed.plot}/${seed.bed}` : ""} onChange={(e) => move(e.target.value)}>
          <option value="">Unsorted (let the Gardener decide)</option>
          {beds.map((b) => (
            <option key={`${b.plot}/${b.slug}`} value={`${b.plot}/${b.slug}`}>
              {b.title}
            </option>
          ))}
          <option value="+new">＋ New topic…</option>
        </select>
        {beds.length === 0 && !naming && <p className="muted small-text">No topics yet. Make one here, or leave it in Unsorted: the Gardener suggests topics once there are a few notes.</p>}
        {naming && (
          <form
            className="new-topic"
            onSubmit={(e) => {
              e.preventDefault();
              void plant();
            }}
          >
            <input autoFocus value={name} placeholder="Name, e.g. Hiring or Q1 planning" aria-label="New topic name" onChange={(e) => setName(e.target.value)} />
            {areas.length > 1 && (
              <select value={area} aria-label="Where it goes" onChange={(e) => setArea(e.target.value)}>
                {areas.map(([k, t]) => (
                  <option key={k} value={k}>
                    {t}
                  </option>
                ))}
              </select>
            )}
            <div className="row-actions">
              <button className="small" type="submit" disabled={!name.trim()}>
                Make it
              </button>
              <button className="ghost small" type="button" onClick={() => (setNaming(false), setProblem(""))}>
                Cancel
              </button>
            </div>
            {problem && <p className="warn small-text">{problem}</p>}
          </form>
        )}
        {seed.markers.length > 0 && (
          <div className="soil-row">
            {seed.markers.map((m) => (
              <span key={m} className="marker">
                {m}
              </span>
            ))}
          </div>
        )}
      </section>

      {seed.suggested_sprouts.length > 0 && (
        <section>
          <h3>The Gardener suggests</h3>
          {seed.suggested_sprouts.map((sp, i) => (
            <div key={i} className="gardener-suggestion">
              <span>
                🌱 {sp.text}
                {sp.due && <span className="muted small-text"> · by {new Date(`${sp.due}T12:00`).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" })}</span>}
              </span>
              <button
                className="small"
                onClick={async () => onSeedChanged(await api.acceptSuggestedSprout(seed.id, i))}
              >
                Add
              </button>
              <button className="small ghost" onClick={async () => onSeedChanged(await api.dismissSuggestedSprout(seed.id, i))}>
                No
              </button>
            </div>
          ))}
        </section>
      )}

      <VinesPanel seedId={seed.id} version={`${seed.tended}|${seed.updated}`} onOpenSeed={onOpenSeed} />

      <section className="soil-actions">
        <button onClick={onTend} title="The Gardener names this note, tags it and looks for to-dos. It never changes what you wrote.">🪴 Tidy now</button>
        <button className="ghost" onClick={onCompost} title="Put this note away. You can bring it back from the Archive.">
          🍂 Archive <span className="nav-plain">archive</span>
        </button>
        <div className="muted small-text">
          {seed.tended ? `Tidied ${formatTime(seed.tended, true)}` : "The Gardener reads this a few minutes after you stop typing: it names it, tags it and looks for to-dos."}
        </div>
      </section>
    </aside>
  );
}
