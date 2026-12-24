// What came out of a transcribed meeting, as groups to look over and as
// Markdown for the note.

import { dateChip } from "../editor/fillIn";
import type { ListenItem, ListenOutcome } from "./types";

export interface OutcomeGroup {
  title: string;
  items: ListenItem[];
}

export function groups(o: Pick<ListenOutcome, "items" | "told_apart">): OutcomeGroup[] {
  const todos = o.items.filter((i) => i.kind === "todo");
  return [
    { title: "Key points", items: o.items.filter((i) => i.kind === "point") },
    { title: "You agreed to", items: todos.filter((i) => i.who === "me") },
    { title: "Others agreed to", items: todos.filter((i) => i.who && i.who !== "me") },
    { title: o.told_apart ? "Someone else agreed to" : "Agreed to, but it isn't clear by whom", items: todos.filter((i) => !i.who) },
    { title: "Decided", items: o.items.filter((i) => i.kind === "decision") },
    { title: "Still open", items: o.items.filter((i) => i.kind === "question") },
  ].filter((g) => g.items.length > 0);
}

const some = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** "In all: 4 to-dos (2 yours, 2 others'), 1 decision · 32 min" */
export function total(o: Pick<ListenOutcome, "items" | "minutes">): string {
  const todos = o.items.filter((i) => i.kind === "todo");
  const mine = todos.filter((i) => i.who === "me").length;
  const parts = [
    o.items.some((i) => i.kind === "point") && some(o.items.filter((i) => i.kind === "point").length, "key point"),
    todos.length > 0 && `${some(todos.length, "to-do")} (${mine} yours, ${todos.length - mine} ${mine ? "others'" : "for others or unclear"})`,
    ...(["decision", "question"] as const).map((k) => {
      const n = o.items.filter((i) => i.kind === k).length;
      return n > 0 && some(n, k === "question" ? "open question" : k);
    }),
  ].filter(Boolean);
  return `${parts.length ? `In all: ${parts.join(", ")}` : "Nothing to note"}${o.minutes > 0 ? ` · ${o.minutes} min` : ""}`;
}

/** One outcome as a line of the note. Other people's to-dos name them. */
export function line(i: ListenItem): string {
  const text = i.text.trim();
  if (i.kind !== "todo") return `- ${text}`;
  return `- [ ] ${i.who && i.who !== "me" ? `@${i.who} ` : ""}${text}${i.due ? ` ${dateChip(i.due)}` : ""}`;
}

/** The chosen outcomes, for the note. */
export function outcomeMarkdown(o: ListenOutcome, chosen: ListenItem[], withSummary = true): string {
  const out = ["## From the meeting", ""];
  if (o.summary && withSummary) out.push(o.summary, "");
  for (const g of groups({ ...o, items: chosen })) out.push(`**${g.title}**`, "", ...g.items.map(line), "");
  return out.join("\n").trim();
}
