// Natural-language date words -> ISO dates, and friendly labels for chips.

const DAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];

export function toIsoDate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function addDays(d: Date, n: number): Date {
  const copy = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  copy.setDate(copy.getDate() + n);
  return copy;
}

/**
 * "today", "eod", "tomorrow", "next week" (next Monday) and
 * "next fri"/"next friday" (the next Friday after today).
 */
export function resolveDateWord(word: string, now: Date): string | null {
  const w = word.trim().toLowerCase();
  if (w === "today" || w === "eod") return toIsoDate(now);
  if (w === "tomorrow") return toIsoDate(addDays(now, 1));
  if (w === "next week") {
    const ahead = ((1 - now.getDay() + 7) % 7) || 7;
    return toIsoDate(addDays(now, ahead));
  }
  const m = w.match(/^next (sun|mon|tue|wed|thu|fri|sat)[a-z]*$/);
  if (m) {
    const target = DAYS.indexOf(m[1]);
    const ahead = ((target - now.getDay() + 7) % 7) || 7;
    return toIsoDate(addDays(now, ahead));
  }
  return null;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const DAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** "Today", "Tomorrow", "Fri", "Dec 19" or "Dec 19, 2027". */
export function relativeDateLabel(iso: string, now: Date = new Date()): string {
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return iso;
  const date = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const diff = Math.round((date.getTime() - today.getTime()) / 86_400_000);
  if (diff === 0) return "Today";
  if (diff === 1) return "Tomorrow";
  if (diff === -1) return "Yesterday";
  if (diff > 1 && diff < 7) return DAY_NAMES[date.getDay()];
  const base = `${MONTHS[date.getMonth()]} ${date.getDate()}`;
  return date.getFullYear() === now.getFullYear() ? base : `${base}, ${date.getFullYear()}`;
}
