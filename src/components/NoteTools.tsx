// 🧑‍🌾 Tools for the open note: the Gardener asks for more detail, explains
// an item (the selection, or the whole note), fills in structure, finds what's
// missing, documents value & savings, draws a flowchart, or drafts a recap.
// Results show beside the note; you choose to insert or copy them.

import { useState } from "react";
import type { Editor } from "@tiptap/core";
import { api } from "../lib/api";
import { markdownToHtml } from "../editor/markdown";
import type { NoteTool, ToolResult } from "../lib/types";

const TOOLS: { key: NoteTool; icon: string; label: string; hint: string }[] = [
  { key: "questions", icon: "❓", label: "Ask for more detail", hint: "Questions to make it complete" },
  { key: "explain", icon: "💬", label: "Explain", hint: "The selection, or the whole note" },
  { key: "expand", icon: "🧩", label: "Fill in", hint: "Summary, owners, dates, next steps" },
  { key: "gaps", icon: "🔍", label: "What's missing?", hint: "What's usually expected here" },
  { key: "value", icon: "💰", label: "Value & savings", hint: "Document the value it delivers" },
  { key: "flowchart", icon: "🔀", label: "Flowchart", hint: "Draw the process as a diagram" },
  { key: "recap", icon: "✉️", label: "Draft a recap", hint: "A message to send to the people involved" },
];

export function NoteTools({ seedId, editor, notify }: { seedId: string; editor: Editor; notify: (msg: string) => void }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<NoteTool | null>(null);
  const [result, setResult] = useState<ToolResult | null>(null);

  const run = async (tool: NoteTool) => {
    setOpen(false);
    setBusy(tool);
    setResult(null);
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

  const insert = () => {
    if (!result) return;
    editor.chain().focus("end").insertContent(markdownToHtml(`\n${result.markdown}`)).run();
    setResult(null);
  };

  return (
    <>
      <div className="note-tools">
        <button className="ghost small" onClick={() => setOpen(!open)} disabled={busy !== null}>
          {busy ? "⏳ Working…" : "🧑‍🌾 Tools"}
        </button>
        {open && (
          <div className="note-tools-menu" onMouseLeave={() => setOpen(false)}>
            {TOOLS.map((t) => (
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
          {/* The Gardener's Markdown, rendered without any raw HTML. */}
          <div className="tool-result-body" dangerouslySetInnerHTML={{ __html: markdownToHtml(result.markdown.replace(/</g, "&lt;")) }} />
        </div>
      )}
    </>
  );
}
