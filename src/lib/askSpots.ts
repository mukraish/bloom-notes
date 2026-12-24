// Where Tidy's questions are in the note: each question's quote found in the
// text you wrote, so it can be underlined where it is.

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Finds a quote in a line, spacing, case and Markdown marks aside. */
export function findQuote(line: string, quote: string): { start: number; end: number } | null {
  const words = quote
    .replace(/[*_`~]+/g, "")
    .replace(/(^|\s)[@#](?=\w)/g, "$1")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (!words.length) return null;
  const m = new RegExp(words.map(escape).join("[*_`~]*\\s+[*_`~]*"), "i").exec(line);
  return m ? { start: m.index, end: m.index + m[0].length } : null;
}

/** Where, within the quoted words, the word asked about is: the one in
 *  quotes ("they" in Who are "they"?), or else an acronym ("What does GSD mean?"). */
export function askedWord(quoted: string, question: string): { start: number; end: number } | null {
  const asked = /["“]([^"”]+)["”]/.exec(question)?.[1] ?? /\b([A-Z][A-Z0-9]{1,})\b/.exec(question)?.[1];
  if (!asked) return null;
  const w = new RegExp(`\\b${escape(asked)}\\b`, "i").exec(quoted);
  return w ? { start: w.index, end: w.index + w[0].length } : null;
}
