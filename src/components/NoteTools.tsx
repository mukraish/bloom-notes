// 🧑‍🌾 Tools for the open note: the Gardener asks for more detail, explains
// an item (the selection, or the whole note), fills in structure, finds what's
// missing, documents value & savings, draws a flowchart, or drafts a recap.
// Results show beside the note; you choose to insert or copy them.

import { useEffect, useRef, useState } from "react";
import type { Editor } from "@tiptap/core";
import { api } from "../lib/api";
import { docToMarkdown, markdownToHtml } from "../editor/markdown";
import { applyAnswers } from "../editor/fillIn";
import { drawDiagramsIn } from "../editor/attachments";
import type { Conversation, ConversationSummary, FarmerSummary, GapQuestion, NoteContext, NoteTool, ToolResult } from "../lib/types";
import { CEREMONIES, ceremonyFor } from "../lib/agile";
import { NOTE_STARTERS, Thread } from "./Converse";

const openSeed = (id: string) => window.dispatchEvent(new CustomEvent("bloom:navigate", { detail: { kind: "seed", id } }));
import { displayHtml } from "../lib/display";
import { richClick } from "./Rich";

const TOOLS: { key: NoteTool; icon: string; label: string; hint: string; for?: NoteContext["kind"][]; not?: NoteContext["kind"][] }[] = [
  { key: "talking", icon: "🗣", label: "Talking points", hint: "From your work together, open asks and last time", for: ["one-on-one", "meeting"] },
  { key: "followups", icon: "🔁", label: "Follow-ups", hint: "What to check on: open asks, quiet threads, overdue" },
  { key: "questions", icon: "❓", label: "Ask for more detail", hint: "Questions to make it complete" },
  { key: "explain", icon: "💬", label: "Explain", hint: "The selection, or the whole note" },
  { key: "expand", icon: "🧩", label: "Fill in", hint: "Summary, owners, dates, next steps", not: ["one-on-one"] },
  { key: "gaps", icon: "🔍", label: "What's missing?", hint: "What's usually expected here" },
  { key: "value", icon: "💰", label: "Value & savings", hint: "Document the value it delivers", not: ["one-on-one", "meeting"] },
  { key: "flowchart", icon: "🔀", label: "Flowchart", hint: "Draw the process as a diagram", not: ["one-on-one"] },
  { key: "recap", icon: "✉️", label: "Draft a recap", hint: "A message to send to the people involved" },
];

export function NoteTools({ seedId, title = "", editor, notify, context }: { seedId: string; title?: string; editor: Editor; notify: (msg: string) => void; context?: NoteContext | null }) {
  const kind = context?.kind ?? "note";
  const tools = TOOLS.filter((t) => (!t.for || t.for.includes(kind)) && !t.not?.includes(kind));
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<NoteTool | null>(null);
  const [result, setResult] = useState<ToolResult | null>(null);
  // Free-form questions about this note, kept as conversations.
  const [question, setQuestion] = useState("");
  const [convo, setConvo] = useState<Conversation | null>(null);
  const [earlier, setEarlier] = useState<ConversationSummary[]>([]);
  useEffect(() => {
    if (open) void api.conversations(seedId).then(setEarlier).catch(() => setEarlier([]));
  }, [open, seedId]);
  useEffect(() => setConvo(null), [seedId]);

  const askNote = async (q: string) => {
    if (!q.trim()) return;
    setOpen(false);
    setResult(null);
    setConvo(null);
    setBusy("explain");
    const { from, to } = editor.state.selection;
    const picked = from !== to ? editor.state.doc.textBetween(from, to, "\n").trim() : "";
    try {
      setConvo(await api.converse(null, { kind: "note", id: seedId }, picked ? `${q}\n\n(About this part: "${picked.slice(0, 600)}")` : q));
      setQuestion("");
    } catch (e) {
      notify(String(e));
    } finally {
      setBusy(null);
    }
  };

  const run = async (tool: NoteTool) => {
    setOpen(false);
    setBusy(tool);
    setResult(null);
    setConvo(null);
    const { from, to } = editor.state.selection;
    const focus = from !== to ? editor.state.doc.textBetween(from, to, "\n") : undefined;
    try {
      setResult(await api.noteTool(seedId, tool, focus));
    } catch (e) {
      notify(String(e));
    } finally {
      setBusy(null);
    }
  };

  // Standup, retro, planning… the one this note looks like comes first.
  const likely = ceremonyFor(title);
  const ceremonies = likely ? [likely, ...CEREMONIES.filter((c) => c !== likely)] : CEREMONIES;
  const prepare = async (key: string) => {
    setOpen(false);
    setBusy("talking");
    setResult(null);
    setConvo(null);
    try {
      setResult(await api.talkingPoints(key, { kind: "all" }));
    } catch (e) {
      notify(String(e));
    } finally {
      setBusy(null);
    }
  };

  // The note's tips can ask for a tool ("Get talking points").
  useEffect(() => {
    const go = (e: Event) => run((e as CustomEvent<NoteTool>).detail);
    window.addEventListener("bloom:note-tool", go);
    return () => window.removeEventListener("bloom:note-tool", go);
  });

  // A flowchart shows as its picture, not its code.
  const body = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (result && body.current) void drawDiagramsIn(body.current);
  }, [result]);

  const insert = () => {
    if (!result) return;
    editor.chain().focus("end").insertContent(markdownToHtml(`\n${result.markdown}`)).run();
    setResult(null);
  };

  return (
    <>
      <div className="note-tools">
        <button className="ghost small" onClick={() => setOpen(!open)} disabled={busy !== null}>
          {busy ? "⏳ Working…" : "🧑‍🌾 Ask the Gardener"}
        </button>
        {open && (
          <div className="note-tools-menu" onMouseLeave={() => !question && setOpen(false)}>
            <form
              className="note-ask"
              onSubmit={(e) => {
                e.preventDefault();
                void askNote(question);
              }}
            >
              <input autoFocus placeholder="Ask anything about this note…" value={question} onChange={(e) => setQuestion(e.target.value)} onKeyDown={(e) => e.key === "Escape" && setOpen(false)} />
              <button type="submit" className="small" disabled={!question.trim()}>
                Ask
              </button>
            </form>
            <div className="note-ask-starters">
              {NOTE_STARTERS.map((s) => (
                <button key={s.label} className="ask-starter" title={s.q} onClick={() => void askNote(s.q)}>
                  {s.icon} {s.label}
                </button>
              ))}
            </div>
            {earlier.length > 0 && (
              <>
                <div className="note-tools-label">Earlier about this note</div>
                {earlier.slice(0, 4).map((c) => (
                  <button
                    key={c.id}
                    className="note-tools-item"
                    onClick={() => {
                      setOpen(false);
                      setResult(null);
                      void api.conversation(c.id).then(setConvo);
                    }}
                  >
                    <span>💬</span>
                    <span>
                      <strong>{c.title}</strong>
                      <span className="muted small-text">{c.last}</span>
                    </span>
                  </button>
                ))}
              </>
            )}
            {kind !== "one-on-one" && (
              <>
                <div className="note-tools-label">Talking points for a team meeting</div>
                <div className="note-ask-starters">
                  {ceremonies.map((c) => (
                    <button key={c.key} className="ask-starter" title={c.blurb} onClick={() => void prepare(c.key)}>
                      {c.icon} {c.name}
                    </button>
                  ))}
                </div>
              </>
            )}
            <div className="note-tools-label">Tools</div>
            {tools.map((t) => (
              <button key={t.key} className="note-tools-item" onClick={() => run(t.key)}>
                <span>{t.icon}</span>
                <span>
                  <strong>{t.label}</strong>
                  <span className="muted small-text">{t.hint}</span>
                </span>
              </button>
            ))}
          </div>
        )}
      </div>
      {convo && (
        <div className="tool-result">
          <div className="tool-result-head">
            <strong>💬 {convo.title}</strong>
            <span className="row-actions">
              <button className="ghost small" onClick={() => window.dispatchEvent(new CustomEvent("bloom:navigate", { detail: { kind: "ask", id: convo.id } }))}>
                Open in Ask
              </button>
              <button className="ghost small" onClick={() => setConvo(null)} aria-label="Close">
                ✕
              </button>
            </span>
          </div>
          <Thread
            convo={convo}
            onChange={setConvo}
            onOpenSeed={openSeed}
            onUse={(md) => {
              editor.chain().focus("end").insertContent(markdownToHtml(`\n${md}`)).run();
              notify("Added to the note.");
            }}
          />
        </div>
      )}
      {result && (
        <div className="tool-result">
          <div className="tool-result-head">
            <strong>🧑‍🌾 {result.title}</strong>
            <span className="row-actions">
              {result.insertable && (
                <button className="small" onClick={insert}>
                  Insert into note
                </button>
              )}
              <button
                className="ghost small"
                onClick={async () => {
                  await navigator.clipboard.writeText(result.markdown);
                  notify("Copied.");
                }}
              >
                Copy
              </button>
              <button className="ghost small" onClick={() => setResult(null)} aria-label="Close">
                ✕
              </button>
            </span>
          </div>
          {result.questions && result.questions.length > 0 ? (
            <GapForm
              questions={result.questions}
              onApply={(answers) => {
                const md = applyAnswers(docToMarkdown(editor.getJSON()), answers);
                editor.commands.setContent(markdownToHtml(md), { emitUpdate: true });
                notify(`🧑‍🌾 Filled in ${answers.length} ${answers.length === 1 ? "thing" : "things"}.`);
                setResult(null);
              }}
            />
          ) : (
            /* The Gardener's Markdown, rendered without any raw HTML. */
            <div ref={body} className="tool-result-body rich" onClick={richClick} dangerouslySetInnerHTML={{ __html: displayHtml(result.markdown) }} />
          )}
        </div>
      )}
    </>
  );
}

/** "What's missing" as questions: answer what you can, skip the rest. */
function GapForm({ questions, onApply }: { questions: GapQuestion[]; onApply: (answers: { field: string; label: string; kind: string; value: string }[]) => void }) {
  const [values, setValues] = useState<Record<string, string>>(() => Object.fromEntries(questions.map((q) => [q.label, q.suggestion])));
  const [people, setPeople] = useState<FarmerSummary[]>([]);
  const set = (label: string, v: string) => setValues((x) => ({ ...x, [label]: v }));
  const lookUp = (q: string) => {
    if (q.trim().length < 1) return;
    void api.findFarmers(q).then(setPeople).catch(() => setPeople([]));
  };
  const answered = questions.filter((q) => (values[q.label] ?? "").trim());
  const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  const inDays = (n: number) => iso(new Date(Date.now() + n * 86400_000));
  const friday = (() => {
    const d = new Date();
    d.setDate(d.getDate() + ((5 - d.getDay() + 7) % 7 || 7));
    return iso(d);
  })();
  return (
    <form
      className="gap-form"
      onSubmit={(e) => {
        e.preventDefault();
        onApply(answered.map((q) => ({ field: q.field, label: q.label, kind: q.kind, value: values[q.label] })));
      }}
    >
      <p className="muted small-text">Answer what you can and leave the rest blank. Each answer goes in its place in the note.</p>
      {questions.map((q) => (
        <label key={q.label} className="gap-row">
          <span className="gap-q">
            <strong>{q.label}</strong> <span className="muted">{q.question}</span>
          </span>
          {q.kind === "date" ? (
            <span className="gap-date">
              <input type="date" value={values[q.label] ?? ""} onChange={(e) => set(q.label, e.target.value)} />
              {(
                [
                  ["Tomorrow", inDays(1)],
                  ["Friday", friday],
                  ["In 2 weeks", inDays(14)],
                ] as const
              ).map(([l, d]) => (
                <button type="button" key={l} className={`ghost small ${values[q.label] === d ? "on" : ""}`} onClick={() => set(q.label, d)}>
                  {l}
                </button>
              ))}
            </span>
          ) : q.kind === "person" ? (
            <>
              <input
                list={`people-${q.field}`}
                placeholder="A name, or several: Ana, Tom"
                value={values[q.label] ?? ""}
                onChange={(e) => {
                  set(q.label, e.target.value);
                  lookUp(e.target.value.split(",").pop() ?? "");
                }}
              />
              <datalist id={`people-${q.field}`}>
                {people.map((p) => (
                  <option key={p.farmer.id} value={p.farmer.name} />
                ))}
              </datalist>
            </>
          ) : (
            <input placeholder={q.kind === "todo" ? "A to-do (it takes the due date above)" : ""} value={values[q.label] ?? ""} onChange={(e) => set(q.label, e.target.value)} />
          )}
        </label>
      ))}
      <div className="row-actions">
        <button type="submit" className="small" disabled={!answered.length}>
          Fill in {answered.length || ""} {answered.length === 1 ? "answer" : "answers"}
        </button>
      </div>
    </form>
  );
}

