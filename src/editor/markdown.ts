// Markdown <-> editor conversion.
//
// Seeds are saved as GitHub-flavoured Markdown so the Garden stays readable on
// GitHub and in any editor. The editor itself is rich text (TipTap), so we
// convert both ways:
//
//   load:  Markdown --marked--> HTML --(post-process)--> TipTap parses HTML
//   save:  TipTap JSON --docToMarkdown--> Markdown
//
// Chips are stored as ordinary links with a custom scheme, so they degrade to
// readable links anywhere else:
//
//   person  [@Sarah Chen](person:sarah@example.com)
//   bed     [#q1-planning](bed:q1-planning)
//   theme   [#hiring](theme:hiring)
//   jira    [PLAT-1234](jira:PLAT-1234)
//   date    [Dec 19, 2026](date:2026-12-19)

import { Marked } from "marked";
import type { JSONContent } from "@tiptap/core";

const marked = new Marked({ gfm: true, breaks: false });

// ---------------------------------------------------------------- load

export function markdownToHtml(markdown: string): string {
  const raw = marked.parse(markdown, { async: false }) as string;
  const doc = new DOMParser().parseFromString(`<body>${raw}</body>`, "text/html");
  convertChips(doc);
  convertTaskLists(doc);
  // marked keeps the final newline of a code block; the editor shouldn't.
  for (const code of Array.from(doc.querySelectorAll("pre > code"))) {
    code.textContent = (code.textContent ?? "").replace(/\n$/, "");
  }
  return doc.body.innerHTML;
}

function convertChips(doc: Document) {
  for (const a of Array.from(doc.querySelectorAll("a[href]"))) {
    const href = a.getAttribute("href") ?? "";
    const m = href.match(/^(person|bed|theme|jira|date):(.*)$/);
    if (!m) continue;
    const [, kind, rawValue] = m;
    const value = decodeURIComponent(rawValue);
    const text = a.textContent ?? "";
    const span = doc.createElement("span");
    span.setAttribute("data-type", kind);
    if (kind === "person" || kind === "bed" || kind === "theme") {
      span.setAttribute("data-id", value);
      span.setAttribute("data-label", text.replace(/^[@#]/, ""));
    } else if (kind === "jira") {
      span.setAttribute("data-key", value);
    } else {
      span.setAttribute("data-date", value);
    }
    span.textContent = text;
    a.replaceWith(span);
  }
}

function convertTaskLists(doc: Document) {
  for (const ul of Array.from(doc.querySelectorAll("ul"))) {
    const items = Array.from(ul.children).filter((c) => c.tagName === "LI");
    if (!items.some(findLeadingCheckbox)) continue;
    // Markdown merges a bullet list and a task list separated by a blank line
    // into one list. Split it into runs so no checkbox is lost.
    const runs: { task: boolean; items: Element[] }[] = [];
    for (const li of items) {
      const task = Boolean(findLeadingCheckbox(li));
      if (runs.length && runs[runs.length - 1].task === task) runs[runs.length - 1].items.push(li);
      else runs.push({ task, items: [li] });
    }
    const lists = runs.map((run) => {
      const list = doc.createElement("ul");
      for (const li of run.items) list.appendChild(li);
      if (run.task) markTaskList(list, run.items);
      return list;
    });
    ul.replaceWith(...lists);
  }
}

function markTaskList(ul: Element, items: Element[]) {
  ul.setAttribute("data-type", "taskList");
  for (const li of items) {
    const box = findLeadingCheckbox(li)!;
    li.setAttribute("data-type", "taskItem");
    li.setAttribute("data-checked", box.hasAttribute("checked") ? "true" : "false");
    const next = box.nextSibling;
    box.remove();
    if (next && next.nodeType === Node.TEXT_NODE) {
      next.textContent = (next.textContent ?? "").replace(/^\s+/, "");
    }
  }
}

function findLeadingCheckbox(li: Element): Element | null {
  let el: Element | null = li.firstElementChild;
  // Loose lists wrap the checkbox in a <p>.
  if (el?.tagName === "P") el = el.firstElementChild;
  return el?.tagName === "INPUT" && el.getAttribute("type") === "checkbox" ? el : null;
}

// ---------------------------------------------------------------- save

export function docToMarkdown(doc: JSONContent): string {
  const out = blocks(doc.content ?? []);
  return out ? out.replace(/\n{3,}/g, "\n\n").trimEnd() + "\n" : "";
}

function blocks(nodes: JSONContent[]): string {
  return nodes
    .map(block)
    .filter((s) => s !== "")
    .join("\n\n");
}

function block(node: JSONContent): string {
  switch (node.type) {
    case "paragraph":
      return escapeLineStart(inline(node.content ?? []).replace(/[ \t]+$/gm, ""));
    case "heading": {
      const level = Math.min(Math.max(Number(node.attrs?.level ?? 1), 1), 6);
      return `${"#".repeat(level)} ${inline(node.content ?? [])}`;
    }
    case "bulletList":
      return listItems(node, () => "- ");
    case "orderedList": {
      const start = Number(node.attrs?.start ?? 1);
      return listItems(node, (i) => `${start + i}. `);
    }
    case "taskList":
      return listItems(node, (_i, item) => (item.attrs?.checked ? "- [x] " : "- [ ] "), 2);
    case "blockquote":
      return blocks(node.content ?? [])
        .split("\n")
        .map((l) => (l ? `> ${l}` : ">"))
        .join("\n");
    case "codeBlock": {
      const text = (node.content ?? []).map((t) => t.text ?? "").join("");
      const fence = text.includes("```") ? "~~~~" : "```";
      return `${fence}${node.attrs?.language ?? ""}\n${text}\n${fence}`;
    }
    case "horizontalRule":
      return "---";
    default:
      // Unknown block: keep its text rather than lose it.
      return node.content ? blocks(node.content) : "";
  }
}

function listItems(
  list: JSONContent,
  marker: (index: number, item: JSONContent) => string,
  fixedIndent?: number,
): string {
  return (list.content ?? [])
    .map((item, i) => {
      const m = marker(i, item);
      const indent = " ".repeat(fixedIndent ?? m.length);
      const children = item.content ?? [];
      const body = children
        .map((child, j) => {
          const text = block(child);
          if (j === 0) return text;
          // A nested list hugs its parent line; further paragraphs get a blank line.
          const isList = /List$/.test(child.type ?? "");
          return (isList ? "\n" : "\n\n") + text;
        })
        .join("");
      return m + body.split("\n").map((l, k) => (k === 0 || l === "" ? l : indent + l)).join("\n");
    })
    .join("\n");
}

// Inline content ------------------------------------------------------

type MarkName = "link" | "bold" | "italic" | "strike" | "code";
const MARK_ORDER: MarkName[] = ["link", "bold", "italic", "strike", "code"];
const DELIM: Record<Exclude<MarkName, "link">, string> = {
  bold: "**",
  italic: "_",
  strike: "~~",
  code: "`",
};

interface OpenMark {
  name: MarkName;
  href?: string;
}

function marksOf(node: JSONContent): OpenMark[] {
  const found: OpenMark[] = [];
  for (const m of node.marks ?? []) {
    if ((MARK_ORDER as string[]).includes(m.type)) {
      found.push({ name: m.type as MarkName, href: m.attrs?.href });
    }
  }
  return found.sort((a, b) => MARK_ORDER.indexOf(a.name) - MARK_ORDER.indexOf(b.name));
}

const sameMark = (a: OpenMark, b: OpenMark) => a.name === b.name && a.href === b.href;

function open(m: OpenMark) {
  return m.name === "link" ? "[" : DELIM[m.name];
}
function close(m: OpenMark) {
  return m.name === "link" ? `](${m.href ?? ""})` : DELIM[m.name];
}

function inline(nodes: JSONContent[]): string {
  let out = "";
  const stack: OpenMark[] = [];

  const closeTo = (keep: number) => {
    while (stack.length > keep) out += close(stack.pop()!);
  };

  const sharedPrefix = (marks: OpenMark[]) => {
    let keep = 0;
    while (keep < stack.length && marks.some((m) => sameMark(m, stack[keep]))) keep++;
    return keep;
  };

  nodes.forEach((node, i) => {
    if (node.type !== "text") {
      closeTo(0);
      out += inlineAtom(node);
      return;
    }
    const marks = marksOf(node);
    closeTo(sharedPrefix(marks));

    let text = node.text ?? "";
    const isCode = marks.some((m) => m.name === "code");
    const toOpen = marks.filter((m) => !stack.some((s) => sameMark(s, m)));

    // Delimiters can't sit next to whitespace, so move it outside them.
    const lead = toOpen.length ? (text.match(/^\s+/)?.[0] ?? "") : "";
    text = text.slice(lead.length);
    out += lead;
    if (!text) return;
    for (const m of toOpen) {
      out += open(m);
      stack.push(m);
    }

    // Only marks the next node doesn't share are closed after this text.
    const next = nodes[i + 1];
    const keepAfter = next?.type === "text" ? sharedPrefix(marksOf(next)) : 0;
    const trail = keepAfter < stack.length ? (text.match(/\s+$/)?.[0] ?? "") : "";
    const body = text.slice(0, text.length - trail.length);
    out += isCode ? body : escapeInline(body);
    if (trail) {
      closeTo(keepAfter);
      out += trail;
    }
  });
  closeTo(0);
  return out;
}

function inlineAtom(node: JSONContent): string {
  const a = node.attrs ?? {};
  switch (node.type) {
    case "hardBreak":
      return "\\\n";
    case "person":
      return `[@${a.label ?? a.id}](person:${encodeURI(String(a.id ?? ""))})`;
    case "bed":
      return `[#${a.label ?? a.id}](bed:${encodeURI(String(a.id ?? ""))})`;
    case "theme":
      return `[#${a.label ?? a.id}](theme:${encodeURI(String(a.id ?? ""))})`;
    case "jira":
      return `[${a.key}](jira:${a.key})`;
    case "date":
      return `[${formatDateLabel(String(a.date))}](date:${a.date})`;
    case "image":
      return `![${a.alt ?? ""}](${a.src ?? ""})`;
    default:
      return node.text ?? "";
  }
}

function escapeInline(text: string): string {
  return text
    .replace(/\\/g, "\\\\")
    .replace(/([*`~])/g, "\\$1")
    .replace(/\[(?=[^\]]*\]\()/g, "\\[")
    .replace(/(^|\W)_|_(?=\W|$)/g, (m) => m.replace("_", "\\_"));
}

function escapeLineStart(text: string): string {
  return text.replace(/^(#{1,6} |>|[-+] |\d+[.)] )/, (m) =>
    /^\d/.test(m) ? m.replace(/([.)])/, "\\$1") : "\\" + m,
  );
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "2026-12-19" -> "Dec 19, 2026" (stable, timezone-free). */
export function formatDateLabel(iso: string): string {
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return iso;
  return `${MONTHS[Number(m[2]) - 1]} ${Number(m[3])}, ${m[1]}`;
}
