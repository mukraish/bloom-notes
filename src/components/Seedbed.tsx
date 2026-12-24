// The Seedbed: the blank page you type into. Rich text on screen, Markdown on
// disk. Saves itself a moment after you stop typing.

import { useEffect, useMemo, useRef, useState } from "react";
import { EditorContent, useEditor } from "@tiptap/react";
import { generateJSON } from "@tiptap/core";
import { Backlinks, TitleClash } from "./Backlinks";
import { NoteHelper } from "./NoteHelper";
import { datedTodos } from "../editor/dates";
import { fillTemplate, spaced } from "../lib/templateFill";
import { TemplateFill, type Template } from "./TemplateFill";
import { NoteTools } from "./NoteTools";
import { ListenPanel, startListening } from "./Listen";
import { RecallCards } from "./RecallCards";
import { TidyPanel } from "./TidyPanel";
import { SortPanel } from "./SortPanel";
import { ReminderPicker, describeReminder, type Repeat } from "./ReminderPicker";
import { seedbedExtensions } from "../editor/extensions";
import { addDropped, takeDropped } from "../editor/attachments";
import { markPrivate } from "../lib/privateNotes";
import { docToMarkdown, markdownToHtml } from "../editor/markdown";
import { api, onBackendEvent } from "../lib/api";
import type { GardenTree, NoteContext, Seed } from "../lib/types";
import { AS_TYPED } from "../lib/typing";
import { DATED_TEMPLATES, PRIVATE_TEMPLATES } from "../lib/roles";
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
  /** The topics, for where its pieces could go. */
  tree: GardenTree | null;
  onSaved: (seed: Seed) => void;
  onAction: (action: AppAction) => void;
}

const SAVE_DELAY_MS = 700;

/** The first line of the body, used as a title until the Gardener names the
 * seed from what it's about (unless you type a title yourself). */
/** What an unnamed private note is called: its name shows in the sidebar and on Today. */
export const privateTitle = (created: string) => `Private note · ${new Date(created).toLocaleDateString("en-US", { month: "short", day: "numeric" })}`;

export function deriveTitle(markdown: string): string {
  // A 1:1 starts with its template's "Their topics", which names nothing.
  if (/their topics/i.test(markdown) && /my topics/i.test(markdown)) return `1:1 · ${new Date().toLocaleDateString("en-US", { month: "short", day: "numeric" })}`;
  // Pictures and attached files don't name a note: its words do. A note of
  // only files is named after them.
  const FILE = /!?\[(?:📎\s*)?([^\]]*)\]\((?:attachments\/|asset:)[^)]*\)/gu;
  const lines = markdown.split("\n").map((l) => l.replace(FILE, "").trim());
  if (!lines.some((l) => l.replace(/^(#+|[-*+]|\d+\.|>)\s*/, ""))) {
    const names = [...markdown.matchAll(FILE)].map((m) => m[1].replace(/^📎\s*/u, "").replace(/\.[a-z][a-z0-9]{0,4}$/i, "").trim()).filter(Boolean);
    const named = names.slice(0, 2).join(" and ") + (names.length > 2 ? ` and ${names.length - 2} more` : "");
    return named.length > 80 ? named.slice(0, 77) + "…" : named;
  }
  // Lists Tidy puts first (To-dos, Decisions, Open questions) don't name the note: what's after them does.
  const kept: string[] = [];
  let skipping = false;
  for (const l of lines) {
    const h = /^#+\s+(.*)$/.exec(l.trim());
    if (h) skipping = /^(to-?dos?|decisions|open questions|questions|action items|next steps)$/i.test(h[1].trim());
    if (!skipping) kept.push(l);
  }
  const first = (kept.some((l) => l.trim()) ? kept : lines)
    .map((l) => l.replace(/^(#+|[-*+]|\d+\.|>|- \[[ x]\])\s*/, "").trim())
    .find((l) => l.length > 0);
  if (!first) return "";
  const whole = first.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/[*_`~]/g, "");
  // Notes typed as one paragraph: the first sentence names it, not all of it.
  const sentence = whole.match(/^(.{12,}?[\p{L}\p{N})]{3,})[.!?]\s+(?=\p{L})/u)?.[1];
  const plain = sentence ?? whole;
  return plain.length > 80 ? plain.slice(0, 77) + "…" : plain;
}

export function Seedbed({ seed, slackStyleBold, tree, onSaved, onAction }: Props) {
  const [title, setTitle] = useState(seed.title);
  const [saveState, setSaveState] = useState<"saved" | "pending" | "saving" | "error">("saved");
  const [linkOpen, setLinkOpen] = useState(false);
  const [priority, setPriority] = useState(seed.priority ?? null);
  const [remind, setRemind] = useState(seed.remind ?? "");
  const [remindEvery, setRemindEvery] = useState<Repeat>((seed.remind_every as Repeat) ?? "");
  // The tool shed slides out under the title; it remembers whether you left it open.
  const [shed, setShedState] = useState(() => localStorage.getItem("bloom-tool-shed") === "open");
  const setShed = (open: boolean) => {
    localStorage.setItem("bloom-tool-shed", open ? "open" : "closed");
    setShedState(open);
  };
  const [practice, setPractice] = useState(Boolean(seed.practice));
  // A template being filled in, and whether this seed is still a draft.
  const [filling, setFilling] = useState<Template | null>(null);
  const [draft, setDraft] = useState(() => (seed.markers ?? []).includes("draft"));
  // A tip asking for a tool ("Get talking points") opens the shed, where its result shows.
  useEffect(() => {
    const open = () => setShed(true);
    window.addEventListener("bloom:note-tool", open);
    return () => window.removeEventListener("bloom:note-tool", open);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // 1:1, meeting, project or note: decides what the Gardener suggests here.
  const [noteContext, setNoteContext] = useState<NoteContext | null>(null);
  useEffect(() => {
    let live = true;
    api
      .noteContext(seed.id)
      .then((c) => live && setNoteContext(c))
      .catch(() => live && setNoteContext(null));
    return () => {
      live = false;
    };
  }, [seed.id, seed.bed]);
  const togglePractice = (on = !practice) => {
    setPractice(on);
    void saveMeta({ practice: on });
    toast(on ? "🔁 Bloom will remind you of this note's points on your Today page, one at a time, every few days." : "No more reminders of this note's points.");
  };
  const written = seed.markers.some((m) => m === "report" || m === "wrap-up") || seed.plot === "harvests";
  const [isPrivate, setPrivate] = useState(Boolean(seed.private));
  const togglePrivate = (on = !isPrivate) => {
    setPrivate(on);
    markPrivate(seed.id, on);
    void (async () => {
      // Off has to be said outright: an ordinary save never makes a note public.
      if (!on) seedRef.current = { ...(await api.setPrivate(seed.id, false)), body: seedRef.current.body };
      await saveMeta({ private: on });
    })();
    toast(on ? "🔒 Private: never used in reports, talking points or ideas." : "Reports and talking points can use this note again.");
  };
  // Why this looks like something to keep private, once what you wrote is saved.
  const [sensitive, setSensitive] = useState<string | null>(null);
  useEffect(() => {
    if (isPrivate || saveState !== "saved") return;
    let live = true;
    api.looksSensitive(seed.id).then((w) => live && setSensitive(w)).catch(() => undefined);
    return () => {
      live = false;
    };
  }, [seed.id, isPrivate, saveState]);
  const [kept, setKept] = useState(Boolean(seed.kept));
  const toggleKept = () => {
    setKept(!kept);
    void saveMeta(kept ? { kept: false, pinned: false } : { kept: true });
    toast(kept ? "No longer kept." : "🪴 Kept.");
  };
  const [liveBody, setLiveBody] = useState(seed.body);
  const seedRef = useRef(seed);
  const timer = useRef<number | undefined>(undefined);
  /** Typed since the last save. */
  const dirty = useRef(false);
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
    const nextTitle = yours ? titleRef.current : byGardener ? current.title : current.private ? privateTitle(current.created) : deriveTitle(body);
    const nextFrom = yours ? "you" : byGardener ? "gardener" : null;
    if (body === current.body && nextTitle === current.title && nextFrom === (current.title_from ?? null)) {
      setSaveState("saved");
      return;
    }
    setSaveState("saving");
    try {
      const saved = await api.saveSeed({ ...current, title: nextTitle, title_from: nextFrom, body });
      seedRef.current = saved;
      setPrivate(Boolean(saved.private));
      if (docToMarkdown(editor.getJSON()) === body) dirty.current = false;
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
    // Made private, a note loses the name that gave away what's in it, unless you named it.
    const hush = !yours && (patch.private ?? current.private ?? false);
    const byGardener = !yours && !hush && current.title_from === "gardener";
    const title = yours ? titleRef.current : hush ? privateTitle(current.created) : byGardener ? current.title : deriveTitle(body);
    try {
      const saved = await api.saveSeed({ ...current, ...patch, body, title, title_from: yours ? "you" : byGardener ? "gardener" : null });
      seedRef.current = saved;
      setPrivate(Boolean(saved.private));
      if (docToMarkdown(editor.getJSON()) === body) dirty.current = false;
      if (!yours && saved.title !== titleRef.current) {
        titleRef.current = saved.title;
        setTitle(saved.title);
      }
      setSaveState("saved");
      onSavedRef.current(saved);
    } catch {
      setSaveState("error");
    }
  };

  const scheduleSave = () => {
    dirty.current = true;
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
        // Underline spelling, but never change what you typed.
        attributes: { class: "seedbed-prose", spellcheck: "true", autocorrect: "off", autocapitalize: "off" },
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

  // Something else changed this note while it's open: made it private, or
  // turned a name into a reference. Take that in, unless you're mid-sentence.
  useEffect(() => {
    if (!editor) return;
    let live = true;
    const un = onBackendEvent("garden-changed", () => {
      if (dirty.current) return;
      void api
        .loadSeed(seed.id)
        .then((fresh) => {
          const had = seedRef.current;
          if (!live || dirty.current || fresh.updated < had.updated) return;
          seedRef.current = fresh;
          setPrivate(Boolean(fresh.private));
          if (fresh.body !== had.body) {
            const at = editor.state.selection.from;
            editor.commands.setContent(markdownToHtml(fresh.body), { emitUpdate: false });
            if (editor.isFocused) editor.commands.setTextSelection(Math.min(at, editor.state.doc.content.size));
          }
        })
        .catch(() => undefined);
    });
    return () => {
      live = false;
      void un.then((f) => f());
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editor, seed.id]);


  // A new note is for typing in: the cursor goes there by itself. (The
  // editor's own autofocus loses to the button you just clicked.)
  useEffect(() => {
    if (!editor || seed.body) return;
    const t = window.setTimeout(() => {
      if (!editor.isDestroyed && !document.activeElement?.closest(".template-fill, .seed-title, dialog")) editor.view.dom.focus();
    }, 60);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editor, seed.id]);

  // Save when leaving this seed or the window.
  useEffect(() => {
    const flush = () => void save();
    const saveNow = (e: Event) => void (e as CustomEvent<Promise<unknown>[]>).detail.push(save());
    window.addEventListener("bloom:save-now", saveNow);
    window.addEventListener("beforeunload", flush);
    return () => {
      window.removeEventListener("bloom:save-now", saveNow);
      window.removeEventListener("beforeunload", flush);
      // A new seed you never wrote in isn't kept.
      const empty = editor && !docToMarkdown(editor.getJSON()).trim() && !titleRef.current.trim();
      const id = seedRef.current.id;
      void save().then(() => (empty ? api.discardIfEmpty(id).catch(() => false) : false));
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

  // A new note made by dropping files or text on Bloom: put them in.
  useEffect(() => {
    if (!editor || seed.body.trim()) return;
    // Taken only by the editor that stays (one may be made and dropped while the note opens).
    const t = window.setTimeout(() => {
      if (editor.isDestroyed) return;
      const d = takeDropped();
      if (d) void addDropped(editor, d);
    }, 0);
    return () => window.clearTimeout(t);
  }, [editor, seed.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // A seed changed underneath us (e.g. a sprout ticked in the Sprouts view).
  useEffect(() => {
    if (!editor || editor.isFocused) return;
    const current = docToMarkdown(editor.getJSON());
    if (seed.body !== current) editor.commands.setContent(markdownToHtml(seed.body), { emitUpdate: false });
  }, [seed.body, editor]);

  // Tidy: the note organized, to-dos pulled out, questions where it's unclear; reviewed before it's applied.
  const [tidy, setTidy] = useState<{ before: string; n: number } | null>(null);
  useEffect(() => {
    const go = () => {
      if (!editor) return;
      const before = docToMarkdown(editor.getJSON());
      setTidy((t) => ({ before, n: (t?.n ?? 0) + 1 }));
    };
    window.addEventListener("bloom:tidy", go);
    return () => window.removeEventListener("bloom:tidy", go);
  }, [editor]);

  // Sort into the garden: a note in Unsorted split into pieces, each planted where it belongs.
  const unsorted = !seed.bed;
  const [sorting, setSorting] = useState<{ text: string; n: number; tidied?: { from: string; title: string } } | null>(null);

  /** Puts Tidy's text in the note, if you haven't typed in it since Tidy read it. */
  const putTidied = (text: string, from: string, named: string): boolean => {
    if (!editor) return false;
    if (docToMarkdown(editor.getJSON()) !== from) {
      toast("The note changed while Tidy was reading it. Run Tidy again.");
      return false;
    }
    // The title Tidy suggested names it, unless you'd typed one.
    if (named && !titleTouched.current) {
      titleTouched.current = true;
      titleRef.current = named;
      setTitle(named);
    }
    editor.commands.setContent(markdownToHtml(text), { emitUpdate: true });
    return true;
  };

  return (
    <div className="seedbed">
      <div className="seedbed-head">
        <input
          className="seed-title"
          {...AS_TYPED}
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
        {!shed && (noteContext?.kind === "meeting" || noteContext?.kind === "one-on-one" || seed.markers.includes("meeting")) && (
          <button className="ghost small" title="Listen to this meeting and note what was agreed. The words themselves aren't kept." onClick={() => startListening(seed.id)}>
            🎙 Transcribe
          </button>
        )}
        <button
          className="ghost small"
          disabled={!editor || tidy !== null || sorting !== null}
          onClick={() => window.dispatchEvent(new Event("bloom:tidy"))}
          title={
            unsorted
              ? "Organize the note and file it: group by subject, merge repeats, pull out to-dos, fix spelling, then split it by subject and suggest where each part goes. It asks about anything unclear first, and you check it all before anything changes."
              : "Organize the note: group by subject, merge repeats, pull out to-dos, fix spelling. It asks about anything unclear first, and you check it before it changes."
          }
        >
          {tidy || sorting?.tidied ? "Tidying…" : "✨ Tidy"}
        </button>
        <button className={`ghost small shed-toggle ${shed ? "on" : ""}`} onClick={() => setShed(!shed)} aria-expanded={shed} title="The tool shed: Gardener tools, priority, reminders, keep, practice">
          🧰 {shed ? "Hide tools" : "Tools"}
          {!shed && (
            <span className="shed-badges">
              {priority === "high" && <span title="High priority">⭐</span>}
              {priority === "low" && <span title="Low priority">↓</span>}
              {remind && <span title={`Reminder: ${describeReminder(remind, remindEvery)}`}>🔔</span>}
              {kept && <span title="In Kept">🪴</span>}
              {practice && <span title="Practicing">🔁</span>}
            </span>
          )}
        </button>
        {isPrivate && (
          <button
            className="ghost small private-badge"
            onClick={() => setShed(true)}
            title="Only for you: never in reports, talking points or ideas, and never sent to an online AI. Turn it off in Tools."
          >
            🔒 Private
          </button>
        )}
        <span className={`save-state ${saveState}`}>
          {saveState === "saved" ? "Saved" : saveState === "error" ? "Not saved" : "Saving…"}
        </span>
      </div>
      <div className={`tool-shed ${shed ? "open" : ""}`} aria-hidden={!shed}>
        <div className="seed-meta-controls">
          {editor && <NoteTools seedId={seed.id} title={title} editor={editor} notify={toast} context={noteContext} />}
          <button className="ghost small" title="Listen to a meeting and note what was agreed. The words themselves aren't kept." onClick={() => startListening(seed.id)}>
            🎙 Transcribe
          </button>
          <div className="segmented priority-seg" role="radiogroup" aria-label="Priority">
            {(
              [
                ["low", "↓ Low"],
                [null, "Normal"],
                ["high", "⭐ High"],
              ] as const
            ).map(([v, label]) => (
              <button
                key={label}
                role="radio"
                aria-checked={priority === v}
                className={priority === v ? "on" : ""}
                onClick={() => {
                  setPriority(v);
                  void saveMeta({ priority: v });
                }}
              >
                {label}
              </button>
            ))}
          </div>
          <ReminderPicker
            remind={remind}
            every={remindEvery}
            onChange={(r, every) => {
              setRemind(r);
              setRemindEvery(every);
              void saveMeta({ remind: r || null, remind_every: r && every ? every : null });
              if (r) toast(`🔔 I'll remind you ${describeReminder(r, every).replace(/^T/, "t")}.`);
            }}
          />
          <button
            className={`ghost small practice-toggle ${kept ? "on" : ""}`}
            title="Keep it: things to hold on to, like sayings, products, links"
            onClick={toggleKept}
          >
            🪴 {kept ? "In Kept" : "Cutting"}
          </button>
          {noteContext?.kind !== "one-on-one" && (
            <button
              className={`ghost small practice-toggle ${isPrivate ? "on private-on" : ""}`}
              role="switch"
              aria-checked={isPrivate}
              title={
                isPrivate
                  ? "This note is private. Click to let reports, talking points and ideas use it again."
                  : "Keep this note out of reports, talking points and ideas, and never send it to an online AI. 1:1s are always kept out of reports."
              }
              onClick={() => togglePrivate()}
            >
              {isPrivate ? "🔒 Private · turn off" : "🔓 Not private · make private"}
            </button>
          )}
          <button
            className={`ghost small practice-toggle ${practice ? "on" : ""}`}
            title="Get reminded of this note's points: one at a time on your Today page, every few days, less often as you get it"
            onClick={() => togglePractice()}
          >
            🔁 {practice ? "Practicing" : "Practice"}
          </button>
        </div>
      </div>
      <TitleClash seedId={seed.id} title={title} />
      {linkOpen && editor && <LinkBar editor={editor} onClose={() => setLinkOpen(false)} />}
      {tidy && editor && (
        <TidyPanel
          key={tidy.n}
          before={tidy.before}
          editor={editor}
          canSort={unsorted}
          notify={toast}
          onCancel={() => setTidy(null)}
          onUse={(text, _sort, from, named) => {
            const ok = putTidied(text, from, named);
            setTidy(null);
            if (ok) toast("✨ Tidied. ⌘Z puts it back.");
          }}
          onTidied={(result, from) => {
            setTidy(null);
            // As the note will save it, so each part is found in it when it's filed.
            const text = docToMarkdown(generateJSON(markdownToHtml(result.text), extensions));
            setSorting((s) => ({ text, n: (s?.n ?? 0) + 1, tidied: { from, title: result.title } }));
          }}
        />
      )}
      {sorting && (
        <SortPanel
          key={sorting.n}
          text={sorting.text}
          from={seed.id}
          tree={tree}
          notify={toast}
          onOpenSeed={(id) => window.dispatchEvent(new CustomEvent("bloom:navigate", { detail: { kind: "seed", id } }))}
          onCancel={() => setSorting(null)}
          tidy={
            sorting.tidied && {
              put: async () => {
                if (!putTidied(sorting.text, sorting.tidied!.from, "")) {
                  setSorting(null);
                  return false;
                }
                await save();
                return true;
              },
              keepOne: () => {
                if (putTidied(sorting.text, sorting.tidied!.from, sorting.tidied!.title)) toast("✨ Tidied, kept as one note. ⌘Z puts it back.");
                setSorting(null);
              },
            }
          }
          onDone={(seeds, all) => {
            setSorting(null);
            // Sorted whole, the note moved or went into others: show where. Otherwise stay with what's left.
            const moved = seeds.find((s) => s.id === seed.id);
            if (moved) onSaved(moved);
            else if (all && seeds[0]) window.dispatchEvent(new CustomEvent("bloom:navigate", { detail: { kind: "seed", id: seeds[0].id } }));
            else void api.loadSeed(seed.id).then(onSaved).catch(() => undefined);
          }}
        />
      )}
      {sensitive && !isPrivate && (
        <div className="draft-bar" role="status">
          <span>
            🔒 <strong>This looks like it has {sensitive} in it.</strong> <span className="muted">Keep it private?</span>
          </span>
          <span className="row-actions">
            <button className="small" onClick={() => togglePrivate(true)}>
              Make private
            </button>
            <button
              className="ghost small"
              onClick={() => {
                setSensitive(null);
                void api.clearSensitive(seed.id);
              }}
            >
              It's fine
            </button>
          </span>
        </div>
      )}
      {draft && (
        <div className="draft-bar">
          <span>
            📝 <strong>Draft.</strong> <span className="muted">It's kept safe, and the Gardener won't sort or tidy it until you save it.</span>
          </span>
          <span className="row-actions">
            <button
              className="small"
              onClick={async () => {
                await save();
                const saved = await api.setDraft(seed.id, false);
                seedRef.current = saved;
                onSavedRef.current(saved);
                setDraft(false);
                toast("🌱 Saved. The Gardener will tidy it.");
              }}
            >
              Save note
            </button>
            <button
              className="ghost small"
              onClick={async () => {
                if (!window.confirm("Discard this draft? It goes to the archive, where you can still restore it.")) return;
                await api.compostSeed(seed.id);
                toast("Draft discarded.");
                navigate({ kind: "today" });
              }}
            >
              Discard
            </button>
          </span>
        </div>
      )}
      {filling && editor && (
        <TemplateFill
          seedId={seed.id}
          template={filling}
          onCancel={() => setFilling(null)}
          onInsert={(md) => {
            const html = markdownToHtml(spaced(datedTodos(md)));
            const wasEmpty = !docToMarkdown(editor.getJSON()).trim();
            if (wasEmpty) editor.chain().focus().setContent(html, { emitUpdate: true }).focus("end").run();
            else editor.chain().focus("end").insertContent(html).run();
            setFilling(null);
            // Named after its meeting, or the template and today, not the template's first heading.
            if (wasEmpty && !titleTouched.current && !seedRef.current.title.trim()) {
              const day = new Date().toLocaleDateString(undefined, { month: "short", day: "numeric" });
              // "Interview debrief · Karen Liu · Dec 19": several in a day need telling apart.
              const candidate = md.match(/\*\*Candidate:\*\*[ \t]*(\S[^\n]*)/)?.[1].trim();
              const t = seed.soil.event?.title ?? [filling.name, candidate, day].filter(Boolean).join(" · ");
              // A private note's name never says what it's about.
              const stays = Boolean(seed.soil.event) || DATED_TEMPLATES.has(filling.name) || PRIVATE_TEMPLATES.has(filling.name);
              seedRef.current = { ...seedRef.current, title: t, title_from: stays ? "you" : "gardener" };
              titleTouched.current = stays;
              titleRef.current = t;
              setTitle(t);
            }
            if (PRIVATE_TEMPLATES.has(filling.name) && !isPrivate) togglePrivate(true);
            // Filled in, it's a note like any other. Left blank, it's a draft until you save it.
            if (wasEmpty && !draft && md === fillTemplate(filling.body, {})) {
              void save().then(() => api.setDraft(seed.id, true).then((s) => ((seedRef.current = s), onSavedRef.current(s))));
              setDraft(true);
            }
          }}
        />
      )}
      <RecallCards seedId={seed.id} body={liveBody} onOpenSeed={(id) => navigate({ kind: "seed", id })} />
      {/* What the Gardener wrote needs no coaching. */}
      {editor && !written && !filling && <NoteHelper body={liveBody} editor={editor} hasMeeting={Boolean(seed.soil.event)} practice={practice} onPractice={() => togglePractice(true)} context={noteContext} onTemplate={setFilling} />}
      {editor && <ListenPanel seedId={seed.id} editor={editor} notify={toast} />}
      <div className="seedbed-editor-wrap">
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
      </div>
      <Backlinks seedId={seed.id} version={`${seed.updated}|${title}`} />
    </div>
  );
}
