// Tidy, start to finish: first the questions (who "they" are, what an
// acronym means), asked in the note itself, then the notes written again
// with your answers in, then the review. Nothing changes until you choose
// Use this, or to put just your answers in.

import { useEffect, useRef, useState } from "react";
import { api } from "../lib/api";
import type { CleanedUp, CleanUpAnswer, CleanUpAsk } from "../lib/types";
import type { Editor } from "@tiptap/core";
import { docToMarkdown } from "../editor/markdown";
import { writeAnswers } from "../editor/askMarks";
import { AskInEditor } from "./AskInEditor";
import { showMe } from "../lib/showMe";
import { CleanUpReview } from "./CleanUpReview";

interface Props {
  /** The notes as they were when Tidy started. */
  before: string;
  /** The note being tidied, where its questions are asked. */
  editor: Editor;
  canSort?: boolean;
  notify: (msg: string) => void;
  /** The tidied notes, and the notes they were made from. */
  onUse: (text: string, sort: boolean, from: string, title: string) => void;
  onCancel: () => void;
  /** An Unsorted note: tidied, it goes on to be split and filed in the same review. */
  onTidied?: (result: CleanedUp, from: string) => void;
}

type Stage = "reading" | "asking" | "tidying" | "review";

/** Answers given, for the questions they answer. */
export const answersFor = (
  asks: CleanUpAsk[],
  answers: Record<string, string>,
): CleanUpAnswer[] =>
  asks
    .filter((a) => (answers[a.quote] ?? "").trim())
    .map((a) => ({
      quote: a.quote,
      question: a.question,
      answer: answers[a.quote].trim(),
    }));

export function TidyPanel({
  before: started,
  editor,
  canSort,
  notify,
  onUse,
  onCancel,
  onTidied,
}: Props) {
  // What Tidy works from: the note when it started, or as you left it after answering.
  const [before, setBefore] = useState(started);
  const [stage, setStage] = useState<Stage>("reading");
  const [asks, setAsks] = useState<CleanUpAsk[]>([]);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [ignored, setIgnored] = useState<string[]>([]);
  const [result, setResult] = useState<CleanedUp | null>(null);
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);

  const tidy = (given: CleanUpAnswer[], from = before) => {
    setStage("tidying");
    setBefore(from);
    api
      .cleanUp(from, given)
      .then((cleaned) => {
        if (!live.current) return;
        if (canSort && onTidied) {
          onTidied(cleaned, from);
          return;
        }
        setResult(cleaned);
        setStage("review");
      })
      .catch((e) => {
        if (!live.current) return;
        notify(String(e));
        if (asks.length) setStage("asking");
        else onCancel();
      });
  };

  useEffect(() => {
    let off = false;
    api
      .tidyQuestions(started)
      .then((q) => {
        if (off) return;
        setAsks(q);
        if (q.length) setStage("asking");
        else tidy([]);
      })
      .catch((e) => {
        if (off) return;
        notify(String(e));
        onCancel();
      });
    return () => {
      off = true;
    };
    // Once, for the notes it was opened with.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (stage === "reading" || stage === "tidying") {
    return (
      <div className="scratch-thinking" role="status" ref={showMe}>
        {stage === "reading"
          ? "✨ Reading the notes for anything unclear…"
          : "✨ Tidying with your answers. A long note can take a minute or two…"}
        <button
          className="link-button small-text"
          style={{ marginLeft: 12 }}
          onClick={onCancel}
        >
          Cancel
        </button>
      </div>
    );
  }

  if (stage === "asking") {
    const showing = asks.filter((a) => !ignored.includes(a.quote));
    const given = answersFor(showing, answers);
    const putIn = () => {
      const { tr, n } = writeAnswers(editor.state, answers);
      if (n) editor.view.dispatch(tr);
      notify(
        n
          ? `✏️ ${n === 1 ? "Your answer is" : `Your ${n} answers are`} in the note, in brackets. ⌘Z takes them out.`
          : "Nothing to put in: those words aren't in the note any more.",
      );
      onCancel();
    };
    return (
      <div
        className="cleanup-review tidy-asking"
        role="dialog"
        aria-label="Before tidying"
      >
        <div className="tidy-head">
          <strong>✨ Before I tidy</strong>
          <span className="muted small-text">
            {showing.length} {showing.length === 1 ? "place" : "places"} in your
            note {showing.length === 1 ? "isn't" : "aren't"} clear. Answer what
            you can; anything left blank keeps your words as they are.
          </span>
        </div>
        <AskInEditor
          editor={editor}
          asks={showing}
          answers={answers}
          onChange={(q, v) => setAnswers((s) => ({ ...s, [q]: v }))}
          ignored={ignored.length}
          onIgnore={(q) => setIgnored((s) => [...s, q])}
          onRestore={() => setIgnored([])}
          actions={
            <span className="tidy-actions">
              <button
                className="small"
                onClick={() => tidy(given, docToMarkdown(editor.getJSON()))}
              >
                {given.length
                  ? `✨ Tidy with ${given.length === 1 ? "this answer" : `these ${given.length} answers`}`
                  : "✨ Tidy without answering"}
              </button>
              {given.length > 0 && (
                <button
                  className="ghost small"
                  onClick={putIn}
                  title="Write your answers into the note, in brackets after the words, without tidying the rest"
                >
                  Just add my answers
                </button>
              )}
              <button className="ghost small" onClick={onCancel}>
                Cancel
              </button>
            </span>
          }
        />
      </div>
    );
  }

  if (!result) return null;
  return (
    <CleanUpReview
      before={before}
      result={result}
      canSort={canSort && !onTidied}
      onUse={(text, sort, title) => onUse(text, sort, before, title)}
      onCancel={onCancel}
    />
  );
}
