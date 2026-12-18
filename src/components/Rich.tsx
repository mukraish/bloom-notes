// Note text, shown the way it reads in a note: people as name chips, [[links]]
// as links, dates as "📅 Wed". Clicking a chip or link goes there.

import { useMemo } from "react";
import { api } from "../lib/api";
import { displayHtml, followChip, inlineHtml } from "../lib/display";
import { navigate } from "./Seedbed";

function onClick(e: React.MouseEvent) {
  const handled = followChip(
    e.target,
    (name) =>
      api
        .findFarmers(name)
        .then((found) => found[0] && navigate({ kind: "farmer", id: found[0].farmer.id }))
        .catch(() => {}),
    (slug) => navigate({ kind: "theme", slug }),
  );
  if (handled) {
    // Don't also open the row the text sits in.
    e.preventDefault();
    e.stopPropagation();
  }
}

/** A snippet or a to-do on one line. */
export function Inline({ text, className = "" }: { text: string; className?: string }) {
  const html = useMemo(() => inlineHtml(text), [text]);
  return <span className={`rich ${className}`} onClick={onClick} dangerouslySetInnerHTML={{ __html: html }} />;
}

/** Markdown shown, not edited: a report, an answer, a tool's result. */
export function Rich({ markdown, className = "" }: { markdown: string; className?: string }) {
  const html = useMemo(() => displayHtml(markdown), [markdown]);
  return <div className={`rich ${className}`} onClick={onClick} dangerouslySetInnerHTML={{ __html: html }} />;
}

/** For pages that set their own HTML: the same click handling. */
export const richClick = onClick;
