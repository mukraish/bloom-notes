// Cuttings: a board of things to hold on to rather than finish: sayings,
// products the company has, links, personal items. Coloured, pinnable cards
// with #labels, reminders and to-dos; any card can be practiced. What needs
// a look today sits in "To review" at the top.

import { useEffect, useMemo, useRef, useState } from "react";
import { api, openExternal } from "../lib/api";
import { renderChart } from "../editor/charts";
import type { KeepBoard, KeepCard, KeepColor, KeepPatch, LinkPreview, PracticeAnswer, PracticeCard as Card } from "../lib/types";
import { PracticeCard } from "./Practice";
import { displayHtml } from "../lib/display";
import { richClick } from "./Rich";

export const KEEP_COLORS: KeepColor[] = ["red", "orange", "yellow", "green", "teal", "blue", "purple", "pink", "brown", "gray"];

const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
const shortDate = (iso: string) => new Date(`${iso}T12:00:00`).toLocaleDateString(undefined, { month: "short", day: "numeric" });
/** Markdown to HTML; ```chart blocks are drawn as charts, as in the editor. */
const html = (md: string) =>
  md
    .split(/(```chart\n[\s\S]*?\n```)/)
    .map((part) => (part.startsWith("```chart\n") ? renderChart(part.slice(9, -4)) : part.trim() ? displayHtml(part) : ""))
    .join("");

const TODO = /^(\s*)[-*+] \[( |x|X)\] (.*)$/;
const LABELS_ONLY = /^\s*(?:\[#[^\]]+\]\(theme:[^)]+\)[\s,]*)+$/;

/** A card's body: to-dos as boxes you can tick, the rest as Markdown. */
function CardBody({ card, onTick }: { card: KeepCard; onTick: (line: number, done: boolean) => void }) {
  const parts: ({ kind: "md"; text: string } | { kind: "todo"; line: number; done: boolean; text: string; indent: boolean })[] = [];
  card.body.split("\n").forEach((l, i) => {
    // a line of nothing but #labels: they're shown as chips
    if (LABELS_ONLY.test(l)) return;
    const m = TODO.exec(l);
    if (m) parts.push({ kind: "todo", line: i, done: m[2] !== " ", text: m[3], indent: m[1].length > 0 });
    else if (parts.length && parts[parts.length - 1].kind === "md") (parts[parts.length - 1] as { text: string }).text += `\n${l}`;
    else parts.push({ kind: "md", text: l });
  });
  // links open in the browser; a click anywhere else opens the note
  const follow = (e: React.MouseEvent) => {
    const a = (e.target as HTMLElement).closest("a");
    if (!a) return;
    e.preventDefault();
    e.stopPropagation();
    const href = a.getAttribute("href") ?? "";
    if (/^https?:|^mailto:/.test(href)) openExternal(href);
  };
  return (
    <div className="keep-body" onClick={follow}>
      {parts.map((p, i) =>
        p.kind === "md" ? (
          p.text.trim() ? <div key={i} className="keep-md rich" onClick={richClick} dangerouslySetInnerHTML={{ __html: html(p.text) }} /> : null
        ) : (
          <label key={i} className={`keep-todo ${p.done ? "done" : ""} ${p.indent ? "indent" : ""}`} onClick={(e) => e.stopPropagation()}>
            <input type="checkbox" checked={p.done} onChange={() => onTick(p.line, !p.done)} />
            <span className="rich" onClick={richClick} dangerouslySetInnerHTML={{ __html: html(p.text).trim().replace(/^<p>|<\/p>$/g, "") }} />
          </label>
        ),
      )}
    </div>
  );
}

/** The web links in a card, first ones first. */
export function cardLinks(body: string, max = 2): string[] {
  const out: string[] = [];
  for (const m of body.matchAll(/\]\((https?:\/\/[^)\s]+)\)|(?<![(\w])(https?:\/\/[^\s<>)\]]+)/g)) {
    const url = (m[1] ?? m[2]).replace(/[.,;:!?]+$/, "");
    if (!out.includes(url)) out.push(url);
    if (out.length >= max) break;
  }
  return out;
}

const previews = new Map<string, Promise<LinkPreview>>();
const previewOf = (url: string) => {
  if (!previews.has(url)) previews.set(url, api.linkPreview(url).catch(() => ({ url, kind: "page", title: null, description: null, image: null, site: url.split("/")[2] ?? url }) as LinkPreview));
  return previews.get(url)!;
};

/** Like Google Keep: a picture, a title and the site, for each link in a card. */
function LinkPreviews({ body }: { body: string }) {
  const urls = useMemo(() => cardLinks(body), [body]);
  const [list, setList] = useState<LinkPreview[]>([]);
  useEffect(() => {
    let live = true;
    Promise.all(urls.map(previewOf)).then((p) => live && setList(p));
    return () => {
      live = false;
    };
  }, [urls]);
  if (!list.length) return null;
  return (
    <div className="keep-links">
      {list.map((p) => (
        <button
          key={p.url}
          className={`keep-link ${p.kind}`}
          title={p.url}
          onClick={(e) => {
            e.stopPropagation();
            openExternal(p.url);
          }}
        >
          {p.image ? (
            <span className="keep-link-image">
              <img src={p.image} alt="" loading="lazy" referrerPolicy="no-referrer" onError={(e) => ((e.currentTarget.parentElement as HTMLElement).style.display = "none")} />
              {p.kind === "video" && <span className="keep-link-play">▶</span>}
            </span>
          ) : null}
          <span className="keep-link-text">
            <strong>{p.title ?? p.url.replace(/^https?:\/\//, "")}</strong>
            {p.description && <span className="keep-link-desc">{p.description}</span>}
            <span className="keep-link-site">
              {p.kind === "video" ? "▶ " : "🔗 "}
              {p.site}
            </span>
          </span>
        </button>
      ))}
    </div>
  );
}

function Palette({ value, onPick }: { value: KeepColor | null; onPick: (c: KeepColor | null) => void }) {
  return (
    <div className="keep-palette" onClick={(e) => e.stopPropagation()}>
      <button className={`keep-dot none ${value ? "" : "on"}`} title="No colour" onClick={() => onPick(null)} />
      {KEEP_COLORS.map((c) => (
        <button key={c} className={`keep-dot keep-${c} ${value === c ? "on" : ""}`} title={c} onClick={() => onPick(c)} />
      ))}
    </div>
  );
}

function KeepCardView({ card, onOpen, onPatch, onTick, onLabel, onPractice }: {
  card: KeepCard;
  onOpen: () => void;
  onPatch: (p: KeepPatch) => void;
  onTick: (line: number, done: boolean) => void;
  onLabel: (l: string) => void;
  onPractice: () => void;
}) {
  const [tool, setTool] = useState<"color" | "remind" | null>(null);
  const due = card.remind && card.remind <= today();
  return (
    <div className={`keep-card ${card.color ? `keep-${card.color}` : ""} ${tool ? "tooling" : ""}`} onClick={onOpen} title="Open the note">
      <button
        className={`keep-pin ${card.pinned ? "on" : ""}`}
        title={card.pinned ? "Unpin" : "Pin to the top"}
        onClick={(e) => {
          e.stopPropagation();
          onPatch({ pinned: !card.pinned });
        }}
      >
        📌
      </button>
      {card.title && <div className="keep-title">{card.title}</div>}
      <CardBody card={card} onTick={onTick} />
      <LinkPreviews body={card.body} />
      <div className="keep-chips" onClick={(e) => e.stopPropagation()}>
        {card.remind && (
          <button className={`keep-chip ${due ? "due" : ""}`} title="Reminder: it comes back on Today" onClick={() => setTool(tool === "remind" ? null : "remind")}>
            🔔 {card.remind === today() ? "Today" : shortDate(card.remind)}
          </button>
        )}
        {card.practice && (
          <button className={`keep-chip ${card.practice_due ? "due" : ""}`} title="Practiced: its points come back, spaced out" onClick={onPractice}>
            🔁 {card.practice_due ? `${card.practice_due} to practice` : "Practicing"}
          </button>
        )}
        {card.todos_open + card.todos_done > 0 && (
          <span className="keep-chip plain">
            ☑ {card.todos_done}/{card.todos_open + card.todos_done}
          </span>
        )}
        {card.labels.map((l) => (
          <button key={l} className="keep-chip" onClick={() => onLabel(l)}>
            #{l}
          </button>
        ))}
        {card.place && <span className="keep-chip plain" title="The topic it's in">🌿 {card.place}</span>}
      </div>
      <div className="keep-tools" onClick={(e) => e.stopPropagation()}>
        <button title="Remind me" onClick={() => setTool(tool === "remind" ? null : "remind")}>🔔</button>
        <button title="Colour" onClick={() => setTool(tool === "color" ? null : "color")}>🎨</button>
        <button title={card.practice ? "Stop practicing" : "Practice it: its points come back, spaced out"} className={card.practice ? "on" : ""} onClick={() => onPatch({ practice: !card.practice })}>
          🔁
        </button>
        <button title="Stop keeping it here (the note stays)" onClick={() => onPatch({ kept: false, practice: false })}>🗄</button>
      </div>
      {tool === "color" && (
        <Palette
          value={card.color}
          onPick={(c) => {
            onPatch({ color: c ?? "" });
            setTool(null);
          }}
        />
      )}
      {tool === "remind" && (
        <div className="keep-remind" onClick={(e) => e.stopPropagation()}>
          {[
            ["Tomorrow", 1],
            ["Next week", 7],
            ["In a month", 30],
          ].map(([label, days]) => (
            <button
              key={label}
              className="ghost small"
              onClick={() => {
                const d = new Date(Date.now() + Number(days) * 86_400_000);
                onPatch({ remind: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}` });
                setTool(null);
              }}
            >
              {label}
            </button>
          ))}
          <input
            type="date"
            defaultValue={card.remind ?? ""}
            onChange={(e) => {
              if (!e.target.value) return;
              onPatch({ remind: e.target.value });
              setTool(null);
            }}
          />
          {card.remind && (
            <button className="ghost small" onClick={() => (onPatch({ remind: "" }), setTool(null))}>
              Clear
            </button>
          )}
        </div>
      )}
    </div>
  );
}

/** "Take a note…": a title, the note, a colour. Saves when you click away. */
function Composer({ onKept }: { onKept: () => void }) {
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [color, setColor] = useState<KeepColor | null>(null);
  const [list, setList] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const save = async () => {
    const t = title.trim();
    const b = list
      ? body
          .split("\n")
          .filter((l) => l.trim())
          .map((l) => (/^\s*[-*] /.test(l) ? l : `- [ ] ${l.trim()}`))
          .join("\n")
      : body;
    setOpen(false);
    if (t || b.trim()) {
      await api.keepAdd(t, b, color);
      onKept();
    }
    setTitle("");
    setBody("");
    setColor(null);
    setList(false);
  };
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) save();
    };
    document.addEventListener("mousedown", away);
    return () => document.removeEventListener("mousedown", away);
  });
  return (
    <div ref={box} className={`keep-composer ${color ? `keep-${color}` : ""} ${open ? "open" : ""}`}>
      {open && <input className="keep-composer-title" placeholder="Title" value={title} onChange={(e) => setTitle(e.target.value)} />}
      <textarea
        placeholder={list ? "One item per line…" : "Take a note… a saying, a product, a link, anything to keep"}
        rows={open ? 4 : 1}
        value={body}
        onFocus={() => setOpen(true)}
        onChange={(e) => setBody(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) save();
          if (e.key === "Escape") save();
        }}
      />
      {open && (
        <div className="keep-composer-foot">
          <Palette value={color} onPick={setColor} />
          <button className={`ghost small ${list ? "on" : ""}`} title="Each line becomes a to-do" onClick={() => setList(!list)}>
            ☑ Checklist
          </button>
          <span className="muted small-text">Use #labels, @people and [[links]]. ⌘↵ to add.</span>
          <button className="small" onClick={save}>
            Add
          </button>
        </div>
      )}
    </div>
  );
}

export function KeepView({ onOpenSeed, notify, onChanged }: { onOpenSeed: (id: string) => void; notify: (m: string) => void; onChanged: () => void }) {
  const [board, setBoard] = useState<KeepBoard | null>(null);
  const [query, setQuery] = useState("");
  const [label, setLabel] = useState<string | null>(null);
  const [deck, setDeck] = useState<{ title: string; cards: Card[] } | null>(null);

  const load = () => api.keepBoard().then(setBoard).catch((e) => notify(String(e)));
  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const changed = () => {
    load();
    onChanged();
  };

  const patch = async (id: string, p: KeepPatch) => {
    try {
      await api.keepSet(id, p);
      if (p.kept === false) notify("Taken off this page. The note is still in your garden.");
      changed();
    } catch (e) {
      notify(String(e));
    }
  };
  const tick = async (id: string, line: number, done: boolean) => {
    await api.toggleSprout(id, line, done).catch((e) => notify(String(e)));
    changed();
  };
  const practice = async (id: string, title: string) => setDeck({ title, cards: await api.practiceCards(id) });

  const shown = useMemo(() => {
    if (!board) return [];
    const q = query.trim().toLowerCase();
    return board.cards.filter((c) => (!label || c.labels.includes(label)) && (!q || `${c.title}\n${c.body}`.toLowerCase().includes(q)));
  }, [board, query, label]);

  if (!board) return <div className="page muted">Loading…</div>;
  const pinned = shown.filter((c) => c.pinned);
  const others = shown.filter((c) => !c.pinned);
  const cardView = (c: KeepCard) => (
    <KeepCardView
      key={c.id}
      card={c}
      onOpen={() => onOpenSeed(c.id)}
      onPatch={(p) => patch(c.id, p)}
      onTick={(line, done) => tick(c.id, line, done)}
      onLabel={(l) => setLabel(l === label ? null : l)}
      onPractice={() => practice(c.id, c.title)}
    />
  );

  return (
    <div className="page keep-page">
      <div className="page-head">
        <div>
          <h1>🪴 Kept notes</h1>
          <p className="muted">Things to hold on to rather than finish: sayings, products, links, personal bits. Pin, colour, label and set reminders.</p>
        </div>
        <input className="keep-search" placeholder="🔍 Search kept notes" value={query} onChange={(e) => setQuery(e.target.value)} />
      </div>

      <Composer onKept={changed} />

      {board.labels.length > 0 && (
        <div className="keep-labels">
          <button className={`keep-chip ${label ? "" : "on"}`} onClick={() => setLabel(null)}>
            All
          </button>
          {board.labels.map(([l, n]) => (
            <button key={l} className={`keep-chip ${label === l ? "on" : ""}`} onClick={() => setLabel(label === l ? null : l)}>
              #{l} <small>{n}</small>
            </button>
          ))}
        </div>
      )}

      {deck ? (
        <section className="insight-card keep-review">
          <div className="chart-head">
            <h3>🔁 Practicing “{deck.title}”</h3>
            <button className="ghost small" onClick={() => setDeck(null)}>
              Done
            </button>
          </div>
          {deck.cards.length ? (
            <PracticeCard
              key={deck.cards[0].key}
              card={deck.cards[0]}
              onOpen={onOpenSeed}
              onAnswered={(_a: PracticeAnswer) => {
                setDeck((d) => d && { ...d, cards: d.cards.slice(1) });
                changed();
              }}
            />
          ) : (
            <p className="muted">That's every point. 🌱</p>
          )}
        </section>
      ) : (
        board.review.length > 0 && (
          <section className="insight-card keep-review">
            <h3>To review · {board.review.length}</h3>
            <ul>
              {board.review.map((r, i) => (
                <li key={i}>
                  <span className="keep-review-icon">{r.kind === "remind" ? "🔔" : r.kind === "practice" ? "🔁" : "☑"}</span>
                  <button className="link-button" onClick={() => onOpenSeed(r.id)}>
                    {r.title}
                  </button>
                  <span className="muted small-text">{r.why}</span>
                  {r.kind === "practice" && (
                    <button className="ghost small" onClick={() => practice(r.id, r.title)}>
                      Practice
                    </button>
                  )}
                  {r.kind === "remind" && (
                    <button className="ghost small" title="Clear the reminder" onClick={() => patch(r.id, { remind: "" })}>
                      Done
                    </button>
                  )}
                </li>
              ))}
            </ul>
          </section>
        )
      )}

      {shown.length === 0 ? (
        <p className="muted keep-empty">
          {board.cards.length ? "Nothing matches." : "No kept notes yet. Take a note above, or press 🪴 Keep in any note's header to add it here."}
        </p>
      ) : (
        <>
          {pinned.length > 0 && (
            <>
              <h3 className="keep-section">Pinned</h3>
              <div className="keep-grid">{pinned.map(cardView)}</div>
            </>
          )}
          {others.length > 0 && (
            <>
              {pinned.length > 0 && <h3 className="keep-section">Others</h3>}
              <div className="keep-grid">{others.map(cardView)}</div>
            </>
          )}
        </>
      )}
    </div>
  );
}
