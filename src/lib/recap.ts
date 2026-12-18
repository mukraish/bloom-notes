// The numbers behind "Your garden so far", for all time or for the months
// you pick by clicking their flowers.

import type { RecapData, RecapSeed } from "./types";

/** Minutes the Gardener saves you per piece of work: rough, stated on the page. */
export const MINUTES_SAVED = {
  sorted: 1, // filing a note into the right bed
  named: 0.5, // giving a note a title
  tagged: 0.5, // tagging a note
  related: 0.5, // each related note found
  suggested: 0.5, // each to-do pulled out for you
  meeting: 1, // meeting title, time and people filled in
  jira: 0.5, // each issue status looked up
  confluence: 0.5, // each page previewed
  answer: 3, // an answer from your notes, with sources
  tool: 3, // a note tool (summarize, what's missing…)
  summary: 5, // a field or bed summary
  harvest: 15, // a report or harvest written
};

const WORDS_PER_PAGE = 500;
const TYPING_WPM = 40;

export interface Work {
  key: keyof typeof MINUTES_SAVED;
  icon: string;
  label: string;
  count: number;
  minutes: number;
}

export interface Connection {
  name: string;
  connected: boolean;
  hint: string;
  /** What it did for you in the period. */
  usage: string;
}

export interface RecapStats {
  /** "All time" or "Nov – Dec 2026". */
  range: string;
  days: number;
  firstDay: string | null;
  seeds: number;
  words: number;
  chars: number;
  pages: number;
  typingMins: number;
  avgWords: number;
  longest: { title: string; words: number } | null;
  sproutsPlanted: number;
  bloomed: number;
  openNow: number;
  people: number;
  topPeople: { name: string; notes: number }[];
  meetings: number;
  beds: number;
  tags: { tag: string; notes: number }[];
  extras: { images: number; diagrams: number; charts: number; links: number; noteLinks: number; dates: number };
  streak: number;
  activeDays: number;
  minutesInBloom: number;
  visits: number;
  searches: number;
  peakHour: number | null;
  bestWeekday: string | null;
  work: Work[];
  savedMins: number;
  harvests: number;
  connections: Connection[];
  gardener: string;
  facts: string[];
  months: { key: string; label: string; seeds: number; bloomed: number; words: number }[];
}

const pad = (n: number) => String(n).padStart(2, "0");
const localDay = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const monthLabel = (key: string, opts: Intl.DateTimeFormatOptions) => new Date(`${key}-15T12:00:00`).toLocaleDateString(undefined, opts);
const dayOf = (d: string) => new Date(`${d.slice(0, 10)}T12:00:00`);

/** "Dec 2026", "Nov – Dec 2026", "Oct, Dec 2026"… */
export function rangeLabel(months: string[]): string {
  if (!months.length) return "All time";
  const sorted = [...months].sort();
  const label = (k: string, year: boolean) => monthLabel(k, year ? { month: "short", year: "numeric" } : { month: "short" });
  const sameYear = sorted.every((k) => k.slice(0, 4) === sorted[0].slice(0, 4));
  const consecutive = sorted.every((k, i) => !i || (dayOf(`${k}-01`).getTime() - dayOf(`${sorted[i - 1]}-01`).getTime()) / 86400000 < 32);
  if (sorted.length === 1) return label(sorted[0], true);
  if (consecutive) return `${label(sorted[0], !sameYear)} – ${label(sorted[sorted.length - 1], true)}`;
  return sameYear ? `${sorted.map((k) => label(k, false)).join(", ")} ${sorted[0].slice(0, 4)}` : sorted.map((k) => label(k, true)).join(", ");
}

function longestRun(days: string[]): number {
  const sorted = [...new Set(days)].sort();
  let best = 0;
  let run = 0;
  sorted.forEach((d, i) => {
    run = i && Math.round((dayOf(d).getTime() - dayOf(sorted[i - 1]).getTime()) / 86400000) === 1 ? run + 1 : 1;
    best = Math.max(best, run);
  });
  return best;
}

const hourName = (h: number) => (h < 5 ? "night-owl" : h < 12 ? "morning" : h < 17 ? "afternoon" : h < 21 ? "evening" : "night-owl");
const clock = (h: number) => new Date(2026, 0, 1, h).toLocaleTimeString(undefined, { hour: "numeric" });

export function recap(data: RecapData, picked: string[], now = new Date()): RecapStats {
  const inRange = (day: string) => !picked.length || picked.includes(day.slice(0, 7));
  const mine = data.seeds.filter((s) => !s.harvest);
  const seeds = mine.filter((s) => inRange(s.created));
  const blooms = data.blooms.filter(inRange);
  const activity = data.activity.filter((a) => inRange(a.day));
  const logged = (kind: string) => data.work.filter((w) => w.kind === kind && inRange(w.day)).reduce((n, w) => n + w.amount, 0);
  const sum = (f: (s: RecapSeed) => number) => seeds.reduce((n, s) => n + f(s), 0);

  // People: in how many notes each one comes up.
  const byPerson = new Map<string, number>();
  for (const s of seeds) for (const p of s.people) byPerson.set(p, (byPerson.get(p) ?? 0) + 1);
  const byTag = new Map<string, number>();
  for (const s of seeds) for (const t of s.tags) byTag.set(t, (byTag.get(t) ?? 0) + 1);

  // When you write: the hour and weekday most notes start.
  const hours = new Array(24).fill(0);
  const weekdays = new Array(7).fill(0);
  for (const s of seeds) {
    const h = Number(s.created.slice(11, 13));
    if (!isNaN(h)) hours[h]++;
    weekdays[dayOf(s.created).getDay()]++;
  }
  const peakHour = seeds.length ? hours.indexOf(Math.max(...hours)) : null;
  const bestDay = seeds.length ? weekdays.indexOf(Math.max(...weekdays)) : -1;

  const words = sum((s) => s.words);
  const longest = seeds.reduce<RecapSeed | null>((a, s) => (!a || s.words > a.words ? s : a), null);
  const harvests = data.seeds.filter((s) => s.harvest && inRange(s.created)).length;
  const summaries = logged("summary") || data.summaries.filter(inRange).length;

  const work: Work[] = (
    [
      ["sorted", "🧭", "notes filed into the right bed", logged("sorted")],
      ["named", "🏷️", "notes named", seeds.filter((s) => s.named_by_gardener).length],
      ["tagged", "🔖", "notes tagged", seeds.filter((s) => s.tags.length).length],
      ["related", "🔗", "related notes found", sum((s) => s.related_found)],
      ["suggested", "🌱", "to-dos pulled out for you", sum((s) => s.sprouts_suggested)],
      ["meeting", "📅", "meetings filled in for you", seeds.filter((s) => s.meeting).length],
      ["jira", "🎫", "Jira issues looked up", sum((s) => s.jira)],
      ["confluence", "📘", "Confluence pages previewed", sum((s) => s.confluence)],
      ["answer", "🌿", "questions answered", logged("answer")],
      ["tool", "🧰", "note tools run", logged("tool")],
      ["summary", "📝", "summaries written", summaries],
      ["harvest", "🧺", "reports and harvests written", harvests],
    ] as [keyof typeof MINUTES_SAVED, string, string, number][]
  )
    .map(([key, icon, label, count]) => ({ key, icon, label, count, minutes: count * MINUTES_SAVED[key] }))
    .filter((w) => w.count > 0)
    .sort((a, b) => b.minutes - a.minutes);
  const savedMins = work.reduce((n, w) => n + w.minutes, 0);

  const meetings = seeds.filter((s) => s.meeting).length;
  const pct = (n: number) => (seeds.length ? Math.round((n / seeds.length) * 100) : 0);
  const used = (n: number, what: string) => `${n.toLocaleString()} ${what}`;
  const connections: Connection[] = data.connections.map((c) => ({
    ...c,
    usage:
      c.name === "Google Calendar"
        ? `${used(meetings, meetings === 1 ? "note" : "notes")} tied to a meeting · ${pct(meetings)}% of your notes`
        : c.name === "Jira"
          ? `${used(sum((s) => s.jira), "issue links")} in ${seeds.filter((s) => s.jira).length} notes`
          : c.name === "Confluence"
            ? `${used(sum((s) => s.confluence), "page links")} in ${seeds.filter((s) => s.confluence).length} notes`
            : c.connected
              ? "Your garden is backed up"
              : "Not backed up yet",
  }));

  const daysWritten = seeds.map((s) => s.created.slice(0, 10));
  const first = mine.map((s) => s.created.slice(0, 10)).sort()[0] ?? null;
  const peopleTop = [...byPerson.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([name, notes]) => ({ name, notes }));

  // Little things worth knowing, from what's there.
  const facts: string[] = [];
  if (words >= 200) {
    const novels = words / 90000;
    facts.push(novels >= 0.5 ? `You've written ${words.toLocaleString()} words: about ${novels.toFixed(1)} novels' worth.` : `You've written ${words.toLocaleString()} words: about ${Math.max(1, Math.round(words / WORDS_PER_PAGE))} pages of a book.`);
  }
  if (peakHour !== null) facts.push(`You're a ${hourName(peakHour)} gardener: most notes start around ${clock(peakHour)}.`);
  if (bestDay >= 0) facts.push(`${new Date(2026, 0, 4 + bestDay).toLocaleDateString(undefined, { weekday: "long" })} is when you plant the most.`);
  if (peopleTop[0]) facts.push(`${peopleTop[0].name} comes up the most, in ${peopleTop[0].notes} ${peopleTop[0].notes === 1 ? "note" : "notes"}.`);
  if (longest && longest.words > 50) facts.push(`Your longest note is “${longest.title || "Untitled"}”, at ${longest.words.toLocaleString()} words.`);
  if (!picked.length && blooms.length + data.open_sprouts > 0) facts.push(`You've finished ${Math.round((blooms.length / (blooms.length + data.open_sprouts)) * 100)}% of the sprouts you've planted.`);
  const tagTop = [...byTag.entries()].sort((a, b) => b[1] - a[1])[0];
  if (tagTop && tagTop[1] > 1) facts.push(`Your biggest theme is #${tagTop[0]}, in ${tagTop[1]} notes.`);
  const thisDay = localDay(now).slice(5);
  const onThisDay = mine.filter((s) => s.created.slice(5, 10) === thisDay && s.created.slice(0, 10) !== localDay(now));
  if (onThisDay[0]) facts.push(`On this day in ${monthLabel(onThisDay[0].created.slice(0, 7), { month: "long", year: "numeric" })} you wrote “${onThisDay[0].title || "Untitled"}”.`);
  if (savedMins >= 60) facts.push(`The Gardener has saved you about ${(savedMins / 60).toFixed(1)} hours: roughly ${Math.max(1, Math.round(savedMins / 25))} coffee breaks.`);

  const months = [];
  for (let i = 11; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 15);
    const key = `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
    const ofMonth = mine.filter((s) => s.created.startsWith(key));
    months.push({
      key,
      label: monthLabel(key, { month: "short" }),
      seeds: ofMonth.length,
      bloomed: data.blooms.filter((b) => b.startsWith(key)).length,
      words: ofMonth.reduce((n, s) => n + s.words, 0),
    });
  }

  return {
    range: rangeLabel(picked),
    days: first ? Math.max(1, Math.round((dayOf(localDay(now)).getTime() - dayOf(first).getTime()) / 86400000) + 1) : 0,
    firstDay: first,
    seeds: seeds.length,
    words,
    chars: sum((s) => s.chars),
    pages: Math.round((words / WORDS_PER_PAGE) * 10) / 10,
    typingMins: Math.round(words / TYPING_WPM),
    avgWords: seeds.length ? Math.round(words / seeds.length) : 0,
    longest: longest ? { title: longest.title || "Untitled", words: longest.words } : null,
    sproutsPlanted: sum((s) => s.sprouts),
    bloomed: blooms.length,
    openNow: data.open_sprouts,
    people: byPerson.size,
    topPeople: peopleTop,
    meetings,
    beds: new Set(seeds.map((s) => s.bed).filter(Boolean)).size,
    tags: [...byTag.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([tag, notes]) => ({ tag, notes })),
    extras: { images: sum((s) => s.images), diagrams: sum((s) => s.diagrams), charts: sum((s) => s.charts), links: sum((s) => s.links), noteLinks: sum((s) => s.note_links), dates: sum((s) => s.dates) },
    streak: longestRun(daysWritten),
    activeDays: new Set([...daysWritten, ...activity.filter((a) => a.active_mins > 0 || a.visits > 0).map((a) => a.day)]).size,
    minutesInBloom: Math.round(activity.reduce((n, a) => n + a.active_mins, 0)),
    visits: Math.round(activity.reduce((n, a) => n + a.visits, 0)),
    searches: Math.round(activity.reduce((n, a) => n + a.searches, 0)),
    peakHour,
    bestWeekday: bestDay >= 0 ? new Date(2026, 0, 4 + bestDay).toLocaleDateString(undefined, { weekday: "long" }) : null,
    work,
    savedMins,
    harvests,
    connections,
    gardener: data.gardener,
    facts,
    months,
  };
}

/** "45 min", "3.2 hours". */
export function duration(mins: number): string {
  return mins < 90 ? `${Math.round(mins)} min` : `${(mins / 60).toFixed(mins < 600 ? 1 : 0)} hours`;
}
