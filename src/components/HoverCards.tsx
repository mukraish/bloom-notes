// Hover a person or a [[link]] anywhere (the editor, previews, reports) to
// see who or what it is without leaving the page: a person's role, last 1:1
// and open asks; a note's first lines. Clicking still goes there.

import { useEffect, useRef, useState } from "react";
import { api } from "../lib/api";
import { inlineHtml } from "../lib/display";
import type { FarmerPage, Seed, TitleEntry } from "../lib/types";

type Card =
  | { kind: "person"; x: number; y: number; name: string; page: FarmerPage | null }
  | { kind: "note"; x: number; y: number; title: string; seed: Seed | null; missing: boolean };

const people = new Map<string, Promise<FarmerPage | null>>();
const notes = new Map<string, Promise<Seed | null>>();
let titles: Promise<TitleEntry[]> | null = null;
if (typeof window !== "undefined") window.addEventListener("bloom:garden-changed", () => (people.clear(), notes.clear(), (titles = null)));

function personPage(name: string): Promise<FarmerPage | null> {
  const key = name.toLowerCase();
  if (!people.has(key))
    people.set(
      key,
      api
        .findFarmers(name)
        .then((f) => (f[0] ? api.farmer(f[0].farmer.id) : null))
        .catch(() => null),
    );
  return people.get(key)!;
}

function notePage(title: string): Promise<Seed | null> {
  const key = title.trim().toLowerCase();
  if (!notes.has(key)) {
    titles ??= api.noteTitles().catch(() => []);
    notes.set(
      key,
      titles.then((ts) => {
        const t = ts.find((x) => x.title.trim().toLowerCase() === key);
        return t ? api.loadSeed(t.id).catch(() => null) : null;
      }),
    );
  }
  return notes.get(key)!;
}

const ago = (iso?: string | null) => {
  if (!iso) return "";
  const d = Math.floor((Date.now() - new Date(iso).getTime()) / 86_400_000);
  return d <= 0 ? "today" : d === 1 ? "yesterday" : d < 7 ? `${d} days ago` : new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric" });
};
const isOneOnOne = (title: string) => /(^|[^\w])(1:1|1-1|1on1|1-on-1|one[- ]on[- ]one)([^\w]|$)/i.test(title);

export function HoverCards() {
  const [card, setCard] = useState<Card | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const hide = useRef<number | undefined>(undefined);
  const over = useRef<Element | null>(null);

  useEffect(() => {
    const target = (e: Event) => (e.target as HTMLElement | null)?.closest?.('.chip-person, [data-type="person"], .wikilink');
    const onOver = (e: MouseEvent) => {
      if ((e.target as HTMLElement | null)?.closest?.(".hover-card")) {
        window.clearTimeout(hide.current);
        return;
      }
      const el = target(e);
      if (el === over.current) return;
      over.current = el ?? null;
      window.clearTimeout(timer.current);
      if (!el) {
        hide.current = window.setTimeout(() => setCard(null), 250);
        return;
      }
      window.clearTimeout(hide.current);
      timer.current = window.setTimeout(() => {
        const r = el.getBoundingClientRect();
        const x = Math.min(r.left, window.innerWidth - 330);
        const y = r.bottom + 6 + 220 > window.innerHeight ? r.top - 6 : r.bottom + 6;
        const up = y < r.top;
        if (el.classList.contains("wikilink")) {
          const title = (el as HTMLElement).dataset.target ?? el.textContent ?? "";
          const base = { kind: "note" as const, x, y: up ? -y : y, title, seed: null, missing: false };
          setCard(base);
          notePage(title).then((seed) => over.current === el && setCard({ ...base, seed, missing: !seed }));
        } else {
          const name = ((el as HTMLElement).dataset.label ?? el.textContent ?? "").replace(/^@/, "").trim();
          const base = { kind: "person" as const, x, y: up ? -y : y, name, page: null };
          setCard(base);
          personPage(name).then((page) => over.current === el && setCard({ ...base, page }));
        }
      }, 400);
    };
    const away = () => (window.clearTimeout(timer.current), setCard(null), (over.current = null));
    document.addEventListener("mouseover", onOver);
    document.addEventListener("scroll", away, true);
    window.addEventListener("keydown", away);
    return () => {
      document.removeEventListener("mouseover", onOver);
      document.removeEventListener("scroll", away, true);
      window.removeEventListener("keydown", away);
    };
  }, []);

  if (!card) return null;
  // A negative y means "above": the card's bottom sits there.
  const style: React.CSSProperties = card.y < 0 ? { left: card.x, bottom: window.innerHeight + card.y } : { left: card.x, top: card.y };
  return (
    <div className="hover-card" style={style} onMouseLeave={() => (hide.current = window.setTimeout(() => setCard(null), 200))}>
      {card.kind === "person" ? <PersonCard name={card.name} page={card.page} /> : <NoteCard title={card.title} seed={card.seed} missing={card.missing} />}
    </div>
  );
}

function PersonCard({ name, page }: { name: string; page: FarmerPage | null }) {
  if (!page) return <div className="hover-card-head">@{name}</div>;
  const f = page.summary.farmer;
  const last11 = page.seeds.filter((s) => isOneOnOne(s.title)).sort((a, b) => b.updated.localeCompare(a.updated))[0];
  return (
    <>
      <div className="hover-card-head">
        <strong>{f.name}</strong>
        {f.role && <span className="muted small-text">{f.role}</span>}
      </div>
      <div className="hover-card-stats muted small-text">
        {page.summary.notes} notes · last mentioned {ago(page.summary.last_seen)}
        {last11 ? ` · last 1:1 ${ago(last11.updated)}` : ""}
      </div>
      {page.todos.length > 0 && (
        <>
          <div className="hover-card-label">Open with them</div>
          <ul className="hover-card-list">
            {page.todos.slice(0, 3).map((t) => (
              <li key={`${t.seed_id}:${t.line}`} dangerouslySetInnerHTML={{ __html: inlineHtml(t.text) }} />
            ))}
          </ul>
          {page.todos.length > 3 && <div className="muted small-text">and {page.todos.length - 3} more</div>}
        </>
      )}
      {f.notes && <div className="hover-card-note small-text">{f.notes}</div>}
    </>
  );
}

function NoteCard({ title, seed, missing }: { title: string; seed: Seed | null; missing: boolean }) {
  if (missing) return <div className="hover-card-head muted">“{title}” doesn't exist yet: click to plant it.</div>;
  if (!seed) return <div className="hover-card-head">{title}</div>;
  const lines = seed.body
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith("```"))
    .slice(0, 4);
  return (
    <>
      <div className="hover-card-head">
        <strong>{seed.title || title}</strong>
      </div>
      <div className="hover-card-stats muted small-text">
        {seed.bed ? `${seed.bed.replace(/-/g, " ")} · ` : ""}edited {ago(seed.updated)}
      </div>
      <div className="hover-card-body">
        {lines.map((l, i) => (
          <div key={i} dangerouslySetInnerHTML={{ __html: inlineHtml(l) }} />
        ))}
      </div>
    </>
  );
}
