// Tidy's questions asked in the note itself. The unclear places are
// underlined in red where you wrote them; the open one has its question in a
// card just under it. You can keep writing meanwhile: Tidy works from the
// note as it is when you go on.

import { useEffect, useLayoutEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import type { Editor } from "@tiptap/core";
import { placedAsks, setAskMarks } from "../editor/askMarks";
import type { CleanUpAsk } from "../lib/types";

interface Props {
  editor: Editor;
  asks: CleanUpAsk[];
  answers: Record<string, string>;
  onChange: (quote: string, answer: string) => void;
  /** Questions set aside, and the way to set one aside or bring them all back. */
  ignored: number;
  onIgnore: (quote: string) => void;
  onRestore: () => void;
  /** Tidy and the rest: kept in sight at the foot of the window, and on the last question. */
  actions: React.ReactNode;
}

const CARD_WIDTH = 400;

export function AskInEditor({
  editor,
  asks,
  answers,
  onChange,
  ignored,
  onIgnore,
  onRestore,
  actions,
}: Props) {
  // Moves with every change to the note, so the marks and the card follow it.
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const bump = () => setTick((t) => t + 1);
    editor.on("transaction", bump);
    window.addEventListener("resize", bump);
    return () => {
      editor.off("transaction", bump);
      window.removeEventListener("resize", bump);
    };
  }, [editor]);

  // In the note's order, then the ones whose words aren't in it.
  const order = useMemo(() => {
    const placed = placedAsks(editor.state);
    const seen: CleanUpAsk[] = [];
    editor.view.dom
      .querySelectorAll<HTMLElement>(".ask-spot[data-ask]")
      .forEach((el) => {
        const a = asks[Number(el.dataset.ask)];
        if (a && !seen.includes(a)) seen.push(a);
      });
    return {
      all: [...seen, ...asks.filter((a) => !placed.has(a.quote))],
      placed,
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editor, asks, tick]);
  const all = order.all;
  const elsewhere = all.filter((a) => !order.placed.has(a.quote));

  const [open, setOpen] = useState<string | null>(null);
  // The first question opens by itself, once the marks are in.
  useEffect(() => {
    if (open === null && all.length && tick > 0)
      setOpen((o) => o ?? all[0].quote);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tick === 0]);

  // The marks in the note, kept in step; gone when Tidy moves on.
  useEffect(() => {
    if (editor.isDestroyed) return;
    editor.view.dispatch(
      setAskMarks(editor.state, { asks, answers, open, onPick: setOpen }),
    );
  }, [editor, asks, answers, open]);
  useEffect(
    () => () => {
      if (!editor.isDestroyed)
        editor.view.dispatch(setAskMarks(editor.state, null));
    },
    [editor],
  );

  const answered = (a: CleanUpAsk) => Boolean((answers[a.quote] ?? "").trim());
  const at = all.findIndex((a) => a.quote === open);
  const go = (step: number) =>
    all.length &&
    setOpen(all[(Math.max(at, 0) + step + all.length) % all.length].quote);
  const next = (from: string, now: Record<string, string>) => {
    const i = all.findIndex((a) => a.quote === from);
    const rest = [...all.slice(i + 1), ...all.slice(0, i)].find(
      (a) => !(now[a.quote] ?? "").trim(),
    );
    setOpen(rest ? rest.quote : null);
  };
  const pick = (a: CleanUpAsk, v: string) => {
    onChange(a.quote, v);
    if (v) next(a.quote, { ...answers, [a.quote]: v });
  };

  // Where the open question's words are, for its card.
  const wrap = editor.view.dom.closest<HTMLElement>(".seedbed-editor-wrap");
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  useLayoutEffect(() => {
    const spots =
      editor.view.dom.querySelectorAll<HTMLElement>(".ask-spot.open");
    if (!wrap || !spots.length) return setPos(null);
    const box = wrap.getBoundingClientRect();
    const first = spots[0].getBoundingClientRect();
    const rects = spots[spots.length - 1].getClientRects();
    const last = rects[rects.length - 1] ?? first;
    setPos({
      top: last.bottom - box.top + 6,
      left: Math.max(
        0,
        Math.min(first.left - box.left - 8, box.width - CARD_WIDTH),
      ),
    });
  }, [editor, wrap, open, tick, answers]);

  // The open one in view.
  useEffect(() => {
    const spot = editor.view.dom.querySelector<HTMLElement>(".ask-spot.open");
    spot?.scrollIntoView({ block: "center", behavior: "smooth" });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const openAsk = all.find((a) => a.quote === open);
  const card = (a: CleanUpAsk, style?: React.CSSProperties) => (
    <AskCard
      ask={a}
      answer={answers[a.quote] ?? ""}
      place={`${at + 1} of ${all.length}`}
      many={all.length > 1}
      onChange={(v) => onChange(a.quote, v)}
      onPick={(v) => pick(a, v)}
      onDone={() => next(a.quote, answers)}
      onStep={go}
      onIgnore={() => {
        next(a.quote, answers);
        onIgnore(a.quote);
      }}
      onClose={() => setOpen(null)}
      footer={
        all.every((o) => o === a || answered(o)) ? (
          <>
            {all.length > 1 && (
              <span className="muted small-text">That's the last one.</span>
            )}
            {actions}
          </>
        ) : undefined
      }
      style={style}
    />
  );
  const done = all.filter(answered).length;

  return (
    <div className="ask-in-notes">
      <div className="ask-progress small-text">
        <span className={done === all.length ? "ok" : "muted"}>
          {done} of {all.length} answered
        </span>
        <span className="muted">
          {" "}
          · click anything underlined in red in your note
        </span>
        {ignored > 0 && (
          <button
            className="link-button small-text"
            style={{ marginLeft: 8 }}
            onClick={onRestore}
          >
            {ignored} ignored · bring back
          </button>
        )}
        {open === null && done < all.length && (
          <button
            className="link-button small-text"
            style={{ marginLeft: 8 }}
            onClick={() => next(all[all.length - 1].quote, answers)}
          >
            Next question ›
          </button>
        )}
      </div>
      {elsewhere.length > 0 && (
        <div className="ask-elsewhere">
          <div className="route-label">Also unclear</div>
          {elsewhere.map((a) =>
            open === a.quote ? (
              <div key={a.quote}>{card(a)}</div>
            ) : (
              <button
                key={a.quote}
                type="button"
                className={`ask-spot ${answered(a) ? "done" : ""}`}
                onClick={() => setOpen(a.quote)}
              >
                <q>{a.quote}</q> {a.question}{" "}
                {answered(a) && (
                  <span className="ask-chip">{answers[a.quote]}</span>
                )}
              </button>
            ),
          )}
        </div>
      )}
      {openAsk &&
        order.placed.has(openAsk.quote) &&
        wrap &&
        pos &&
        createPortal(
          card(openAsk, {
            position: "absolute",
            top: pos.top,
            left: pos.left,
            width: CARD_WIDTH,
            zIndex: 20,
            margin: 0,
          }),
          wrap,
        )}
      {createPortal(
        <div className="ask-dock" role="toolbar" aria-label="Tidy">
          <span
            className={`small-text ${done === all.length ? "ok" : "muted"}`}
          >
            {done === all.length && all.length
              ? "✓ All answered"
              : `${done} of ${all.length} answered`}
          </span>
          {actions}
        </div>,
        document.body,
      )}
    </div>
  );
}

interface CardProps {
  ask: CleanUpAsk;
  answer: string;
  /** "2 of 5". */
  place: string;
  many: boolean;
  onChange: (answer: string) => void;
  /** One of the likely answers chosen (or unchosen, with ""). */
  onPick: (answer: string) => void;
  /** Return in the box: on to the next. */
  onDone: () => void;
  onStep: (step: number) => void;
  /** Not worth asking: leave those words as they are and drop the question. */
  onIgnore?: () => void;
  onClose?: () => void;
  /** What to do next, under the question (on the last one, say). */
  footer?: React.ReactNode;
  style?: React.CSSProperties;
}

/** One question: its likely answers to click, a box for your own, and the way to the others. */
export function AskCard({
  ask: a,
  answer,
  place,
  many,
  onChange,
  onPick,
  onDone,
  onStep,
  onIgnore,
  onClose,
  footer,
  style,
}: CardProps) {
  return (
    <div
      className="ask-card"
      role="group"
      aria-label={a.question}
      style={style}
    >
      <div className="ask-card-head">
        <strong>{a.question}</strong>
        <span className="muted small-text">
          {place}
          {onClose && (
            <button
              className="link-button small-text ask-card-close"
              onClick={onClose}
              aria-label="Close"
            >
              ✕
            </button>
          )}
        </span>
      </div>
      <div className="cleanup-options">
        {a.options.map((o) => (
          <button
            key={o}
            className={`small ${answer === o ? "" : "ghost"}`}
            aria-pressed={answer === o}
            onClick={() => onPick(answer === o ? "" : o)}
          >
            {o}
          </button>
        ))}
        <input
          value={a.options.includes(answer) ? "" : answer}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && answer.trim()) onDone();
            if (e.key === "Escape") onClose?.();
          }}
          placeholder={
            a.options.length ? "Or say who or what" : "Say who or what"
          }
          aria-label={`Answer: ${a.question}`}
        />
      </div>
      <div className="ask-card-nav">
        <button
          className="link-button small-text"
          onClick={() => onStep(-1)}
          disabled={!many}
        >
          ‹ Previous
        </button>
        <span className="ask-card-right">
          {onIgnore && !answer.trim() && (
            <button
              className="link-button small-text muted"
              onClick={onIgnore}
              title="Not worth asking: keep these words as they are and drop the question"
            >
              Ignore
            </button>
          )}
          <button
            className="link-button small-text"
            onClick={() => onStep(1)}
            disabled={!many}
          >
            {answer.trim() ? "Next ›" : "Skip ›"}
          </button>
        </span>
      </div>
      {footer && <div className="ask-card-footer">{footer}</div>}
    </div>
  );
}
