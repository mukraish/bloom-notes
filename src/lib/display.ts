// How notes read outside the editor: in snippets, reports, the Gardener's
// answers and to-do lists. The Markdown keeps its portable syntax
// ([@Name](person:…), [[Title]], **bold**); here it turns back into what it
// means, so people are name chips, links are just their text, and dates say
// "Wed" instead of 2026-12-23.

import { markdownToHtml } from "../editor/markdown";
import { relativeDateLabel } from "../editor/dates";

const WIKI = /\[\[([^[\]\n|#]+)(#[^[\]\n|]*)?(?:\|([^[\]\n]*))?\]\]/g;

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** Turns the chips Markdown makes into the same chips the editor shows, and [[links]] into links. */
function dress(root: HTMLElement) {
  for (const span of Array.from(root.querySelectorAll<HTMLElement>("span[data-type]"))) {
    const kind = span.dataset.type;
    span.classList.add("chip", `chip-${kind}`);
    if (kind === "date" && span.dataset.date) {
      span.title = span.dataset.date;
      span.textContent = `📅 ${relativeDateLabel(span.dataset.date)}`;
    }
    if (kind === "person" || kind === "theme" || kind === "bed") span.title = kind === "person" ? "Open their page" : "Open it";
  }
  // [[links]] live in text: walk the text nodes, outside code.
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const hits: Text[] = [];
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (n.textContent?.includes("[[") && !n.parentElement?.closest("code, pre")) hits.push(n as Text);
  }
  for (const t of hits) {
    const html = esc(t.textContent ?? "").replace(WIKI, (_all, title: string, _h, alias?: string) => {
      const target = title.trim();
      return `<a class="wikilink" data-target="${esc(target)}" title="Open “${esc(target)}”">${esc((alias ?? "").trim() || target)}</a>`;
    });
    const box = document.createElement("span");
    box.innerHTML = html;
    t.replaceWith(...Array.from(box.childNodes));
  }
}

/** Markdown for showing (not editing): chips, links and friendly dates. Raw HTML is escaped. */
export function displayHtml(md: string): string {
  const box = document.createElement("div");
  box.innerHTML = markdownToHtml(md.replace(/</g, "&lt;"));
  dress(box);
  return box.innerHTML;
}

/**
 * One line of a note (a snippet or a to-do) for showing inline: list marks,
 * headings and checkboxes go, a chip cut off by the end of a snippet keeps its
 * text, and the rest is dressed like {@link displayHtml}.
 */
export function inlineHtml(text: string): string {
  let t = text
    .replace(/\[([^\]\n]*)\]\([a-z]+:[^)\s]*$/, "$1") // a chip cut off at its link
    .replace(/\[\[([^\]\n]*)$/, "$1") // a [[link cut off
    .replace(/\[(@[^\]\n]*)$/, "$1") // a person cut off
    .replace(/(^|\n)\s*(?:#{1,6}\s+|>\s*|[-*+]\s+|\d+[.)]\s+)/g, "$1")
    .replace(/(^|\n|\s)\[( |x|X)\]\s+/g, (_a, pre: string, box: string) => `${pre}${box === " " ? "☐" : "☑"} `)
    .replace(/\s*✅\s*\d{4}-\d{2}-\d{2}/g, "")
    .replace(/\s*\n\s*/g, " · ")
    .trim();
  // A snippet cut inside **bold** leaves a stray "**".
  if ((t.match(/\*\*/g) ?? []).length % 2) t = t.replace(/\s*\*\*([^*]*)$/, " $1").trim();
  t = t.replace(/\s*·\s*$/, "");
  // Nothing at the start may read as a block (a list, heading or quote).
  t = t.replace(/^([-*+](?=\s)|>|#{1,6}(?=\s)|\d+(?=[.)]\s))/, "\\$1");
  const html = displayHtml(t);
  return html.replace(/^<p>/, "").replace(/<\/p>\s*$/, "");
}

/**
 * Clicks on dressed text: a [[link]] opens its note, a person or theme chip
 * opens its page. Returns true when it handled the click.
 */
export function followChip(target: EventTarget | null, findPerson: (name: string) => void, openTheme: (slug: string) => void): boolean {
  const el = target as HTMLElement | null;
  const link = el?.closest?.<HTMLElement>("a.wikilink");
  if (link) {
    window.dispatchEvent(new CustomEvent("bloom:open-title", { detail: link.dataset.target ?? link.textContent ?? "" }));
    return true;
  }
  const chip = el?.closest?.<HTMLElement>('[data-type="person"], [data-type="theme"]');
  if (!chip) return false;
  if (chip.dataset.type === "theme") openTheme(chip.dataset.id ?? "");
  else findPerson(chip.dataset.label ?? chip.dataset.id ?? (chip.textContent ?? "").replace(/^@/, ""));
  return true;
}
