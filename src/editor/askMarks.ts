// Tidy's questions marked in the note itself: each unclear place underlined
// in red where you wrote it, green with its answer beside it once answered.
// Clicking one tells the page, which opens the question next to it. Nothing
// is written into the note; the marks go when Tidy does.

import { Extension } from "@tiptap/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { Plugin, PluginKey, type EditorState } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { findQuote, askedWord } from "../lib/askSpots";
import type { CleanUpAsk } from "../lib/types";

export type AskMarks = {
  asks: CleanUpAsk[];
  answers: Record<string, string>;
  open: string | null;
  onPick: (quote: string) => void;
};

type State = { marks: AskMarks | null; deco: DecorationSet; placed: Set<string> };

export const askMarksKey = new PluginKey<State>("askMarks");

/** A text block's words, with the document position of each character. */
function blockText(block: ProseMirrorNode, start: number): { text: string; at: number[] } {
  let text = "";
  const at: number[] = [];
  block.descendants((node, pos) => {
    const p = start + pos;
    if (node.isText) {
      for (let i = 0; i < node.text!.length; i++) at.push(p + i);
      text += node.text;
    } else if (node.isLeaf) {
      // A person or topic chip reads as its name.
      const label = String(node.attrs.label ?? node.attrs.id ?? "") || "\uFFFC";
      for (let i = 0; i < label.length; i++) at.push(p);
      text += label;
    }
    return true;
  });
  return { text, at };
}

function decorate(doc: ProseMirrorNode, marks: AskMarks | null): { deco: DecorationSet; placed: Set<string> } {
  const placed = new Set<string>();
  if (!marks?.asks.length) return { deco: DecorationSet.empty, placed };
  const decos: Decoration[] = [];
  const taken: { from: number; to: number }[] = [];
  const blocks: { text: string; at: number[]; end: number }[] = [];
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return true;
    const b = blockText(node, pos + 1);
    blocks.push({ ...b, end: pos + node.nodeSize - 1 });
    return false;
  });
  marks.asks.forEach((ask, i) => {
    for (const b of blocks) {
      const hit = findQuote(b.text, ask.quote);
      if (!hit) continue;
      const posAt = (c: number) => (c < b.at.length ? b.at[c] : b.end);
      const from = posAt(hit.start);
      const to = hit.end - 1 < b.at.length ? b.at[hit.end - 1] + 1 : b.end;
      // Two questions on the same words: the second goes to the next place they're found.
      if (taken.some((t) => t.from < to && from < t.to)) continue;
      taken.push({ from, to });
      placed.add(ask.quote);
      const answer = (marks.answers[ask.quote] ?? "").trim();
      const cls = `ask-spot${answer ? " done" : ""}${marks.open === ask.quote ? " open" : ""}`;
      decos.push(Decoration.inline(from, to, { class: cls, "data-ask": String(i), title: answer ? `${ask.question} ${answer}` : ask.question }, { quote: ask.quote }));
      const word = askedWord(b.text.slice(hit.start, hit.end), ask.question);
      if (word) decos.push(Decoration.inline(posAt(hit.start + word.start), b.at[hit.start + word.end - 1] + 1, { class: "ask-word" }));
      if (answer) {
        decos.push(
          Decoration.widget(
            to,
            () => {
              const chip = document.createElement("span");
              chip.className = "ask-chip";
              chip.dataset.ask = String(i);
              chip.contentEditable = "false";
              chip.textContent = answer;
              return chip;
            },
            { side: 1, key: `ask-${i}-${answer}`, ignoreSelection: true },
          ),
        );
      }
      break;
    }
  });
  return { deco: DecorationSet.create(doc, decos), placed };
}

/** Shows (or, with null, clears) the questions in the note. */
export function setAskMarks(state: EditorState, marks: AskMarks | null) {
  return state.tr.setMeta(askMarksKey, { marks }).setMeta("addToHistory", false);
}

/** Writes each answer into the note, in brackets after the words it answers. */
export function writeAnswers(state: EditorState, answers: Record<string, string>) {
  const deco = askMarksKey.getState(state)?.deco;
  const tr = state.tr;
  const ends = (deco?.find() ?? [])
    .filter((d) => d.spec.quote && (answers[d.spec.quote] ?? "").trim())
    .map((d) => ({ at: d.to, text: ` (${answers[d.spec.quote].trim()})` }))
    .sort((a, b) => b.at - a.at);
  for (const e of ends) tr.insertText(e.text, e.at);
  return { tr, n: ends.length };
}

/** The questions whose words are in the note just now. */
export const placedAsks = (state: EditorState): Set<string> => askMarksKey.getState(state)?.placed ?? new Set();

export const AskMarksExtension = Extension.create({
  name: "askMarks",
  addProseMirrorPlugins() {
    return [
      new Plugin<State>({
        key: askMarksKey,
        state: {
          init: () => ({ marks: null, deco: DecorationSet.empty, placed: new Set() }),
          apply: (tr, old) => {
            const meta = tr.getMeta(askMarksKey) as { marks: AskMarks | null } | undefined;
            const marks = meta ? meta.marks : old.marks;
            if (!meta && !tr.docChanged) return old;
            return { marks, ...decorate(tr.doc, marks) };
          },
        },
        props: {
          decorations: (state) => askMarksKey.getState(state)?.deco,
          handleDOMEvents: {
            mousedown: (view, event) => {
              const el = (event.target as HTMLElement | null)?.closest?.("[data-ask]") as HTMLElement | null;
              const marks = askMarksKey.getState(view.state)?.marks;
              if (!el || !marks) return false;
              const ask = marks.asks[Number(el.dataset.ask)];
              if (ask) marks.onPick(ask.quote);
              // The answer chip isn't text to put the caret in.
              if (el.classList.contains("ask-chip")) event.preventDefault();
              return false;
            },
          },
        },
      }),
    ];
  },
});
