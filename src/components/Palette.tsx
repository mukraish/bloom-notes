// ⌘O quick switcher and ⌘P command palette, as in Obsidian. The switcher
// also answers "does this note already exist?" before you plant a new one.

import { useEffect, useMemo, useRef, useState } from "react";
import { api } from "../lib/api";
import type { TitleEntry } from "../lib/types";
import { searchGuide } from "../lib/guide";

export interface PaletteCommand {
  id: string;
  label: string;
  icon: string;
  keys?: string;
  run: () => void;
}

type Row =
  | { kind: "note"; note: TitleEntry; exact: boolean }
  | { kind: "create"; title: string }
  | { kind: "command"; cmd: PaletteCommand };

/** Every word of the query appears in the text, scored for a prefix match. */
function score(text: string, q: string): number {
  const t = text.toLowerCase();
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.every((w) => t.includes(w))) return -1;
  return (t === q.toLowerCase() ? 100 : 0) + (t.startsWith(words[0] ?? "") ? 10 : 0) - t.length / 100;
}

const ago = (iso: string) => {
  const d = Math.floor((Date.now() - new Date(iso).getTime()) / 86400000);
  return d <= 0 ? "today" : d === 1 ? "yesterday" : d < 30 ? `${d} days ago` : new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric" });
};

export function Palette({
  mode,
  commands,
  onOpen,
  onCreate,
  onClose,
}: {
  mode: "notes" | "commands";
  commands: PaletteCommand[];
  onOpen: (id: string) => void;
  onCreate: (title: string) => void;
  onClose: () => void;
}) {
  const [query, setQuery] = useState(mode === "commands" ? ">" : "");
  const [notes, setNotes] = useState<TitleEntry[]>([]);
  const [at, setAt] = useState(0);
  const list = useRef<HTMLDivElement>(null);

  useEffect(() => {
    api.noteTitles().then(setNotes).catch(() => setNotes([]));
  }, []);

  const asCommands = query.startsWith(">");
  const q = (asCommands ? query.slice(1) : query).trim();

  const rows = useMemo<Row[]>(() => {
    if (asCommands) {
      return commands
        .map((c) => ({ c, s: q ? score(c.label, q) : 0 }))
        .filter((x) => x.s >= 0)
        .sort((a, b) => b.s - a.s)
        .map(({ c }) => ({ kind: "command", cmd: c }));
    }
    const hits = notes
      .map((n) => ({ n, s: q ? score(n.title, q) : 0 }))
      .filter((x) => x.s >= 0)
      .sort((a, b) => b.s - a.s)
      .slice(0, 40)
      .map<Row>(({ n }) => ({ kind: "note", note: n, exact: !!q && n.title.trim().toLowerCase() === q.toLowerCase() }));
    if (q && !hits.some((r) => r.kind === "note" && r.exact)) hits.push({ kind: "create", title: q });
    // "what is a bed", "compost"…: the Field Guide answers.
    if (q.length >= 3) {
      // A question ("what is a bed?") puts the answers above "Plant a new note".
      const asked = /^(what|how|why|who|where|when)\b/i.test(q);
      const at = asked ? hits.findIndex((r) => r.kind === "create") : -1;
      const answers: Row[] = [];
      for (const t of searchGuide(q).slice(0, 3)) {
        answers.push({
          kind: "command",
          cmd: { id: `guide-${t.id}`, label: `Field Guide: ${t.question}`, icon: t.icon, run: () => window.dispatchEvent(new CustomEvent("bloom:navigate", { detail: { kind: "guide", topic: t.id } })) },
        });
      }
      if (at >= 0) hits.splice(at, 0, ...answers);
      else hits.push(...answers);
    }
    return hits;
  }, [asCommands, q, notes, commands]);

  useEffect(() => setAt(0), [query]);
  useEffect(() => {
    list.current?.querySelector(".palette-row.active")?.scrollIntoView({ block: "nearest" });
  }, [at]);

  const choose = (r: Row | undefined) => {
    if (!r) return;
    onClose();
    if (r.kind === "note") onOpen(r.note.id);
    else if (r.kind === "create") onCreate(r.title);
    else r.cmd.run();
  };

  const exact = rows.find((r) => r.kind === "note" && r.exact) as Extract<Row, { kind: "note" }> | undefined;
  const near = !asCommands && q.length >= 4 && !exact ? rows.filter((r) => r.kind === "note").length : 0;

  return (
    <div className="palette-backdrop" onMouseDown={onClose}>
      <div className="palette" onMouseDown={(e) => e.stopPropagation()} role="dialog" aria-label={asCommands ? "Commands" : "Open a note"}>
        <input
          autoFocus
          value={query}
          placeholder={asCommands ? "Type a command…" : "Find or plant a note…   (type > for commands)"}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") {
              e.preventDefault();
              setAt((i) => Math.min(rows.length - 1, i + 1));
            } else if (e.key === "ArrowUp") {
              e.preventDefault();
              setAt((i) => Math.max(0, i - 1));
            } else if (e.key === "Enter") {
              e.preventDefault();
              // ⇧↵ plants a new note even when one by that name exists.
              if (e.shiftKey && !asCommands && q) choose({ kind: "create", title: q });
              else choose(rows[at]);
            } else if (e.key === "Escape") onClose();
          }}
        />
        {exact && <div className="palette-note ok">“{exact.note.title}” already exists. ↵ opens it.</div>}
        {near > 0 && <div className="palette-note">{near === 1 ? "A similar note exists" : `${near} similar notes exist`}: check before planting a new one.</div>}
        <div className="palette-list" ref={list}>
          {rows.length === 0 && <div className="palette-empty">{asCommands ? "No matching command" : "No notes yet"}</div>}
          {rows.map((r, i) => (
            <div key={r.kind === "note" ? r.note.id : r.kind === "command" ? r.cmd.id : "create"} className={`palette-row ${i === at ? "active" : ""} ${r.kind}`} onMouseEnter={() => setAt(i)} onClick={() => choose(r)}>
              {r.kind === "note" && (
                <>
                  <span className="palette-icon">📄</span>
                  <span className="palette-label">{r.note.title}</span>
                  <span className="palette-hint">
                    {r.note.place} · {ago(r.note.updated)}
                  </span>
                </>
              )}
              {r.kind === "create" && (
                <>
                  <span className="palette-icon">🌱</span>
                  <span className="palette-label">Plant “{r.title}”</span>
                  <span className="palette-hint">new note</span>
                </>
              )}
              {r.kind === "command" && (
                <>
                  <span className="palette-icon">{r.cmd.icon}</span>
                  <span className="palette-label">{r.cmd.label}</span>
                  {r.cmd.keys && <kbd>{r.cmd.keys}</kbd>}
                </>
              )}
            </div>
          ))}
        </div>
        <div className="palette-foot muted">
          ↑↓ move · ↵ open{!asCommands && " · ⇧↵ plant new anyway"} · esc close · {asCommands ? "⌘O notes" : "> commands"}
        </div>
      </div>
    </div>
  );
}
