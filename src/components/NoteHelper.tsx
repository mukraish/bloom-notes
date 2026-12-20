// Tips, templates and gentle nudges while you write, shaped by the note-taking
// strategy you chose in the Almanac: GFD asks for the value and the next
// action, Zettelkasten for one idea per note, PARA for which project, and so on.

import { useEffect, useMemo, useState } from "react";
import type { Editor } from "@tiptap/core";
import { api } from "../lib/api";
import { roleFor } from "../lib/roles";
import { markdownToHtml } from "../editor/markdown";
import type { NoteContext, NoteTool, Strategy, StrategyGuide } from "../lib/types";

let cache: Promise<{ strategy: Strategy; guide?: StrategyGuide }> | null = null;
/** The strategy in use and its guide, fetched once (refreshed when the Almanac saves). */
function strategyGuide() {
  // your own templates (_templates/ in the garden) first, then the strategy's
  cache ??= Promise.all([api.getAlmanac(), api.strategies(), api.templates().catch(() => [])]).then(([a, gs, mine]) => {
    const g = gs.find((x) => x.key === a.strategy);
    const own = [...mine, ...(roleFor(a.role)?.templates ?? []).filter((t) => !mine.some((m) => m.name.toLowerCase() === t.name.toLowerCase()))];
    const names = new Set(own.map((t) => t.name.toLowerCase()));
    return { strategy: a.strategy, guide: g && { ...g, templates: [...own, ...g.templates.filter((t) => !names.has(t.name.toLowerCase()))] } };
  });
  return cache;
}
export function forgetStrategy() {
  cache = null;
}

interface Nudge {
  id: string;
  text: string;
  action?: { label: string; markdown: string; at: "start" | "end" };
  /** A button that does something other than add text. */
  practice?: boolean;
  /** A button that runs one of the Gardener's note tools. */
  tool?: NoteTool;
}

/** Tips, principles or lessons: a list of points with no to-dos, outside a meeting. */
export function looksLikePractice(body: string, hasMeeting: boolean): boolean {
  if (hasMeeting || /^\s*[-*+] \[[ x]\]/m.test(body)) return false;
  const points = body.split("\n").filter((l) => /^\s{0,2}(?:[-*+]|\d+[.)])\s+\S/.test(l)).length;
  const words = body.split(/\s+/).filter(Boolean).length;
  const advice = /\b(always|never|don'?t|remember|tip|principle|lesson|habit|practice|instead|avoid|make sure|try to|use|have a|say)\b/i.test(body);
  return points >= 3 && words >= 25 && advice;
}

/** What a note seems to be missing, for this strategy. Exported for tests. */
export function nudgesFor(body: string, strategy: Strategy, hasMeeting: boolean, kind: NoteContext["kind"] = "note", who?: string): Nudge[] {
  const words = body.replace(/[#*_`>[\]()-]/g, " ").split(/\s+/).filter(Boolean).length;
  const hasTodo = /^\s*[-*+] \[ \]/m.test(body);
  const out: Nudge[] = [];
  // A 1:1 is a conversation: it gets talking points and follow-ups, not a value or a next action.
  const conversation = kind === "one-on-one" || kind === "meeting";
  if (kind === "one-on-one" && !/^#+\s*(talking points|what I'm working on|how things are going)/im.test(body)) {
    out.push({ id: "talking", text: `Talking points${who ? ` for ${who}` : ""}: from your work together, open asks either way, and last time.`, tool: "talking" });
  }
  if (words < 25) return out;
  if (kind === "one-on-one" && !/\b(follow[- ]?up|check (on|in)|asked|ask(s)?\b)/i.test(body)) {
    out.push({ id: "followups", text: "Anything to follow up on from before? The Gardener can list what's still open.", tool: "followups" });
  }
  if (conversation) return [...out, ...meetingNudges(body, hasMeeting || kind === "meeting", kind, hasTodo, words)];
  if (strategy === "gfd" && !/(\bvalue\b|\bimpact\b|\bsaves?\b|\bsavings\b|\bcustomers?\b|\brevenue\b|\bso that\b|\bbenefits?\b|\$\d)/i.test(body)) {
    out.push({ id: "value", text: "No value stated yet. Who benefits, and how? If no one can say, park it.", action: { label: "Add Value:", markdown: "**Value:** ", at: "start" } });
  }
  if ((strategy === "gfd" || strategy === "para") && !hasTodo) {
    out.push({ id: "next", text: "No next action. What's the very next step?", action: { label: "Add a next action", markdown: "- [ ] ", at: "end" } });
  }
  if (strategy === "zettelkasten" && ((body.match(/^#+ /gm) ?? []).length >= 3 || words > 300)) {
    out.push({ id: "split", text: "This holds several ideas or runs long. One idea per note links better: consider splitting it." });
  }
  out.push(...meetingNudges(body, hasMeeting, kind, hasTodo, words));
  return out;
}

/** For meeting notes: decisions and who's doing what. A 1:1 skips the formal parts. */
function meetingNudges(body: string, hasMeeting: boolean, kind: NoteContext["kind"], hasTodo: boolean, words: number): Nudge[] {
  const out: Nudge[] = [];
  if (hasMeeting && kind !== "one-on-one" && !/decid|decision|agreed/i.test(body)) {
    out.push({ id: "decisions", text: "Meeting notes usually say what was decided.", action: { label: "Add Decisions", markdown: "**Decisions**\n- ", at: "end" } });
  }
  if (hasMeeting && kind !== "one-on-one" && !hasTodo) {
    out.push({ id: "actions", text: "No action items yet. Who's doing what, by when?", action: { label: "Add Action items", markdown: "**Action items**\n- [ ] ", at: "end" } });
  }
  if (words > 60 && !/\]\(person:|(^|\s)@\w/.test(body) && !/\]\(theme:|(^|\s)#[A-Za-z]/.test(body)) {
    out.push({ id: "tag", text: "Add a #tag or @mention people, so this shows up on their pages and in search." });
  }
  return out;
}

export function NoteHelper({ body, editor, hasMeeting, practice = false, onPractice, context, onTemplate }: { body: string; editor: Editor; hasMeeting: boolean; practice?: boolean; onPractice?: () => void; context?: NoteContext | null; onTemplate?: (t: { name: string; icon: string; body: string }) => void }) {
  const kind = context?.kind ?? "note";
  const who = context?.person?.[1];
  const runTool = (t: NoteTool) => window.dispatchEvent(new CustomEvent("bloom:note-tool", { detail: t }));
  const [info, setInfo] = useState<{ strategy: Strategy; guide?: StrategyGuide } | null>(null);
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const [tipIndex] = useState(() => Math.floor(Math.random() * 100));
  useEffect(() => {
    strategyGuide().then(setInfo).catch(() => undefined);
  }, []);

  const nudges = useMemo(() => {
    if (!info) return [];
    const out: Nudge[] = practice ? [] : nudgesFor(body, info.strategy, hasMeeting, kind, who);
    if (!practice && onPractice && kind === "note" && looksLikePractice(body, hasMeeting)) {
      out.unshift({ id: "practice", text: "This reads like something to keep practicing. Have its points come back on Today, spaced out?", practice: true });
    }
    return out.filter((n) => !hidden.has(n.id));
  }, [body, info, hasMeeting, hidden, practice, onPractice, kind, who]);
  if (!info?.guide) return null;
  const g = info.guide;
  const empty = body.trim().split(/\s+/).filter(Boolean).length < 6;

  const insert = (markdown: string, at: "start" | "end") => {
    const html = markdownToHtml(markdown);
    if (empty) editor.chain().focus().setContent(html).focus("end").run();
    else editor.chain().focus(at).insertContent(html).run();
  };

  if (empty) {
    const templates = hasMeeting ? [...g.templates].sort((a) => (a.name === "Meeting" ? -1 : 0)) : g.templates;
    return (
      <div className="note-helper">
        <div className="note-helper-row">
          <span className="note-helper-label">
            {g.emoji} Start from
          </span>
          {(kind === "one-on-one" || kind === "meeting") && (
            <button className="small" onClick={() => runTool("talking")} title="From your work together, open asks either way, and last time">
              🗣 Talking points{who ? ` for ${who}` : ""}
            </button>
          )}
          {templates.map((t) => (
            <button key={t.name} className="ghost small" onClick={() => (onTemplate ? onTemplate(t) : insert(t.body, "end"))}>
              {t.icon} {t.name}
            </button>
          ))}
        </div>
        {g.tips.length > 0 && <div className="note-helper-tip">💡 {g.tips[tipIndex % g.tips.length]}</div>}
      </div>
    );
  }
  if (nudges.length === 0) return null;
  return (
    <div className="note-helper">
      {nudges.slice(0, 2).map((n) => (
        <div key={n.id} className="note-helper-nudge">
          <span>
            {g.emoji} {n.text}
          </span>
          <span className="row-actions">
            {n.practice && onPractice && (
              <button className="ghost small" onClick={onPractice}>
                🔁 Practice it
              </button>
            )}
            {n.tool && (
              <button className="ghost small" onClick={() => runTool(n.tool!)}>
                {n.tool === "talking" ? "🗣 Get talking points" : "🔁 List follow-ups"}
              </button>
            )}
            {n.action && (
              <button className="ghost small" onClick={() => insert(n.action!.markdown, n.action!.at)}>
                {n.action.label}
              </button>
            )}
            <button className="link-button small-text" onClick={() => setHidden((h) => new Set(h).add(n.id))}>
              hide
            </button>
          </span>
        </div>
      ))}
    </div>
  );
}
