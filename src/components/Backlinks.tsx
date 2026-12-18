// Under each note, as in Obsidian: what links here, what mentions it without
// a link (one click links it), and where this note links. Above it: a warning
// when another note already has this title.

import { useEffect, useState } from "react";
import { api } from "../lib/api";
import type { Backlinks as BacklinksT, TitleEntry } from "../lib/types";
import { openTitle } from "../editor/wikilinks";
import { toast } from "./Seedbed";
import { Inline } from "./Rich";

const navigateTo = (id: string) => window.dispatchEvent(new CustomEvent("bloom:navigate", { detail: { kind: "seed", id } }));

export function Backlinks({ seedId, version }: { seedId: string; version: string }) {
  const [b, setB] = useState<BacklinksT | null>(null);
  const [open, setOpen] = useState(() => localStorage.getItem("bloom-backlinks-closed") !== "1");
  const load = () =>
    api
      .backlinks(seedId)
      .then(setB)
      .catch(() => setB(null));
  useEffect(() => {
    const t = window.setTimeout(load, 300);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seedId, version]);

  if (!b) return null;
  const total = b.linked.length + b.unlinked.length + b.outgoing.length;
  const toggle = () => {
    localStorage.setItem("bloom-backlinks-closed", open ? "1" : "0");
    setOpen(!open);
  };

  const link = async (from: string) => {
    try {
      await api.linkMention(from, seedId);
      toast("🔗 Linked.");
      load();
    } catch (e) {
      toast(String(e));
    }
  };

  return (
    <section className="backlinks">
      <button className="backlinks-head" onClick={toggle}>
        <span>{open ? "▾" : "▸"} 🔗 Links</span>
        <span className="muted small-text">
          {b.linked.length} linked here · {b.unlinked.length} unlinked {b.unlinked.length === 1 ? "mention" : "mentions"} · {b.outgoing.length} out
        </span>
      </button>
      {open && (
        <div className="backlinks-body">
          {total === 0 && <p className="muted small-text">Nothing links here yet. Type <code>[[</code> in any note to link it to another.</p>}
          {b.linked.length > 0 && (
            <div className="backlinks-group">
              <h4>Linked mentions</h4>
              {b.linked.map((m) => (
                <button key={m.id} className="backlink" onClick={() => navigateTo(m.id)}>
                  <strong>{m.title}</strong>
                  <Inline className="muted" text={m.snippet} />
                </button>
              ))}
            </div>
          )}
          {b.unlinked.length > 0 && (
            <div className="backlinks-group">
              <h4>Unlinked mentions</h4>
              {b.unlinked.map((m) => (
                <div key={m.id} className="backlink">
                  <button className="link-like" onClick={() => navigateTo(m.id)}>
                    <strong>{m.title}</strong>
                  </button>
                  <Inline className="muted" text={m.snippet} />
                  <button className="ghost small" onClick={() => link(m.id)} title="Turn this mention into a [[link]]">
                    🔗 Link
                  </button>
                </div>
              ))}
            </div>
          )}
          {b.outgoing.length > 0 && (
            <div className="backlinks-group">
              <h4>This note links to</h4>
              <div className="backlink-chips">
                {b.outgoing.map((o) => (
                  <button key={o.title} className={`chip field-chip ${o.id ? "" : "missing"}`} onClick={() => (o.id ? navigateTo(o.id) : openTitle(o.title))} title={o.id ? undefined : "Not planted yet: click to plant it"}>
                    {o.id ? "📄" : "🌱"} {o.title}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

/** "Another note is already called this", with open and merge. */
export function TitleClash({ seedId, title }: { seedId: string; title: string }) {
  const [others, setOthers] = useState<TitleEntry[]>([]);
  useEffect(() => {
    const t = window.setTimeout(() => {
      const want = title.trim().toLowerCase();
      if (!want) return setOthers([]);
      api
        .noteTitles()
        .then((all) => setOthers(all.filter((n) => n.id !== seedId && n.title.trim().toLowerCase() === want)))
        .catch(() => setOthers([]));
    }, 400);
    return () => window.clearTimeout(t);
  }, [seedId, title]);

  if (!others.length) return null;
  const first = others[0];
  const merge = async () => {
    if (!window.confirm(`Merge this note into “${first.title}” (${first.place})? This note's text is added to the end of it, and this one goes to the compost.`)) return;
    try {
      await api.graftSeed(seedId, first.id);
      toast("🪴 Merged.");
      navigateTo(first.id);
    } catch (e) {
      toast(String(e));
    }
  };
  return (
    <div className="title-clash">
      <span>
        ⚠️ {others.length === 1 ? "Another note" : `${others.length} other notes`} already {others.length === 1 ? "has" : "have"} this title ({first.place}, updated {new Date(first.updated).toLocaleDateString(undefined, { month: "short", day: "numeric" })}).
      </span>
      <button className="ghost small" onClick={() => navigateTo(first.id)}>
        Open it
      </button>
      <button className="ghost small" onClick={merge}>
        Merge this into it
      </button>
      <span className="muted small-text">or rename this one</span>
    </div>
  );
}
