// The right-hand panel: the soil a seed was planted in (meeting, people,
// tickets, pages), where it lives, what it's connected to, and the
// Gardener's suggestions.

import { useEffect, useState } from "react";
import { api, openExternal } from "../lib/api";
import type { BedRef, Seed, Vine } from "../lib/types";
import { formatTime } from "../lib/format";

interface Props {
  seed: Seed;
  onOpenSeed: (id: string) => void;
  onSeedChanged: (seed: Seed) => void;
  onLinkMeeting: () => void;
  onTend: () => void;
  onCompost: () => void;
}

export function SoilPanel({ seed, onOpenSeed, onSeedChanged, onLinkMeeting, onTend, onCompost }: Props) {
  const [vines, setVines] = useState<Vine[]>([]);
  const [beds, setBeds] = useState<BedRef[]>([]);
  const event = seed.soil.event;

  useEffect(() => {
    api.vines(seed.id).then(setVines).catch(() => setVines([]));
  }, [seed.id, seed.tended, seed.updated]);

  useEffect(() => {
    api.beds().then(setBeds).catch(() => setBeds([]));
  }, [seed.bed]);

  const move = async (value: string) => {
    const ref = beds.find((b) => `${b.plot}/${b.slug}` === value);
    const moved = await api.moveSeed(seed.id, ref?.plot ?? null, ref?.slug ?? null);
    onSeedChanged(moved);
  };

  return (
    <aside className="soil">
      <section>
        <h3>Soil</h3>
        {event ? (
          <div className="card event-card">
            <div className="event-title">
              {event.is_one_on_one ? "🤝" : "🗓️"} {event.title}
            </div>
            <div className="muted">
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
            {event.html_link && (
              <button className="link-button" onClick={() => openExternal(event.html_link!)}>
                Open in Calendar ↗
              </button>
            )}
          </div>
        ) : (
          <button className="ghost" onClick={onLinkMeeting}>
            🔗 Link the current meeting
          </button>
        )}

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
        <h3>Planted in</h3>
        <select value={seed.bed ? `${seed.plot}/${seed.bed}` : ""} onChange={(e) => move(e.target.value)}>
          <option value="">Seedbed (let the Gardener decide)</option>
          {beds.map((b) => (
            <option key={`${b.plot}/${b.slug}`} value={`${b.plot}/${b.slug}`}>
              {b.title}
            </option>
          ))}
        </select>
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
              <span>🌱 {sp.text}</span>
              <button
                className="small"
                onClick={async () => onSeedChanged(await api.acceptSuggestedSprout(seed.id, i))}
              >
                Add
              </button>
            </div>
          ))}
        </section>
      )}

      <section>
        <h3>Vines</h3>
        {vines.length === 0 && <p className="muted">Related seeds will appear once the Gardener has tended this one.</p>}
        {vines.map((v) => (
          <button key={v.id} className="vine" onClick={() => onOpenSeed(v.id)}>
            <span className="ellipsis">{v.title || "Untitled seed"}</span>
            {v.bed && <span className="muted small-text">#{v.bed}</span>}
          </button>
        ))}
      </section>

      <section className="soil-actions">
        <button onClick={onTend}>🪴 Tend now</button>
        <button className="ghost" onClick={onCompost}>
          🍂 Compost
        </button>
        <div className="muted small-text">
          {seed.tended ? `Tended ${formatTime(seed.tended, true)}` : "Not tended yet"}
        </div>
      </section>
    </aside>
  );
}
