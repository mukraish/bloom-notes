// Scratchpad pieces: split, merge, turn into to-dos, and say plainly what
// planting each one will do. Pure functions, so the logic is testable.

import type { GardenTree, Route } from "./types";

export interface Piece extends Route {
  include: boolean;
  editing: boolean;
}

const firstWords = (s: string, n = 7) =>
  s
    .replace(/^\s*([-*+]|\d+[.)])\s+(\[[ x]\]\s+)?/, "")
    .replace(/[*_`#>]/g, "")
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, n)
    .join(" ");

/** The parts a piece takes off the scratchpad. */
export const partsOf = (p: Route) => (p.parts?.length ? p.parts : [p.chunk]);

/** Top-level lines or bullets of a piece, each with its indented children. */
export function splitLines(text: string): string[] {
  const out: string[] = [];
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    if (/^\s{2,}\S/.test(line) && out.length) out[out.length - 1] += `\n${line}`;
    else out.push(line);
  }
  return out;
}

/** Can this piece be split, and how many ways? */
export const splitCount = (p: Route) => (p.parts?.length ?? 0) > 1 ? p.parts!.length : splitLines(p.chunk).length;

/** One piece per line or bullet. Each goes where the original was going (as a new seed). */
export function split(p: Piece): Piece[] {
  const source = (p.parts?.length ?? 0) > 1 ? p.parts! : splitLines(p.chunk);
  if (source.length < 2) return [p];
  return source.map((line) => ({
    ...p,
    chunk: line,
    parts: [line],
    formatted: line.trim(),
    title: firstWords(line),
    // A seed you'd add to would get every line anyway; keep that. New seeds get their own title.
    reason: "Split from a longer piece.",
    editing: false,
  }));
}

/** One piece from two: the first one's destination, both texts. */
export function merge(a: Piece, b: Piece): Piece {
  return {
    ...a,
    chunk: `${a.chunk}\n\n${b.chunk}`,
    parts: [...partsOf(a), ...partsOf(b)],
    formatted: `${a.formatted.trim()}\n\n${b.formatted.trim()}`,
    candidates: [...a.candidates, ...b.candidates.filter((c) => !a.candidates.some((x) => x.id === c.id))],
    reason: a.reason ? `${a.reason} (Merged with “${b.title || firstWords(b.chunk)}”.)` : "Merged.",
    editing: false,
  };
}

/** Every line as an open to-do. */
export function asTodos(markdown: string): string {
  return splitLines(markdown)
    .map((l) => l.trim().replace(/^([-*+]|\d+[.)])\s+(\[[ x]\]\s+)?/, ""))
    .filter((l) => l && !/^#+\s/.test(l))
    .map((l) => `- [ ] ${l}`)
    .join("\n");
}

const count = (re: RegExp, s: string) => (s.match(re) ?? []).length;

/** What planting this piece will do, in plain words. */
export function consequences(p: Route, tree: GardenTree | null, today = new Date()): string[] {
  const out: string[] = [];
  const stamp = today.toLocaleDateString(undefined, { month: "short", day: "numeric" });
  const lines = p.formatted.split("\n").filter((l) => l.trim()).length;
  if (p.action === "append" && p.seed_id) {
    out.push(`Adds ${lines} ${lines === 1 ? "line" : "lines"} to the end of “${p.seed_title || "Untitled seed"}”, under “From the scratchpad · ${stamp}”.`);
  } else {
    const where = p.bed
      ? `${tree?.plots.find((x) => x.slug === p.plot)?.title ?? p.plot} / ${p.bed_title ?? p.bed}`
      : "the seedbed, for the Gardener to sort later";
    if (p.new_bed) out.push(`Starts a new bed, ${where}.`);
    out.push(`Creates a new seed “${p.title.trim() || firstWords(p.formatted)}” in ${where}.`);
  }
  const todos = count(/^\s*[-*+] \[ \]/gm, p.formatted);
  if (todos) out.push(`${todos} open ${todos === 1 ? "to-do shows" : "to-dos show"} in Sprouts${/\(date:|due|by (mon|tue|wed|thu|fri)/i.test(p.formatted) ? " with a due date" : ""}.`);
  const people = new Set([...p.formatted.matchAll(/\[@([^\]]+)\]\(person:|(?:^|\s)@([A-Za-z][\w.-]*)/g)].map((m) => m[1] ?? m[2]));
  if (people.size) out.push(`Links it to ${[...people].map((n) => `@${n}`).join(", ")} on the Farmers page.`);
  const themes = new Set([...p.formatted.matchAll(/\[#([^\]]+)\]\(theme:|(?:^|\s)#([A-Za-z][\w-]+)/g)].map((m) => m[1] ?? m[2]));
  if (themes.size) out.push(`Tags ${[...themes].map((t) => `#${t}`).join(", ")}.`);
  if (/🌵/.test(p.formatted)) out.push("Shows up in Thorns.");
  out.push(partsOf(p).length > 1 ? `Takes these ${partsOf(p).length} parts off the scratchpad.` : "Takes this piece off the scratchpad.");
  return out;
}

export interface Hint {
  kind: "merge" | "split" | "todos";
  message: string;
  /** Piece indexes it's about. */
  pieces: number[];
}

/** Ways the pieces could be split, merged or changed. */
export function hints(pieces: Piece[]): Hint[] {
  const out: Hint[] = [];
  // Several pieces bound for the same seed or new seed title: one piece reads better.
  const byDest = new Map<string, number[]>();
  pieces.forEach((p, i) => {
    if (!p.include) return;
    const key = p.action === "append" ? `seed:${p.seed_id}` : p.bed ? `bed:${p.plot}/${p.bed}:${p.title.toLowerCase().trim()}` : "";
    if (key) byDest.set(key, [...(byDest.get(key) ?? []), i]);
  });
  for (const [key, ix] of byDest) {
    if (ix.length < 2) continue;
    const p = pieces[ix[0]];
    const where = key.startsWith("seed:") ? `“${p.seed_title || "Untitled seed"}”` : `a new seed “${p.title}”`;
    out.push({ kind: "merge", message: `${ix.length} pieces are going to ${where}. Merge them into one?`, pieces: ix });
  }
  pieces.forEach((p, i) => {
    if (!p.include) return;
    const lines = splitLines(p.chunk);
    const subjects = new Set(lines.map((l) => (l.match(/^\s*(idea|todo|q|question|decision|fyi|note|re|blocker)\s*[:-]/i)?.[1] ?? "").toLowerCase()).filter(Boolean));
    const shouldSplit = lines.length >= 6 || subjects.size >= 2;
    if (shouldSplit) {
      out.push({ kind: "split", message: `“${p.title || firstWords(p.chunk)}” mixes ${subjects.size >= 2 ? [...subjects].join(", ") : `${lines.length} lines`}. Split it into separate pieces?`, pieces: [i] });
    }
    const actionish = lines.filter((l) => /^\s*([-*+]\s+)?(todo|need to|ask|ping|send|follow up|schedule|book|email|call|review|fix|draft|update)\b/i.test(l)).length;
    if (!shouldSplit && lines.length >= 2 && actionish * 2 >= lines.length && !/\[ \]/.test(p.formatted)) {
      out.push({ kind: "todos", message: `“${p.title || firstWords(p.chunk)}” reads like a to-do list. Turn the lines into to-dos?`, pieces: [i] });
    }
  });
  return out;
}
