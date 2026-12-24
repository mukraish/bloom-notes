// What a meeting gave, put into the note as one "From the meeting" section:
// the summary first, then Key points, To-dos (real to-dos), Decisions and
// Open questions, each item added to its own group however many times you
// add. Nothing is moved or retyped: items are inserted where they belong,
// without taking the cursor from where you're typing.

import { generateJSON, type Editor, type JSONContent } from "@tiptap/core";
import type { Node as PMNode } from "@tiptap/pm/model";
import { markdownToHtml } from "./markdown";
import { line } from "../lib/listen";
import type { ListenItem } from "../lib/types";

export const SECTION = "From the meeting";
export const GROUP: Record<ListenItem["kind"], string> = { point: "Key points", todo: "To-dos", decision: "Decisions", question: "Open questions" };
const ORDER = [GROUP.point, GROUP.todo, GROUP.decision, GROUP.question];

const isList = (n: PMNode | null | undefined) => !!n && (n.type.name === "bulletList" || n.type.name === "taskList" || n.type.name === "orderedList");
const heading = (n: PMNode, level: number, text: string) => n.type.name === "heading" && n.attrs.level === level && n.textContent.trim().toLowerCase() === text.toLowerCase();

/** The section's top-level nodes, with where each starts. */
function section(editor: Editor): { at: number; end: number; nodes: { node: PMNode; pos: number }[] } | null {
  const doc = editor.state.doc;
  let at = -1;
  let end = doc.content.size;
  const nodes: { node: PMNode; pos: number }[] = [];
  doc.forEach((node, pos) => {
    if (at < 0) {
      if (heading(node, 2, SECTION)) at = pos;
      return;
    }
    if (end !== doc.content.size) return;
    if (node.type.name === "heading" && node.attrs.level <= 2) {
      end = pos;
      return;
    }
    nodes.push({ node, pos });
  });
  return at < 0 ? null : { at, end, nodes };
}

const json = (editor: Editor, md: string): JSONContent[] => (generateJSON(markdownToHtml(md), editor.extensionManager.extensions).content ?? []) as JSONContent[];

function insert(editor: Editor, pos: number, content: JSONContent | JSONContent[]) {
  editor.chain().insertContentAt(pos, content, { updateSelection: false }).run();
}

/** The section, made at the end of the note if it isn't there. */
function ensure(editor: Editor) {
  if (section(editor)) return;
  insert(editor, editor.state.doc.content.size, { type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: SECTION }] });
}

/** How an item reads in the note: a question asks. */
function itemMarkdown(i: ListenItem): string {
  if (i.kind === "question" && !/[?？]$/.test(i.text.trim())) return line({ ...i, text: `${i.text.trim().replace(/[.!]$/, "")}?` });
  return line(i);
}

/** One item, into its group (made if it isn't there, in the usual order). */
export function addItem(editor: Editor, i: ListenItem) {
  ensure(editor);
  const s = section(editor)!;
  const name = GROUP[i.kind];
  const list = json(editor, itemMarkdown(i))[0];
  if (!list) return;
  const k = s.nodes.findIndex((n) => heading(n.node, 3, name));
  if (k >= 0) {
    const next = s.nodes[k + 1];
    const kind = i.kind === "todo" ? "taskList" : "bulletList";
    if (next && isList(next.node) && next.node.type.name === kind) {
      // At the end of the group's list.
      insert(editor, next.pos + next.node.nodeSize - 1, list.content ?? []);
    } else {
      const h = s.nodes[k];
      insert(editor, h.pos + h.node.nodeSize, list);
    }
    return;
  }
  // A new group, before the first group that comes after it.
  const later = ORDER.slice(ORDER.indexOf(name) + 1);
  const before = s.nodes.find((n) => later.some((g) => heading(n.node, 3, g)));
  insert(editor, before ? before.pos : s.end, [{ type: "heading", attrs: { level: 3 }, content: [{ type: "text", text: name }] }, list]);
}

/** The summary, first in the section (once). */
export function addSummary(editor: Editor, summary: string) {
  const text = summary.trim();
  if (!text) return;
  ensure(editor);
  const s = section(editor)!;
  if (s.nodes.some((n) => n.node.type.name === "paragraph" && n.node.textContent.includes(text))) return;
  const h = editor.state.doc.nodeAt(s.at)!;
  insert(editor, s.at + h.nodeSize, json(editor, text));
}
