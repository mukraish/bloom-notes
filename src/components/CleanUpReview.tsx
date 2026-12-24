// Reviewing a Tidy: what you wrote beside the organized version, and
// anything of yours it lost. Its questions were all asked before it started,
// so there are none here. Nothing in the note changes until you choose.

import { useState } from "react";
import type { CleanedUp } from "../lib/types";
import { displayHtml } from "../lib/display";
import { showMe } from "../lib/showMe";

interface Props {
  before: string;
  result: CleanedUp;
  /** A note in Unsorted can go straight on to be sorted. */
  canSort?: boolean;
  onUse: (text: string, sort: boolean, title: string) => void;
  onCancel: () => void;
}

export function CleanUpReview({ before, result, canSort = false, onUse, onCancel }: Props) {
  const [text, setText] = useState(result.text);
  const [title, setTitle] = useState(result.title);
  const [editing, setEditing] = useState(false);

  return (
    <div className="cleanup-review" role="dialog" aria-label="Tidy" ref={showMe}>
      <div className="tidy-head">
        <strong>✨ Tidy</strong>
        <span className="muted small-text">Organized by subject, repeats merged, to-dos pulled out. Check it before it replaces your notes.</span>
      </div>

      {result.missing.length > 0 && (
        <p className="cleanup-missing">
          ⚠️ Not in the new version: {result.missing.join(", ")}. Add them back below, or keep your notes.
        </p>
      )}

      <label className="cleanup-title">
        <span className="route-label">Title</span>
        <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="What the note is about" aria-label="Title" />
      </label>

      <div className="route-compare cleanup-compare">
        <div className="route-original">
          <div className="route-label">You wrote</div>
          <pre>{before}</pre>
        </div>
        <div className="route-formatted">
          <div className="route-label">
            Tidied
            <button className="link-button small-text" onClick={() => setEditing(!editing)}>
              {editing ? "done" : "edit"}
            </button>
          </div>
          {editing ? (
            <textarea value={text} onChange={(e) => setText(e.target.value)} aria-label="Tidied notes" />
          ) : (
            <div className="route-preview rich" dangerouslySetInnerHTML={{ __html: displayHtml(text) }} />
          )}
        </div>
      </div>

      <div className="tidy-actions">
        {canSort && (
          <button className="small" onClick={() => onUse(text, true, title.trim())}  title="Split it into a note per subject where that helps, and file each one where it belongs. You choose before anything moves.">
            Use this and sort into notes →
          </button>
        )}
        <button className={canSort ? "ghost small" : "small"} onClick={() => onUse(text, false, title.trim())} >
          {canSort ? "Keep it as one note" : "Use this"}
        </button>
        <button className="ghost small" onClick={onCancel}>
          Keep mine
        </button>
      </div>
      {canSort && (
        <p className="muted small-text cleanup-next">
          This note is in Unsorted. Sorting can split it into a few notes, one per subject, each filed in its topic. You see the split before anything moves.
        </p>
      )}
    </div>
  );
}
