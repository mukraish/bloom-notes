// Obsidian-style [[links]] between notes. They stay plain `[[Title]]` text
// in the Markdown, so files remain portable; the editor styles them, makes
// them clickable, and offers your existing notes as you type `[[`.

import { Extension } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import Suggestion from "@tiptap/suggestion";
import { api } from "../lib/api";
import type { TitleEntry } from "../lib/types";
import { menuRenderer, type MenuItem } from "./SuggestionMenu";

export const WIKILINK = /\[\[([^[\]\n|#]+)(#[^[\]\n|]*)?(\|[^[\]\n]*)?\]\]/g;

// The garden's titles, kept fresh so links to missing notes can look different.
let titles: TitleEntry[] = [];
let known = new Set<string>();
export function refreshTitles(): Promise<TitleEntry[]> {
  return api
    .noteTitles()
    .then((t) => {
      titles = t;
      known = new Set(t.map((e) => e.title.trim().toLowerCase()));
      return t;
    })
    .catch(() => titles);
}
if (typeof window !== "undefined") {
  refreshTitles();
  window.addEventListener("bloom:garden-changed", () => refreshTitles());
}

/** Opens the note a link names (planting it if it doesn't exist yet). */
export function openTitle(title: string) {
  window.dispatchEvent(new CustomEvent("bloom:open-title", { detail: title.trim() }));
}

/** Where the caret is: a link shows its brackets only while you're editing it. */
function decorate(doc: ProseMirrorNode, caret: { from: number; to: number } | null = null): DecorationSet {
  const decos: Decoration[] = [];
  doc.descendants((node, pos) => {
    if (!node.isText || !node.text || node.marks.some((m) => m.type.name === "code")) return;
    for (const m of node.text.matchAll(WIKILINK)) {
      const from = pos + (m.index ?? 0);
      const target = m[1].trim();
      const missing = known.size > 0 && !known.has(target.toLowerCase());
      const editing = caret !== null && caret.from <= from + m[0].length && caret.to >= from;
      const bracket = editing ? "wikilink-bracket" : "wikilink-bracket wikilink-hidden";
      decos.push(
        Decoration.inline(from, from + m[0].length, {
          class: missing ? "wikilink wikilink-missing" : "wikilink",
          "data-target": target,
          title: missing ? `“${target}” doesn't exist yet: click to plant it` : `Open “${target}”`,
        }),
        // Hide the brackets (and "Title|") so the link reads as its text; they come back while you edit it.
        Decoration.inline(from, from + 2, { class: bracket }),
        Decoration.inline(from + m[0].length - 2, from + m[0].length, { class: bracket }),
      );
      if (m[3]) {
        const aliasAt = from + m[0].length - 2 - m[3].length;
        decos.push(Decoration.inline(from + 2, aliasAt + 1, { class: bracket }));
      }
    }
  });
  return DecorationSet.create(doc, decos);
}

/** Whether "[[Some ti" is still being typed, rather than closed or left behind. */
export const linkOpen = (typed: string) => !typed.includes("]") && typed.length < 120;

const linkKey = new PluginKey<DecorationSet>("wikilinks");

export const WikiLinks = Extension.create({
  name: "wikiLinks",
  addProseMirrorPlugins() {
    return [
      new Plugin<DecorationSet>({
        key: linkKey,
        state: {
          init: (_, { doc }) => decorate(doc),
          apply: (tr, old, _prev, next) => {
            if (!tr.docChanged && !tr.getMeta(linkKey) && !tr.selectionSet) return old;
            const { from, to } = next.selection;
            return decorate(tr.doc, { from, to });
          },
        },
        props: {
          decorations: (state) => linkKey.getState(state),
          handleClick: (_view, _pos, event) => {
            const el = (event.target as HTMLElement | null)?.closest?.(".wikilink") as HTMLElement | null;
            if (!el?.dataset.target) return false;
            event.preventDefault();
            openTitle(el.dataset.target);
            return true;
          },
        },
      }),
      Suggestion<MenuItem>({
        editor: this.editor,
        char: "[[",
        pluginKey: new PluginKey("wikilink-suggest"),
        allowSpaces: true,
        startOfLine: false,
        allowedPrefixes: null,
        // Once the link is closed it's done: a Return after it is just a new line.
        allow: ({ state, range }) => linkOpen(state.doc.textBetween(range.from, range.to)),
        items: async ({ query }) => {
          const q = query.replace(/\]+$/, "").trim();
          const all = titles.length ? titles : await refreshTitles();
          const ql = q.toLowerCase();
          const words = ql.split(/\s+/).filter(Boolean);
          const hits = all
            .filter((t) => words.every((w) => t.title.toLowerCase().includes(w)))
            .sort((a, b) => Number(b.title.toLowerCase().startsWith(ql)) - Number(a.title.toLowerCase().startsWith(ql)))
            .slice(0, 8)
            .map<MenuItem>((t) => ({ id: t.title, label: t.title, hint: t.place, icon: "📄" }));
          if (q && !all.some((t) => t.title.toLowerCase() === ql)) {
            hits.push({ id: q, label: q, hint: "New note: links now, plant it when you click", icon: "➕" });
          }
          return hits;
        },
        command: ({ editor, range, props }) => {
          editor.chain().focus().deleteRange(range).insertContent(`[[${props.id}]] `).run();
        },
        render: menuRenderer("Type a note's name"),
      }),
    ];
  },
});
