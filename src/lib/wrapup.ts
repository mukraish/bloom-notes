// Turns the wrap-up page into a note: what you did (filled in for you, with
// the context you add), meetings, what bloomed, what was missed, and
// tomorrow's focus as sprouts dated for tomorrow.

import { dateChip } from "../editor/fillIn";
import type { DayReview } from "./types";

export interface WrapupInput {
  /** Context you added, by note id or meeting id. */
  context: Record<string, string>;
  /** Notes and meetings to leave out. */
  skip: string[];
  missed: string;
  /** Tomorrow's focus, one item each. */
  focus: string[];
}

const one = (s: string) => s.trim().replace(/\s*\n+\s*/g, " ");

export function composeWrapup(r: DayReview, input: WrapupInput): string {
  const out: string[] = [];
  const add = (heading: string, lines: string[]) => {
    if (lines.length) out.push(`## ${heading}`, ...lines, "");
  };
  const ctx = (id: string) => (input.context[id]?.trim() ? `: ${one(input.context[id])}` : "");
  const kept = r.notes.filter((n) => !input.skip.includes(n.id));
  add(
    "Worked on",
    kept.map((n) => `- ${n.new ? "🌱 " : ""}[[${n.title || "Untitled"}]]${ctx(n.id)}`),
  );
  add(
    "Meetings",
    r.meetings
      .filter((m) => !input.skip.includes(m.event.id))
      .map((m) => {
        const t = new Date(m.event.start);
        const when = isNaN(t.getTime()) ? "" : ` (${t.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })})`;
        return `- ${m.event.title}${when}${ctx(m.event.id) || (m.seed_id ? "" : ": no notes taken")}`;
      }),
  );
  add("Done", r.bloomed.map((s) => `- ✓ ${s.text}${s.seed_title ? ` · [[${s.seed_title}]]` : ""}`));
  if (input.missed.trim()) add("Also today", input.missed.trim().split("\n").map((l) => l.trim()).filter(Boolean).map((l) => (l.startsWith("- ") ? l : `- ${l}`)));
  add(
    "Focus for tomorrow",
    input.focus.map(one).filter(Boolean).map((f) => `- [ ] ${f} ${dateChip(r.tomorrow)}`),
  );
  return out.join("\n").trim() + "\n";
}

/** A sprout's text for reading: people and links by name, dates left to the date chip beside it. */
export function plainSprout(text: string): string {
  return text
    .replace(/\s*\[[^\]]*\]\(date:\d{4}-\d{2}-\d{2}\)/g, "")
    .replace(/\[([^\]]+)\]\((?:person|theme|jira|bed|seed):[^)]*\)/g, "$1")
    .replace(/\s*✅\s*\d{4}-\d{2}-\d{2}/g, "")
    .trim();
}

/** A sprout carried into tomorrow's focus: its own date chip goes (tomorrow's replaces it). */
export function focusText(text: string): string {
  const cut = text.replace(/\s*\[[^\]]*\]\(date:\d{4}-\d{2}-\d{2}\)/g, "").trim();
  // "Renew passport due [Dec 1]" leaves its "due" behind.
  return cut === text.trim() ? cut : cut.replace(/\s(due|by|on|before)$/i, "");
}
