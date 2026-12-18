// The Seedbed: the blank page you type into. Rich text on screen, Markdown on
// disk. Saves itself a moment after you stop typing.

import { useEffect, useMemo, useRef, useState } from "react";
import { EditorContent, useEditor } from "@tiptap/react";
import { Backlinks, TitleClash } from "./Backlinks";
import { NoteHelper } from "./NoteHelper";
import { NoteTools } from "./NoteTools";
import { seedbedExtensions } from "../editor/extensions";
import { docToMarkdown, markdownToHtml } from "../editor/markdown";
import { api } from "../lib/api";
import type { Seed } from "../lib/types";
import type { AppAction } from "../editor/slashCommands";
import type { View } from "./Sidebar";

/** Shows a toast from anywhere. */
export function toast(message: string) {
  window.dispatchEvent(new CustomEvent("bloom:toast", { detail: message }));
}

/** Asks the app to go somewhere (from deep inside the editor). */
export function navigate(view: View) {
  window.dispatchEvent(new CustomEvent("bloom:navigate", { detail: view }));
}
import { LinkBar } from "./LinkBar";

interface Props {
  seed: Seed;
  slackStyleBold: boolean;
  onSaved: (seed: Seed) => void;
  onAction: (action: AppAction) => void;
}

const SAVE_DELAY_MS = 700;

/** The first line of the body, used as a title until the Gardener names the
 * seed from what it's about (unless you type a title yourself). */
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
  const [priority, setPriority] = useState(seed.priority ?? null);
  const [remind, setRemind] = useState(seed.remind ?? "");
  const [practice, setPractice] = useState(Boolean(seed.practice));
  const togglePractice = (on = !practice) => {
    setPractice(on);
    void saveMeta({ practice: on });
    toast(on ? "🔁 Practice: its points will come back on Today, spaced out." : "No longer a practice note.");
  };
  const [kept, setKept] = useState(Boolean(seed.kept));
  const toggleKept = () => {
    setKept(!kept);
    void saveMeta(kept ? { kept: false, pinned: false } : { kept: true });
    toast(kept ? "Out of Cuttings." : "🪴 Added to Cuttings.");
  };
  const [liveBody, setLiveBody] = useState(seed.body);
  const seedRef = useRef(seed);
  const timer = useRef<number | undefined>(undefined);
  // Whether the title is one you typed. Others come from the Gardener.
  const titleTouched = useRef(seed.title_from === "you");
  // The editor's callbacks are created once, so they read live values from refs.
  const titleRef = useRef(seed.title);
  const onSavedRef = useRef(onSaved);
  onSavedRef.current = onSaved;

  useEffect(() => {
    seedRef.current = seed;
    // The Gardener may rename the seed while it's open.
    if (!titleTouched.current && seed.title !== titleRef.current) {
      titleRef.current = seed.title;
      setTitle(seed.title);
    }
  }, [seed]);

  const extensions = useMemo(() => seedbedExtensions({ slackStyleBold }), [slackStyleBold]);

  const save = async () => {
    window.clearTimeout(timer.current);
    if (!editor) return;
    const body = docToMarkdown(editor.getJSON());
    setLiveBody(body);
    const current = seedRef.current;
    const yours = titleTouched.current;
    const byGardener = !yours && current.title_from === "gardener";
    const nextTitle = yours ? titleRef.current : byGardener ? current.title : deriveTitle(body);
    const nextFrom = yours ? "you" : byGardener ? "gardener" : null;
    if (body === current.body && nextTitle === current.title && nextFrom === (current.title_from ?? null)) {
      setSaveState("saved");
      return;
    }
    setSaveState("saving");
    try {
      const saved = await api.saveSeed({ ...current, title: nextTitle, title_from: nextFrom, body });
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

  /** Priority and reminders save right away, with whatever is in the editor. */
  const saveMeta = async (patch: Partial<Seed>) => {
    if (!editor) return;
    window.clearTimeout(timer.current);
    const body = docToMarkdown(editor.getJSON());
    const current = seedRef.current;
    const yours = titleTouched.current;
    const title = yours ? titleRef.current : current.title_from === "gardener" ? current.title : deriveTitle(body);
    try {
      const saved = await api.saveSeed({ ...current, ...patch, body, title, title_from: yours ? "you" : current.title_from === "gardener" ? "gardener" : null });
      seedRef.current = saved;
      setSaveState("saved");
      onSavedRef.current(saved);
    } catch {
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

  // Active time: count 15-second slices while the window has focus and you've
  // typed, clicked or scrolled in the last minute. Reported every minute.
  useEffect(() => {
    let last = Date.now();
    let pending = 0;
    const touch = () => (last = Date.now());
    const flush = () => {
      if (pending > 0) void api.recordActive(seed.id, pending).catch(() => undefined);
      pending = 0;
    };
    const tick = window.setInterval(() => {
      if (document.hasFocus() && Date.now() - last < 60_000) pending += 15;
      if (pending >= 60) flush();
    }, 15_000);
    const events = ["keydown", "pointerdown", "wheel", "pointermove"] as const;
    events.forEach((e) => window.addEventListener(e, touch, { passive: true }));
    return () => {
      window.clearInterval(tick);
      events.forEach((e) => window.removeEventListener(e, touch));
      flush();
    };
  }, [seed.id]);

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
          placeholder="Untitled: the Gardener will name it"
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
        <div className="seed-meta-controls">
          {editor && <NoteTools seedId={seed.id} editor={editor} notify={toast} />}
          <button
            className={`ghost small priority ${priority ?? "normal"}`}
            title="Priority: click to cycle high → normal → low"
            onClick={() => {
              const next = priority === null ? "high" : priority === "high" ? "low" : null;
              setPriority(next);
              void saveMeta({ priority: next });
            }}
          >
            {priority === "high" ? "⭐ High" : priority === "low" ? "↓ Low" : "☆ Priority"}
          </button>
          <button
            className={`ghost small practice-toggle ${kept ? "on" : ""}`}
            title="Add it to Cuttings: things to hold on to, like sayings, products, links"
            onClick={toggleKept}
          >
            🪴 {kept ? "In Cuttings" : "Cutting"}
          </button>
          <button
            className={`ghost small practice-toggle ${practice ? "on" : ""}`}
            title="Keep coming back to this note's points: they show up on Today, spaced out"
            onClick={() => togglePractice()}
          >
            🔁 {practice ? "Practicing" : "Practice"}
          </button>
          <label className={`ghost small remind ${remind ? "set" : ""}`} title="Bring this note back to Today on a date">
            🔔
            <input
              type="date"
              value={remind}
              onChange={(e) => {
                setRemind(e.target.value);
                void saveMeta({ remind: e.target.value || null });
              }}
            />
          </label>
        </div>
        <span className={`save-state ${saveState}`}>
          {saveState === "saved" ? "Saved" : saveState === "error" ? "Not saved" : "Saving…"}
        </span>
      </div>
      <TitleClash seedId={seed.id} title={title} />
      {linkOpen && editor && <LinkBar editor={editor} onClose={() => setLinkOpen(false)} />}
      {editor && <NoteHelper body={liveBody} editor={editor} hasMeeting={Boolean(seed.soil.event)} practice={practice} onPractice={() => togglePractice(true)} />}
      <EditorContent
        editor={editor}
        className="seedbed-editor"
        onClick={async (e) => {
          // Attached files open in their own app.
          const file = (e.target as HTMLElement).closest<HTMLAnchorElement>('a[href^="attachments/"]');
          if (file) {
            e.preventDefault();
            api.openAttachment(file.getAttribute("href") ?? "").catch((err) => toast(String(err)));
            return;
          }
          // ⌘-click (or a plain click on a chip) opens the person or theme.
          const chip = (e.target as HTMLElement).closest<HTMLElement>('[data-type="person"], [data-type="theme"]');
          if (!chip) return;
          const kind = chip.dataset.type;
          if (kind === "theme") {
            navigate({ kind: "theme", slug: chip.dataset.id ?? "" });
          } else {
            const found = await api.findFarmers(chip.dataset.label ?? chip.dataset.id ?? "").catch(() => []);
            if (found[0]) navigate({ kind: "farmer", id: found[0].farmer.id });
          }
        }}
      />
      <Backlinks seedId={seed.id} version={`${seed.updated}|${title}`} />
    </div>
  );
}
