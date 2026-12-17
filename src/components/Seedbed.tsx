// The Seedbed: the blank page you type into. Rich text on screen, Markdown on
// disk. Saves itself a moment after you stop typing.

import { useEffect, useMemo, useRef, useState } from "react";
import { EditorContent, useEditor } from "@tiptap/react";
import { seedbedExtensions } from "../editor/extensions";
import { docToMarkdown, markdownToHtml } from "../editor/markdown";
import { api } from "../lib/api";
import type { Seed } from "../lib/types";
import type { AppAction } from "../editor/slashCommands";
import { LinkBar } from "./LinkBar";

interface Props {
  seed: Seed;
  slackStyleBold: boolean;
  onSaved: (seed: Seed) => void;
  onAction: (action: AppAction) => void;
}

const SAVE_DELAY_MS = 700;

/** The first line of the body, used as a title until the Gardener names it. */
function deriveTitle(markdown: string): string {
  const first = markdown
    .split("\n")
    .map((l) => l.replace(/^(#+|[-*+]|\d+\.|>|- \[[ x]\])\s*/, "").trim())
    .find((l) => l.length > 0);
  if (!first) return "";
  const plain = first.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/[*_`~]/g, "");
  return plain.length > 80 ? plain.slice(0, 77) + "…" : plain;
}

export function Seedbed({ seed, slackStyleBold, onSaved, onAction }: Props) {
  const [title, setTitle] = useState(seed.title);
  const [saveState, setSaveState] = useState<"saved" | "pending" | "saving" | "error">("saved");
  const [linkOpen, setLinkOpen] = useState(false);
  const seedRef = useRef(seed);
  const timer = useRef<number | undefined>(undefined);
  const titleTouched = useRef(Boolean(seed.title));
  // The editor's callbacks are created once, so they read live values from refs.
  const titleRef = useRef(seed.title);
  const onSavedRef = useRef(onSaved);
  onSavedRef.current = onSaved;

  useEffect(() => {
    seedRef.current = seed;
  }, [seed]);

  const extensions = useMemo(() => seedbedExtensions({ slackStyleBold }), [slackStyleBold]);

  const save = async () => {
    window.clearTimeout(timer.current);
    if (!editor) return;
    const body = docToMarkdown(editor.getJSON());
    const current = seedRef.current;
    const nextTitle = titleTouched.current ? titleRef.current : deriveTitle(body);
    if (body === current.body && nextTitle === current.title) {
      setSaveState("saved");
      return;
    }
    setSaveState("saving");
    try {
      const saved = await api.saveSeed({ ...current, title: nextTitle, body });
      seedRef.current = saved;
      if (!titleTouched.current) {
        titleRef.current = saved.title;
        setTitle(saved.title);
      }
      setSaveState("saved");
      onSavedRef.current(saved);
    } catch (e) {
      console.error(e);
      setSaveState("error");
    }
  };

  const scheduleSave = () => {
    setSaveState("pending");
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(save, SAVE_DELAY_MS);
  };

  const editor = useEditor(
    {
      extensions,
      content: markdownToHtml(seed.body),
      autofocus: seed.body ? false : "end",
      onUpdate: scheduleSave,
      editorProps: {
        attributes: { class: "seedbed-prose", spellcheck: "true" },
        handleKeyDown: (_view, event) => {
          if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
            setLinkOpen(true);
            return true;
          }
          if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "s") {
            void save();
            return true;
          }
          return false;
        },
        handlePaste: (view, event) => {
          // Confluence links unfurl into a titled link, like Slack.
          const text = event.clipboardData?.getData("text/plain")?.trim() ?? "";
          if (!/^https?:\/\/\S+\/wiki\/\S+$/.test(text)) return false;
          const { from } = view.state.selection;
          view.dispatch(view.state.tr.insertText(text, from));
          api
            .confluencePage(text)
            .then((page) => {
              const tr = view.state.tr;
              const end = from + text.length;
              if (view.state.doc.textBetween(from, end) !== text) return;
              const mark = view.state.schema.marks.link.create({ href: page.url });
              tr.replaceWith(from, end, view.state.schema.text(`📄 ${page.title}`, [mark]));
              view.dispatch(tr);
            })
            .catch(() => undefined);
          return true;
        },
      },
    },
    [seed.id, extensions],
  );

  // Save when leaving this seed or the window.
  useEffect(() => {
    const flush = () => void save();
    window.addEventListener("beforeunload", flush);
    return () => {
      window.removeEventListener("beforeunload", flush);
      void save();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editor]);

  // The / menu's app-level commands.
  useEffect(() => {
    const handler = (e: Event) => onAction((e as CustomEvent<AppAction>).detail);
    window.addEventListener("bloom:slash", handler);
    return () => window.removeEventListener("bloom:slash", handler);
  }, [onAction]);

  // A seed changed underneath us (e.g. a sprout ticked in the Sprouts view).
  useEffect(() => {
    if (!editor || editor.isFocused) return;
    const current = docToMarkdown(editor.getJSON());
    if (seed.body !== current) editor.commands.setContent(markdownToHtml(seed.body), { emitUpdate: false });
  }, [seed.body, editor]);

  return (
    <div className="seedbed">
      <div className="seedbed-head">
        <input
          className="seed-title"
          value={title}
          placeholder="Untitled seed"
          onChange={(e) => {
            titleTouched.current = e.target.value.length > 0;
            titleRef.current = e.target.value;
            setTitle(e.target.value);
            scheduleSave();
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === "ArrowDown") {
              e.preventDefault();
              editor?.commands.focus("start");
            }
          }}
        />
        <span className={`save-state ${saveState}`}>
          {saveState === "saved" ? "Saved" : saveState === "error" ? "Not saved" : "Saving…"}
        </span>
      </div>
      {linkOpen && editor && <LinkBar editor={editor} onClose={() => setLinkOpen(false)} />}
      <EditorContent editor={editor} className="seedbed-editor" />
    </div>
  );
}
