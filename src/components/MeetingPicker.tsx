// Pick the meeting a note belongs to: what's on now, earlier and later today,
// the coming week and the past week. Meetings with the note's people come first.

import { useEffect, useMemo, useState } from "react";
import { api } from "../lib/api";
import type { CalendarEvent, Seed } from "../lib/types";

const day = (d: Date) => d.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
const time = (d: Date) => d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });

/** Which group a meeting goes in, as seen from `now`. */
export function meetingGroup(e: CalendarEvent, now: Date): "now" | "today-later" | "today-earlier" | "upcoming" | "earlier" {
  const s = new Date(e.start);
  const en = new Date(e.end);
  const slack = 10 * 60_000;
  if (now.getTime() >= s.getTime() - slack && now.getTime() <= en.getTime() + slack) return "now";
  const sameDay = s.toDateString() === now.toDateString();
  if (sameDay) return s > now ? "today-later" : "today-earlier";
  return s > now ? "upcoming" : "earlier";
}

const GROUPS: [ReturnType<typeof meetingGroup>, string][] = [
  ["now", "Now"],
  ["today-earlier", "Earlier today"],
  ["today-later", "Later today"],
  ["upcoming", "Coming up"],
  ["earlier", "Earlier"],
];

export function MeetingPicker({ seed, onPick, onClose }: { seed: Seed; onPick: (e: CalendarEvent | null) => void; onClose: () => void }) {
  const [events, setEvents] = useState<CalendarEvent[] | null>(null);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  useEffect(() => {
    api
      .meetingsAround(7, 7)
      .then(setEvents)
      .catch((e) => (setError(String(e)), setEvents([])));
  }, []);

  const now = new Date();
  const people = new Set(seed.soil.people.map((p) => p.name.toLowerCase()));
  const title = seed.title.toLowerCase();
  const fits = (e: CalendarEvent) =>
    e.attendees.some((a) => people.has(a.name.toLowerCase())) || (e.title.length > 3 && title.includes(e.title.toLowerCase().split(/[\s/·:-]+/)[0] ?? "~"));
  const grouped = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = (events ?? []).filter((e) => !q || e.title.toLowerCase().includes(q) || e.attendees.some((a) => a.name.toLowerCase().includes(q)));
    const out = new Map<string, CalendarEvent[]>();
    for (const e of list) {
      const g = meetingGroup(e, now);
      out.set(g, [...(out.get(g) ?? []), e]);
    }
    // Nearest first: earlier meetings newest-first; and ones with this note's people on top.
    out.get("earlier")?.reverse();
    out.get("today-earlier")?.reverse();
    for (const [, v] of out) v.sort((a, b) => Number(fits(b)) - Number(fits(a)));
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [events, query]);

  return (
    <div className="meeting-picker">
      <div className="meeting-picker-head">
        <input autoFocus value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Find a meeting or person…" />
        <button className="ghost small" onClick={onClose} aria-label="Close">
          ✕
        </button>
      </div>
      {events === null && <p className="muted small-text">Reading your calendar…</p>}
      {error && <p className="error small-text">{error}</p>}
      {events && events.length === 0 && !error && <p className="muted small-text">No meetings this week or last. Connect Google Calendar in the Almanac to pick from it.</p>}
      <div className="meeting-picker-list">
        {GROUPS.map(([g, label]) => {
          const list = grouped.get(g);
          if (!list?.length) return null;
          return (
            <div key={g} className="meeting-group">
              <div className="meeting-group-label">{label}</div>
              {list.map((e) => {
                const s = new Date(e.start);
                const linked = seed.soil.event?.id === e.id;
                return (
                  <button key={e.id + e.start} className={`meeting-option ${linked ? "on" : ""} ${fits(e) ? "fits" : ""}`} onClick={() => onPick(e)} title={e.attendees.map((a) => a.name).join(", ")}>
                    <span className="meeting-option-title">
                      {e.is_one_on_one ? "🤝" : "🗓️"} {e.title}
                    </span>
                    <span className="muted small-text">
                      {g.startsWith("today") || g === "now" ? time(s) : `${day(s)} · ${time(s)}`}
                      {fits(e) ? " · with people in this note" : ""}
                      {linked ? " · linked" : ""}
                    </span>
                  </button>
                );
              })}
            </div>
          );
        })}
      </div>
      {seed.soil.event && (
        <button className="link-button small-text" onClick={() => onPick(null)}>
          Unlink “{seed.soil.event.title}”
        </button>
      )}
    </div>
  );
}
