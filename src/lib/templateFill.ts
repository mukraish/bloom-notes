// A template's blanks, so it can be filled in before it goes into a note.
//   "**Lead:**" or "**Severity:** SEV?"  -> a one-line blank (the text after is a hint)
//   "**Timeline**" / "## Timeline" followed only by empty bullets -> a list blank

export interface Blank {
  label: string;
  kind: "line" | "list";
  /** Whatever the template already had there ("SEV?"), shown as a hint. */
  hint: string;
}

const LINE = /\*\*([^*:\n]{1,40}):\*\*([^*·\n]*)/g;
const HEADING = /^(?:#{1,4}\s+(.+?)|\*\*([^*:]+?)\*\*)\s*$/;
const EMPTY_BULLET = /^\s*(?:[-*+](?:\s+\[[ x]\])?|\d+[.)])\s*$/;

export function blanksIn(template: string): Blank[] {
  const out: Blank[] = [];
  const seen = new Set<string>();
  const add = (b: Blank) => {
    if (seen.has(b.label.toLowerCase())) return;
    seen.add(b.label.toLowerCase());
    out.push(b);
  };
  const lines = template.split("\n");
  lines.forEach((line, i) => {
    for (const m of line.matchAll(LINE)) add({ label: m[1].trim(), kind: "line", hint: m[2].trim().replace(/^[?…]+$/, "") });
    const h = line.match(HEADING);
    if (!h) return;
    // The bullets under the heading, up to a blank line or the next heading.
    const under: string[] = [];
    for (let j = i + 1; j < lines.length && lines[j].trim() && !HEADING.test(lines[j]); j++) under.push(lines[j]);
    if (under.length > 0 && under.every((l) => EMPTY_BULLET.test(l))) add({ label: (h[1] ?? h[2]).trim(), kind: "list", hint: "" });
  });
  return out;
}

/** The template with your answers in place. Blanks you left empty stay as they were. */
export function fillTemplate(template: string, answers: Record<string, string>): string {
  const lines = template.split("\n");
  const value = (label: string) => (answers[label] ?? "").trim();
  const out: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    let line = lines[i].replace(LINE, (all, label: string, rest: string) => {
      const v = value(label.trim());
      return v ? `**${label}:** ${v}${rest.endsWith(" ") ? " " : ""}` : all;
    });
    out.push(line);
    const h = lines[i].match(HEADING);
    const v = h ? value((h[1] ?? h[2]).trim()) : "";
    if (!h || !v) continue;
    const under: string[] = [];
    for (let j = i + 1; j < lines.length && lines[j].trim() && !HEADING.test(lines[j]); j++) under.push(lines[j]);
    if (!under.length || !under.every((l) => EMPTY_BULLET.test(l))) continue;
    // The answer's lines become bullets in the template's own style.
    const mark = under[0].match(/^\s*([-*+](?:\s+\[[ x]\])?|\d+[.)])/)?.[1] ?? "-";
    const items = v.split("\n").map((l) => l.replace(/^\s*(?:[-*+](?:\s+\[[ x]\])?|\d+[.)])\s*/, "").trim()).filter(Boolean);
    items.forEach((it, n) => out.push(`${/^\d/.test(mark) ? `${n + 1}.` : mark} ${it}`));
    i += under.length;
    line = "";
  }
  return out.join("\n");
}

/** Labels on lines of their own ("**Role:** …") stay on lines of their own:
 * Markdown would otherwise run them together, and read a label above an empty
 * bullet as a big heading. */
export const spaced = (markdown: string) =>
  markdown.replace(/^(\*\*[^*\n]+:\*\*[^\n]*)\n(?=\*\*)/gm, "$1\n\n").replace(/^([^\n]*\S[^\n]*)\n(?=[-=][ \t]*$)/gm, "$1\n\n");
