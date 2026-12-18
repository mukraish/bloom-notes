// Almanac → Settings → Your day: what the Gardener has learned about when you
// work, and the daily prompts it times from that.

import { useEffect, useState } from "react";
import { api } from "../lib/api";
import type { RhythmInfo } from "../lib/types";

const DAYS = ["", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const clock = (mins: number) => new Date(2000, 0, 1, Math.floor(mins / 60), mins % 60).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

export function RhythmSettings() {
  const [info, setInfo] = useState<RhythmInfo | null>(null);
  useEffect(() => {
    api.rhythmInfo().then(setInfo).catch(() => undefined);
  }, []);
  const r = info?.rhythm;
  const peak = r ? Math.max(...r.hours, 0.0001) : 1;

  return (
    <div className="rhythm-settings">
      <p className="hint">
        To time your day's prompts, the Gardener looks at <em>when</em> you write: the times you save notes and start meeting notes. From that it
        learns when you usually start and finish, which days you work, and whether you write during meetings, right after them or at lunch.
        Prompts move to when you actually open them, and back off if you keep skipping them.
      </p>
      {r && (
        <div className="rhythm-learned">
          {r.enough ? (
            <>
              <div className="rhythm-hours" aria-label="When you write, by hour">
                {r.hours.slice(6, 23).map((h, i) => (
                  <div key={i} className="rhythm-hour" title={`${clock((i + 6) * 60)}: ${Math.round(h * 100)}% of your writing`}>
                    <div style={{ height: `${Math.max(2, (h / peak) * 100)}%` }} />
                    {(i + 6) % 3 === 0 && <span>{clock((i + 6) * 60).replace(":00", "")}</span>}
                  </div>
                ))}
              </div>
              <ul className="rhythm-habits">
                {r.habits.map((h) => (
                  <li key={h}>{h}</li>
                ))}
                <li>You work {r.workdays.map((d) => DAYS[d]).join(", ")}.</li>
              </ul>
            </>
          ) : (
            <p className="muted small-text">
              Still learning ({r.days_seen} of 5 days so far). Until then: 9 to 5, Monday to Friday.
            </p>
          )}
        </div>
      )}
      <p className="muted small-text">The morning brief, wrap-up and meeting prompts are switched on and off in ⏱ Automations.</p>
    </div>
  );
}
