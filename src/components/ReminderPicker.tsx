// Setting a reminder on a note: quick picks ("in an hour", "tomorrow
// morning", "next Monday"), or a day and time of your own, and whether it
// comes round again. A reminder is "YYYY-MM-DD" or "YYYY-MM-DDTHH:MM".

import { useState } from "react";

export type Repeat = "" | "day" | "weekday" | "week" | "month";

const pad = (n: number) => String(n).padStart(2, "0");
const key = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
const at = (d: Date, h: number, m = 0) => {
  const x = new Date(d);
  x.setHours(h, m, 0, 0);
  return x;
};

function parse(r: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?$/.exec(r);
  return m ? new Date(+m[1], +m[2] - 1, +m[3], m[4] ? +m[4] : 0, m[5] ? +m[5] : 0) : null;
}

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/** "Today 15:00", "Tomorrow", "Mon 22 Dec 09:00", with its repeat. */
export function describeReminder(r: string, every?: string | null): string {
  const d = parse(r);
  if (!d) return r;
  const today = new Date();
  const tomorrow = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1);
  const same = (a: Date, b: Date) => a.toDateString() === b.toDateString();
  const day = same(d, today) ? "Today" : same(d, tomorrow) ? "Tomorrow" : d.toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" });
  const time = r.includes("T") ? ` ${pad(d.getHours())}:${pad(d.getMinutes())}` : "";
  const again = every === "day" ? " · every day" : every === "weekday" ? " · weekdays" : every === "week" ? ` · every ${DAYS[d.getDay()]}` : every === "month" ? " · monthly" : "";
  return `${day}${time}${again}`;
}

export function ReminderPicker({ remind, every, onChange }: { remind: string; every: Repeat; onChange: (remind: string, every: Repeat) => void }) {
  const [open, setOpen] = useState(false);
  const current = parse(remind);
  const [day, setDay] = useState(() => (current ? key(current).slice(0, 10) : key(new Date()).slice(0, 10)));
  const [time, setTime] = useState(() => (remind.includes("T") ? remind.slice(11, 16) : "09:00"));
  const [repeat, setRepeat] = useState<Repeat>(every);

  const now = new Date();
  const nextMonday = (() => {
    const d = at(now, 9);
    d.setDate(d.getDate() + (((8 - d.getDay()) % 7) || 7));
    return d;
  })();
  const quick: [string, Date, Repeat?][] = [
    ["In an hour", new Date(now.getTime() + 3600_000)],
    ["In 3 hours", new Date(now.getTime() + 3 * 3600_000)],
    ["This evening", at(now, 18)],
    ["Tomorrow morning", at(new Date(now.getTime() + 86400_000), 9)],
    ["Next Monday", nextMonday],
    ["Every Monday morning", nextMonday, "week"],
    ["Every weekday at 9", (() => {
      const d = at(now, 9);
      if (d <= now) d.setDate(d.getDate() + 1);
      while (d.getDay() === 0 || d.getDay() === 6) d.setDate(d.getDate() + 1);
      return d;
    })(), "weekday"],
  ];
  const visibleQuick = quick.filter(([label, d]) => label !== "This evening" || d > now);

  const choose = (d: Date, r: Repeat = "") => {
    onChange(key(d), r);
    setOpen(false);
  };

  return (
    <div className="reminder">
      <button className={`ghost small remind-btn ${remind ? "set" : ""}`} onClick={() => setOpen(!open)} title="Remind me about this note">
        🔔 {remind ? describeReminder(remind, every) : "Remind me"}
      </button>
      {open && (
        <div className="reminder-menu" onMouseLeave={() => setOpen(false)}>
          <div className="reminder-quick">
            {visibleQuick.map(([label, d, r]) => (
              <button key={label} className="reminder-item" onClick={() => choose(d, r)}>
                <span>{label}</span>
                <span className="muted small-text">{describeReminder(key(d), r)}</span>
              </button>
            ))}
          </div>
          <div className="reminder-custom">
            <div className="row">
              <input type="date" value={day} onChange={(e) => setDay(e.target.value)} />
              <input type="time" value={time} onChange={(e) => setTime(e.target.value)} />
            </div>
            <select value={repeat} onChange={(e) => setRepeat(e.target.value as Repeat)}>
              <option value="">Just once</option>
              <option value="day">Every day</option>
              <option value="weekday">Every weekday</option>
              <option value="week">Every week on {DAYS[(parse(day) ?? now).getDay()]}</option>
              <option value="month">Every month</option>
            </select>
            <button className="small" disabled={!day} onClick={() => choose(parse(`${day}T${time || "09:00"}`) ?? now, repeat)}>
              Set reminder
            </button>
          </div>
          {remind && (
            <button
              className="ghost small"
              onClick={() => {
                onChange("", "");
                setOpen(false);
              }}
            >
              Clear reminder
            </button>
          )}
        </div>
      )}
    </div>
  );
}
