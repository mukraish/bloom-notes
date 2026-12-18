// Fill in a template before it goes into the note: each blank is a field,
// the Gardener suggests answers from the meeting and your recent notes in
// the same bed, and you change what you like. The note itself stays open
// to type in the whole time.

import { useEffect, useMemo, useState } from "react";
import { api } from "../lib/api";
import { blanksIn, fillTemplate } from "../lib/templateFill";

export interface Template {
  name: string;
  icon: string;
  body: string;
}

export function TemplateFill({ seedId, template, onInsert, onCancel }: { seedId: string; template: Template; onInsert: (markdown: string) => void; onCancel: () => void }) {
  const blanks = useMemo(() => blanksIn(template.body), [template.body]);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [suggested, setSuggested] = useState<Set<string>>(new Set());
  const [state, setState] = useState<"asking" | "done" | "off">("asking");

  // Suggestions arrive once; anything you've typed already wins.
  useEffect(() => {
    if (!blanks.length) return setState("done");
    let live = true;
    api
      .suggestFill(seedId, template.body, blanks.map((b) => ({ label: b.label, kind: b.kind })))
      .then((xs) => {
        if (!live) return;
        setAnswers((a) => ({ ...Object.fromEntries(xs.map((x) => [x.label, x.value])), ...Object.fromEntries(Object.entries(a).filter(([, v]) => v.trim())) }));
        setSuggested(new Set(xs.map((x) => x.label)));
        setState("done");
      })
      .catch(() => live && setState("off"));
    return () => {
      live = false;
    };
  }, [seedId, template.body, blanks]);

  // Nothing to fill in: straight into the note.
  useEffect(() => {
    if (!blanks.length) onInsert(template.body);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [blanks]);
  if (!blanks.length) return null;
  const set = (label: string, v: string) => {
    setAnswers((a) => ({ ...a, [label]: v }));
    setSuggested((s) => {
      const n = new Set(s);
      n.delete(label);
      return n;
    });
  };
  const filled = blanks.filter((b) => (answers[b.label] ?? "").trim()).length;

  return (
    <form
      className="template-fill"
      onSubmit={(e) => {
        e.preventDefault();
        onInsert(fillTemplate(template.body, answers));
      }}
    >
      <div className="tool-result-head">
        <strong>
          {template.icon} {template.name}
        </strong>
        <span className="muted small-text">
          {state === "asking" ? "🌿 The Gardener is suggesting answers…" : state === "off" ? "Fill in what you know; the rest stays blank." : suggested.size ? "✨ marks the Gardener's suggestions: check them." : "Fill in what you know; the rest stays blank."}
        </span>
      </div>
      <div className="template-fields">
        {blanks.map((b) => (
          <label key={b.label} className={`template-field ${b.kind}`}>
            <span>
              {b.label}
              {suggested.has(b.label) && <span title="Suggested by the Gardener"> ✨</span>}
            </span>
            {b.kind === "list" ? (
              <textarea rows={2} placeholder="One per line" value={answers[b.label] ?? ""} onChange={(e) => set(b.label, e.target.value)} />
            ) : (
              <input placeholder={b.hint} value={answers[b.label] ?? ""} onChange={(e) => set(b.label, e.target.value)} />
            )}
          </label>
        ))}
      </div>
      <div className="row-actions">
        <button type="submit" className="small">
          Insert {filled ? `with ${filled} ${filled === 1 ? "answer" : "answers"}` : "the template"}
        </button>
        <button type="button" className="ghost small" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}
