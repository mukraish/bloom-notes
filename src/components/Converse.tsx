// 💬 Conversations with the Gardener. Ask anything about a note, a bed, a
// person, a theme or the whole farm, follow up, and come back later: every
// conversation is saved beside your notes. Answers cite the notes they read.

import { AnswerChart } from "./AnswerChart";
import { detect, pieces, plain } from "../lib/chart";
import { useEffect, useMemo, useRef, useState } from "react";
import { api } from "../lib/api";
import { displayHtml } from "../lib/display";
import type { Almanac, About, BedRef, Conversation, ConversationSummary, FarmerSummary, ThemeSummary } from "../lib/types";
import { Evidence } from "./Evidence";
import { SmallModelNote } from "./Focus";
import { richClick } from "./Rich";

/** Questions people often ask about one note. */
export const NOTE_STARTERS: { icon: string; label: string; q: string }[] = [
  { icon: "🔮", label: "Friction ahead", q: "Based on this note, what friction or risks can we predict for the next few months, and what would reduce them?" },
  { icon: "🧭", label: "What's undecided", q: "What decisions does this note leave open, and who needs to make them?" },
  { icon: "🎤", label: "What will leadership ask", q: "If I shared this with leadership, what questions would they ask, and does the note answer them?" },
  { icon: "💡", label: "Ideas", q: "What ideas, improvements or best practices could build on this?" },
  { icon: "🪞", label: "Challenge it", q: "Play devil's advocate: what assumptions in this note could be wrong?" },
  { icon: "📌", label: "In three bullets", q: "Summarize this in three bullets for someone who wasn't there." },
];

/** Analysis of many notes, by the business need behind it. */
export const FARM_STARTERS: { group: string; items: { icon: string; label: string; q: string }[] }[] = [
  {
    group: "Plan ahead",
    items: [
      { icon: "🔮", label: "Friction next year", q: "Looking at the whole year, what friction can we predict for next year, and what should we do about it now?" },
      { icon: "🧱", label: "Risks next quarter", q: "What are the biggest risks for next quarter, with the evidence for each?" },
      { icon: "🔁", label: "Recurring problems", q: "Which problems keep coming back? How often, and what has been tried?" },
      { icon: "⏸", label: "What's stalled", q: "What work has stalled or gone quiet, and why?" },
    ],
  },
  {
    group: "Show value",
    items: [
      { icon: "🏆", label: "Wins for a review", q: "List the biggest wins this year with numbers, for a performance review." },
      { icon: "💰", label: "Cost & savings", q: "What did we save or spend this year, and where could we save next?" },
      { icon: "🗺️", label: "Where the time went", q: "Where did our time go this year, by project and team, and was it the right place?" },
    ],
  },
  {
    group: "People & team",
    items: [
      { icon: "🫂", label: "Who's stretched", q: "Who on the team seems stretched or at risk of burnout, based on my notes?" },
      { icon: "🌱", label: "Growth & promotions", q: "Who has shown growth this year, and what evidence supports a promotion case?" },
      { icon: "🤝", label: "Open asks", q: "What have I promised people, and what have people promised me, that's still open?" },
    ],
  },
  {
    group: "Ideas & improvement",
    items: [
      { icon: "💡", label: "New ideas", q: "What new ideas, products or improvements do my notes suggest we should consider?" },
      { icon: "📏", label: "Best practices", q: "What best practices should we adopt, based on what went well and badly this year?" },
      { icon: "🧾", label: "Vendors & renewals", q: "What's the outlook for each vendor and renewal, and what leverage do we have?" },
    ],
  },
];

/** The answer as formatted Markdown, with [1]-style citations as links to the notes. */
export function renderCited(text: string, sourceCount: number) {
  return (
    displayHtml(text)
      .replace(/\[(\d+)\]/g, (all, n) =>
        Number(n) >= 1 && Number(n) <= sourceCount ? `<button type="button" class="cite" data-cite="${n}">${all}</button>` : all,
      )
      // What the Gardener knows in general, not from your notes: said plainly.
      .replace(/(<p>|<li>|^)\s*(?:<strong>)?Generally:?(?:<\/strong>)?:?\s*/g, (_, at) => `${at}<span class="not-notes" title="General knowledge, not from your notes. Check it before relying on it.">Not from your notes</span> `)
  );
}

/** A chart of the numbers an answer gives, when it didn't draw one itself. */
function found(answer: string, question = "") {
  const c = detect(answer, question.replace(/^(can you|could you|please)\s+/i, "").replace(/\?$/, "").slice(0, 80));
  return c ? [{ chart: c }] : [];
}

const when = (iso: string) => {
  const d = new Date(iso);
  const days = Math.floor((Date.now() - d.getTime()) / 86_400_000);
  return days <= 0 ? d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" }) : days === 1 ? "yesterday" : d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
};

/** One conversation: the questions, the cited answers, and a box to follow up. */
export function Thread({
  convo,
  onChange,
  onOpenSeed,
  onUse,
  useLabel = "Insert into note",
  autoFocus,
}: {
  convo: Conversation;
  onChange: (c: Conversation) => void;
  onOpenSeed: (id: string) => void;
  /** Put an answer to use: into the note, or into a new one. */
  onUse?: (markdown: string) => void;
  useLabel?: string;
  autoFocus?: boolean;
}) {
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const end = useRef<HTMLDivElement>(null);
  // Braces matter: newer browsers' scrollIntoView returns a Promise, which React would take for a clean-up.
  useEffect(() => {
    end.current?.scrollIntoView({ block: "nearest" });
  }, [convo.turns.length, busy]);

  const ask = async (question: string) => {
    if (!question.trim() || busy) return;
    setBusy(question);
    setError("");
    setQ("");
    try {
      onChange(await api.converse(convo.id, null, question));
    } catch (e) {
      setError(String(e));
      setQ(question);
    } finally {
      setBusy("");
    }
  };

  return (
    <div className="convo-thread">
      {convo.turns.map((t, i) =>
        t.role === "you" ? (
          <div key={i} className="turn turn-you">
            {t.text}
          </div>
        ) : (
          <div key={i} className="turn turn-gardener">
            <div
              className="rich"
              onClick={(e) => {
                const n = (e.target as HTMLElement).closest<HTMLElement>("[data-cite]")?.dataset.cite;
                const src = n ? t.sources?.[Number(n) - 1] : undefined;
                if (src) onOpenSeed(src.id);
                else richClick(e);
              }}
            >
              {[...pieces(t.text), ...found(t.text, convo.turns[i - 1]?.text)].map((p, k) =>
                "chart" in p ? (
                  <AnswerChart key={k} chart={p.chart} />
                ) : "broken" in p ? (
                  <p key={k} className="muted small-text">
                    The Gardener tried to draw a chart here, but it didn't come out right. Ask again for it.
                  </p>
                ) : (
                  <div key={k} dangerouslySetInnerHTML={{ __html: renderCited(p.text, t.sources?.length ?? 0) }} />
                ),
              )}
            </div>
            <Evidence conversation={convo.id} turn={i} onOpen={onOpenSeed} />
            <div className="turn-foot">
              {(t.of ?? 0) > 0 && (
                <span className="muted small-text">
                  Read {Math.min((t.sources ?? []).length, t.of!)} of {t.of} notes
                </span>
              )}
              {(t.sources ?? []).map((s, n) => (
                <button key={s.id} className="chip-button" onClick={() => onOpenSeed(s.id)} title={s.bed ?? ""}>
                  [{n + 1}] {s.title || "Untitled"}
                </button>
              ))}
              <span className="turn-actions">
                {onUse && (
                  <button className="ghost small" onClick={() => onUse(plain(t.text))}>
                    {useLabel}
                  </button>
                )}
                <button className="ghost small" onClick={() => void navigator.clipboard.writeText(plain(t.text))}>
                  Copy
                </button>
              </span>
            </div>
          </div>
        ),
      )}
      {busy && (
        <>
          <div className="turn turn-you">{busy}</div>
          <div className="turn turn-gardener scratch-thinking">🌿 The Gardener is reading your notes…</div>
        </>
      )}
      {error && <div className="muted small-text">{error}</div>}
      <form
        className="convo-ask"
        onSubmit={(e) => {
          e.preventDefault();
          void ask(q);
        }}
      >
        <textarea
          autoFocus={autoFocus}
          rows={2}
          placeholder={convo.turns.length ? "Ask a follow-up…" : "Ask anything…"}
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              void ask(q);
            }
          }}
        />
        <button type="submit" className="small" disabled={!q.trim() || !!busy}>
          Ask
        </button>
      </form>
      <div ref={end} />
    </div>
  );
}

const aboutIcon = (a: About) => ({ note: "📄", all: "🌾", bed: "🛏️", theme: "🏷️", farmer: "🧑‍🌾" })[a.kind];

/** The Ask page: saved conversations on the left, one open on the right. */
export function AskView({ onOpenSeed, initial, almanac }: { almanac?: Almanac | null; onOpenSeed: (id: string) => void; initial?: string }) {
  const [list, setList] = useState<ConversationSummary[]>([]);
  const [open, setOpen] = useState<Conversation | null>(null);
  const [filter, setFilter] = useState("");
  const refresh = () => api.conversations().then(setList).catch(() => setList([]));
  useEffect(() => {
    void refresh();
    if (initial) void api.conversation(initial).then(setOpen).catch(() => {});
  }, [initial]);

  const shown = useMemo(() => {
    const f = filter.trim().toLowerCase();
    return f ? list.filter((c) => `${c.title} ${c.about_label} ${c.last}`.toLowerCase().includes(f)) : list;
  }, [list, filter]);

  const changed = (c: Conversation) => {
    setOpen(c);
    void refresh();
  };

  const saveAsNote = async (md: string) => {
    if (!open) return;
    const seed = await api.createSeed(false);
    const q = [...open.turns].reverse().find((t) => t.role === "you")?.text ?? open.title;
    // An answer drawn from a private note is private too.
    const from = open.turns.find((t) => t.text === md)?.sources ?? open.turns.flatMap((t) => t.sources ?? []);
    const read = await Promise.all(from.map((x) => api.loadSeed(x.id).catch(() => null)));
    await api.saveSeed({ ...seed, title: open.title, body: `**Asked:** ${q}\n\n${md}\n`, private: read.some((x) => x?.private) });
    onOpenSeed(seed.id);
  };

  return (
    <div className="ask-page">
      <aside className="ask-list">
        <button className="small ask-new" onClick={() => setOpen(null)}>
          ＋ New question
        </button>
        <input className="ask-filter" placeholder="Find a conversation…" value={filter} onChange={(e) => setFilter(e.target.value)} />
        {shown.length === 0 && <p className="muted small-text">{list.length ? "Nothing matches." : "Your conversations with the Gardener are kept here."}</p>}
        {shown.map((c) => (
          <button key={c.id} className={`ask-item ${open?.id === c.id ? "on" : ""}`} onClick={() => void api.conversation(c.id).then(setOpen)}>
            <span className="ask-item-title">
              {c.pinned && "📌 "}
              {c.title}
            </span>
            <span className="muted small-text">
              {aboutIcon(c.about)} {c.about_label} · {when(c.updated)} · {Math.ceil(c.turns / 2)} {c.turns > 2 ? "questions" : "question"}
            </span>
          </button>
        ))}
      </aside>
      <section className="ask-main">
        <SmallModelNote almanac={almanac} task="ask" />
        {open ? (
          <>
            <div className="ask-head">
              <div>
                <div className="muted small-text">
                  {aboutIcon(open.about)} About {open.about_label}
                </div>
                <h1
                  className="ask-title"
                  contentEditable
                  suppressContentEditableWarning
                  onBlur={(e) => {
                    const t = e.currentTarget.textContent?.trim();
                    if (t && t !== open.title) void api.updateConversation(open.id, t, null).then(changed);
                  }}
                  onKeyDown={(e) => e.key === "Enter" && (e.preventDefault(), e.currentTarget.blur())}
                >
                  {open.title}
                </h1>
              </div>
              <span className="row-actions">
                {open.about.kind === "note" && (
                  <button className="ghost small" onClick={() => onOpenSeed((open.about as { id: string }).id)}>
                    Open the note
                  </button>
                )}
                <button className="ghost small" onClick={() => void api.updateConversation(open.id, null, !open.pinned).then(changed)}>
                  {open.pinned ? "Unpin" : "📌 Pin"}
                </button>
                <button
                  className="ghost small"
                  onClick={async () => {
                    if (!window.confirm(`Delete “${open.title}”?`)) return;
                    await api.deleteConversation(open.id);
                    setOpen(null);
                    void refresh();
                  }}
                >
                  Delete
                </button>
              </span>
            </div>
            <Thread convo={open} onChange={changed} onOpenSeed={onOpenSeed} onUse={(md) => void saveAsNote(md)} useLabel="Save as a note" />
          </>
        ) : (
          <NewQuestion onStarted={changed} />
        )}
      </section>
    </div>
  );
}

/** Start a conversation: pick what it's about, then ask or pick a starter. */
function NewQuestion({ onStarted }: { onStarted: (c: Conversation) => void }) {
  const [about, setAbout] = useState<About>({ kind: "all" });
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [beds, setBeds] = useState<BedRef[]>([]);
  const [people, setPeople] = useState<FarmerSummary[]>([]);
  const [themes, setThemes] = useState<ThemeSummary[]>([]);
  useEffect(() => {
    void api.beds().then(setBeds).catch(() => {});
    void api.findFarmers("").then(setPeople).catch(() => {});
    void api.themes().then(setThemes).catch(() => {});
  }, []);
  const value = about.kind === "all" ? "all" : `${about.kind}:${(about as { id: string }).id}`;

  const ask = async (question: string) => {
    if (!question.trim()) return;
    setBusy(true);
    setError("");
    try {
      onStarted(await api.converse(null, about, question));
    } catch (e) {
      setError(String(e));
      setQ(question);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="ask-new-page">
      <h1>🌿 Ask the Gardener</h1>
      <p className="muted">Ask anything about your notes: analysis, predictions, ideas, or something general like what things usually cost. Answers cite the notes they came from; anything that isn't in your notes is marked so, and every conversation is kept here so you can come back to it.</p>
      <label className="ask-about">
        <span className="muted small-text">About</span>
        <select
          value={value}
          onChange={(e) => {
            const v = e.target.value;
            if (v === "all") return setAbout({ kind: "all" });
            const [kind, ...rest] = v.split(":");
            setAbout({ kind, id: rest.join(":") } as About);
          }}
        >
          <option value="all">🌾 All my notes</option>
          {beds.length > 0 && (
            <optgroup label="A topic">
              {beds.map((b) => (
                <option key={b.slug} value={`bed:${b.slug}`}>
                  {b.title}
                </option>
              ))}
            </optgroup>
          )}
          {people.length > 0 && (
            <optgroup label="A person">
              {people.map((p) => (
                <option key={p.farmer.id} value={`farmer:${p.farmer.id}`}>
                  {p.farmer.name}
                </option>
              ))}
            </optgroup>
          )}
          {themes.length > 0 && (
            <optgroup label="A tag">
              {themes.map((t) => (
                <option key={t.slug} value={`theme:${t.slug}`}>
                  #{t.slug}
                </option>
              ))}
            </optgroup>
          )}
        </select>
      </label>
      <form
        className="convo-ask"
        onSubmit={(e) => {
          e.preventDefault();
          void ask(q);
        }}
      >
        <textarea
          autoFocus
          rows={3}
          placeholder="e.g. Based on this year's monthly reviews, what friction can we predict for next year?"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              void ask(q);
            }
          }}
        />
        <button type="submit" className="small" disabled={!q.trim() || busy}>
          {busy ? "Reading…" : "Ask"}
        </button>
      </form>
      {busy && <div className="scratch-thinking">🌿 The Gardener is reading your notes…</div>}
      {error && <div className="muted small-text">{error}</div>}
      <div className="ask-starters">
        {FARM_STARTERS.map((g) => (
          <div key={g.group} className="ask-starter-group">
            <div className="hover-card-label">{g.group}</div>
            {g.items.map((s) => (
              <button key={s.label} className="ask-starter" disabled={busy} onClick={() => void ask(s.q)} title={s.q}>
                <span>{s.icon}</span> {s.label}
              </button>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}
