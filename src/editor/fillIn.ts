// Filling a note in from answers to the Gardener's "What's missing"
// questions: each answer goes where it belongs rather than as a dump of text.
//
//   Owner      **Owner:** [@Tom Becker](person:Tom%20Becker)
//   Due        **Due:** [Dec 19, 2026](date:2026-12-19)
//   Next step  - [ ] Book the cutover window by [Dec 19, 2026](date:2026-12-19)
//   the rest   **Success measure:** p95 under 2s
//
// A labelled line the note already has is updated in place; new ones go in a
// block at the top (under a leading heading), owner and due first.

import { formatDateLabel } from "./markdown";

export interface Answer {
  field: string;
  label: string;
  kind: string; // person | date | todo | text
  value: string;
}

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export function personChip(name: string): string {
  const n = name.trim().replace(/^@/, "");
  return `[@${n}](person:${encodeURI(n)})`;
}

export function dateChip(iso: string): string {
  return `[${formatDateLabel(iso)}](date:${iso})`;
}

/** The line an answer becomes. */
export function answerLine(a: Answer, due: string | null): string {
  const v = a.value.trim();
  if (a.kind === "person") return `**${a.label}:** ${v.split(/\s*(?:,|&| and )\s*/).filter(Boolean).map(personChip).join(", ")}`;
  if (a.kind === "date") return `**${a.label}:** ${dateChip(v)}`;
  if (a.kind === "todo") return `- [ ] ${v}${due ? ` by ${dateChip(due)}` : ""}`;
  return `**${a.label}:** ${v}`;
}

const ORDER = ["owner", "due", "next_step"];

export function applyAnswers(markdown: string, answers: Answer[]): string {
  const given = answers.filter((a) => a.value.trim());
  if (!given.length) return markdown;
  const due = given.find((a) => a.kind === "date")?.value.trim() || null;
  const lines = markdown.split("\n");
  const fresh: { order: number; line: string }[] = [];
  for (const a of given) {
    const line = answerLine(a, due);
    // Already in the note? Update that line.
    const at =
      a.kind === "todo"
        ? -1
        : lines.findIndex((l) => new RegExp(`^\\s*(?:[-*]\\s+)?\\*\\*${esc(a.label)}:?\\*\\*:?`, "i").test(l) || (a.field === "due" && /^\s*\*\*due date:?\*\*/i.test(l)));
    if (at >= 0) lines[at] = line;
    else fresh.push({ order: ORDER.includes(a.field) ? ORDER.indexOf(a.field) : ORDER.length, line });
  }
  if (!fresh.length) return lines.join("\n");
  fresh.sort((a, b) => a.order - b.order);
  const block = fresh.map((f) => f.line);
  // Owner/due/other lines read as one block; a to-do stands on its own line after them.
  const facts = block.filter((l) => !l.startsWith("- [ ]"));
  const todos = block.filter((l) => l.startsWith("- [ ]"));
  const insert = [...facts.flatMap((l, i) => (i < facts.length - 1 ? [l + "  "] : [l])), ...(facts.length && todos.length ? [""] : []), ...todos];
  // Under a leading heading, else at the very top.
  let i = 0;
  while (i < lines.length && !lines[i].trim()) i++;
  const under = i < lines.length && /^#{1,6}\s/.test(lines[i]) ? i + 1 : i;
  const before = lines.slice(0, under);
  const after = lines.slice(under);
  while (after.length && !after[0].trim()) after.shift();
  return [...before, ...(before.length ? [""] : []), ...insert, "", ...after].join("\n").replace(/\n{3,}/g, "\n\n");
}
