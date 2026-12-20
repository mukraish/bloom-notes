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

/** A deadline at the end of what's typed: "by Wednesday ", "due Dec 28 ", "before 1/15 ". */
export const DEADLINE =
  /(?:^|\s)(?:by|before|due|until)\s+((?:mon|tues?|wed(?:nes)?|thu(?:rs)?|fri|sat(?:ur)?|sun)(?:day)?|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.? \d{1,2}(?:st|nd|rd|th)?|\d{1,2}\/\d{1,2}|today|tonight|tomorrow|eod)[.,;]?\s$/i;

/** The date a deadline means: the next such weekday, or the nearest such day
 * of the year that isn't long past. */
export function resolveDeadline(word: string, now: Date): string | null {
  const w = word.trim().toLowerCase().replace(/[.,;]$/, "");
  const word_ = resolveDateWord(w === "tonight" ? "today" : w, now);
  if (word_) return word_;
  const day = DAYS.findIndex((d) => w.startsWith(d));
  if (day >= 0 && !/\d/.test(w)) return toIsoDate(addDays(now, ((day - now.getDay() + 7) % 7) || 7));
  const named = w.match(/^([a-z]{3})[a-z]*\.? (\d{1,2})/);
  const slashed = w.match(/^(\d{1,2})\/(\d{1,2})$/);
  const month = named ? MONTHS.findIndex((m) => m.toLowerCase() === named[1]) : slashed ? Number(slashed[1]) - 1 : -1;
  const date = Number((named ?? slashed)?.[2]);
  if (month < 0 || month > 11 || !date) return null;
  for (const year of [now.getFullYear(), now.getFullYear() + 1]) {
    const d = new Date(year, month, date);
    if (d.getDate() !== date) return null;
    if ((now.getTime() - d.getTime()) / 86_400_000 < 60) return toIsoDate(d);
  }
  return null;
}

/** Turns the deadline that ends a to-do line into a date: "- [ ] Review it by
 * tomorrow" → "… by [Tomorrow](date:2026-12-20)". Other lines are left alone. */
export function datedTodos(markdown: string, now: Date = new Date()): string {
  return markdown
    .split("\n")
    .map((line) => {
      if (!/^\s*[-*+] \[ \] /.test(line)) return line;
      const word = `${line.trimEnd()} `.match(DEADLINE)?.[1];
      const iso = word && resolveDeadline(word, now);
      if (!word || !iso) return line;
      const at = line.toLowerCase().lastIndexOf(word.toLowerCase());
      return `${line.slice(0, at)}[${relativeDateLabel(iso, now)}](date:${iso})${line.slice(at + word.length)}`;
    })
    .join("\n");
}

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
