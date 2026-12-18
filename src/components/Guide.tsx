// The Field Guide page: every garden word and what it's for, searchable,
// with "How a note grows" drawn as a path. Opens on first launch; afterwards
// from the Help menu, ⌘O, and the "?" in the sidebar.

import { Fragment, useEffect, useMemo, useState, type ReactNode } from "react";
import { GUIDE, GUIDE_SEEN_KEY, guideTopic, searchGuide } from "../lib/guide";

/** **bold**, `code` and [links](#topic) inside a line. */
function inline(text: string, go: (id: string) => void): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /\*\*(.+?)\*\*|`([^`]+)`|\[([^\]]+)\]\(#([\w-]+)\)/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    if (m[1] !== undefined) out.push(<strong key={m.index}>{m[1]}</strong>);
    else if (m[2] !== undefined) out.push(<code key={m.index}>{m[2]}</code>);
    else {
      const id = m[4];
      out.push(
        <button key={m.index} className="link-button guide-link" onClick={() => go(id)}>
          {m[3]}
        </button>,
      );
    }
    last = re.lastIndex;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

function Body({ text, go }: { text: string; go: (id: string) => void }) {
  return (
    <>
      {text.split(/\n\n+/).map((block, i) => {
        const lines = block.split("\n");
        if (lines.every((l) => l.startsWith("- "))) {
          return (
            <ul key={i}>
              {lines.map((l, j) => (
                <li key={j}>{inline(l.slice(2), go)}</li>
              ))}
            </ul>
          );
        }
        return <p key={i}>{inline(block, go)}</p>;
      })}
    </>
  );
}

const PATH = [
  { icon: "✍️", label: "Write", hint: "a seed or the Scratchpad" },
  { icon: "🌰", label: "Seedbed", hint: "waits to be sorted" },
  { icon: "🛏️", label: "Bed", hint: "named, tagged, filed" },
  { icon: "🌱", label: "Sprouts", hint: "to-dos grow" },
  { icon: "🌸", label: "Bloom", hint: "to-dos done" },
  { icon: "🧺", label: "Harvest or rest", hint: "report, mulch, compost" },
];

function Path({ go }: { go: (id: string) => void }) {
  return (
    <div className="guide-path" aria-label="How a note grows">
      {PATH.map((p, i) => (
        <Fragment key={p.label}>
          {i > 0 && <span className="guide-arrow">→</span>}
          <button className="guide-step" onClick={() => go(["seed", "seedbed", "beds", "sprouts", "sprouts", "rest"][i])}>
            <span className="guide-step-icon">{p.icon}</span>
            <strong>{p.label}</strong>
            <span className="muted small-text">{p.hint}</span>
          </button>
        </Fragment>
      ))}
    </div>
  );
}

export function GuideView({ topic, onTopic, onDone }: { topic?: string; onTopic: (id: string) => void; onDone: () => void }) {
  const [q, setQ] = useState("");
  const [firstTime] = useState(() => !localStorage.getItem(GUIDE_SEEN_KEY));
  useEffect(() => {
    localStorage.setItem(GUIDE_SEEN_KEY, new Date().toISOString());
  }, []);
  const t = guideTopic(topic ?? "welcome") ?? GUIDE[0];
  const list = useMemo(() => searchGuide(q), [q]);
  const i = GUIDE.indexOf(t);
  const go = (id: string) => {
    onTopic(id);
    document.querySelector(".guide-main")?.scrollTo({ top: 0 });
  };

  return (
    <div className="page guide">
      <aside className="guide-nav">
        <h2>📖 Field Guide</h2>
        <input className="guide-search" placeholder="Search: bed, cutting, compost…" value={q} onChange={(e) => setQ(e.target.value)} autoFocus={!firstTime} />
        <ul>
          {list.map((x) => (
            <li key={x.id}>
              <button className={x.id === t.id ? "on" : ""} onClick={() => go(x.id)}>
                <span>{x.icon}</span> {x.title}
              </button>
            </li>
          ))}
          {list.length === 0 && <li className="muted small-text">Nothing matches “{q}”.</li>}
        </ul>
      </aside>
      <article className="guide-main">
        {t.id === "welcome" && (
          <div className="guide-hero">
            <div className="guide-hero-flower" aria-hidden>
              🌼
            </div>
            <div>
              <h1>{firstTime ? "Welcome to Bloom" : "Bloom, in a nutshell"}</h1>
              <p>Write freely. The Gardener keeps it organized, and helps you act on it.</p>
            </div>
          </div>
        )}
        {t.id !== "welcome" && (
          <h1>
            <span className="guide-icon">{t.icon}</span> {t.title}
          </h1>
        )}
        <p className="guide-question muted">{t.question}</p>
        {(t.id === "welcome" || t.id === "lifecycle") && <Path go={go} />}
        <div className="guide-body">
          <Body text={t.body} go={go} />
        </div>
        <div className="guide-pager">
          {i > 0 ? (
            <button className="ghost" onClick={() => go(GUIDE[i - 1].id)}>
              ← {GUIDE[i - 1].title}
            </button>
          ) : (
            <span />
          )}
          {i < GUIDE.length - 1 ? (
            <button onClick={() => go(GUIDE[i + 1].id)}>{GUIDE[i + 1].title} →</button>
          ) : (
            <button onClick={onDone}>Start writing 🌱</button>
          )}
        </div>
        {firstTime && t.id === "welcome" && (
          <p className="muted small-text guide-later">
            You can come back any time: <strong>Help → Bloom Field Guide</strong>, or search for a topic in the Help menu or with ⌘O.{" "}
            <button className="link-button" onClick={onDone}>
              Skip for now
            </button>
          </p>
        )}
      </article>
    </div>
  );
}
