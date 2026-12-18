// Recent Forage searches, newest first, each only once, kept in localStorage.

const KEY = "bloom-forage-history";
const MAX = 12;

/** `list` with `q` moved (or added) to the top: a repeat, ignoring case and spacing, replaces the older one. */
export function remember(list: string[], q: string, max = MAX): string[] {
  const clean = q.trim().replace(/\s+/g, " ");
  if (!clean) return list;
  const same = (s: string) => s.trim().replace(/\s+/g, " ").toLowerCase() === clean.toLowerCase();
  return [clean, ...list.filter((s) => !same(s))].slice(0, max);
}

export function loadRecent(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    return Array.isArray(v) ? v.filter((s): s is string => typeof s === "string") : [];
  } catch {
    return [];
  }
}

export function saveRecent(list: string[]) {
  localStorage.setItem(KEY, JSON.stringify(list));
}
