// Word-level differences between two versions of a line, for reviewing a
// Tidy before accepting it.

export interface Piece {
  op: "same" | "add" | "drop";
  text: string;
}

/** Words and the spaces between them, so joining the pieces gives the text back. */
const tokens = (s: string) => s.match(/\s+|[^\s]+/g) ?? [];

export function diffWords(before: string, after: string): Piece[] {
  const a = tokens(before);
  const b = tokens(after);
  // Longest common subsequence, then walk it.
  const n = a.length;
  const m = b.length;
  const L: number[][] = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i][j] = a[i] === b[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  const out: Piece[] = [];
  const push = (op: Piece["op"], text: string) => {
    const last = out[out.length - 1];
    if (last && last.op === op) last.text += text;
    else out.push({ op, text });
  };
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) (push("same", a[i]), i++, j++);
    else if (L[i + 1][j] >= L[i][j + 1]) push("drop", a[i++]);
    else push("add", b[j++]);
  }
  while (i < n) push("drop", a[i++]);
  while (j < m) push("add", b[j++]);
  return out;
}

/** The lines Tidy changed, each with its word differences. */
export function changedLines(before: string, after: string): { line: number; pieces: Piece[] }[] {
  const a = before.split("\n");
  const b = after.split("\n");
  const out: { line: number; pieces: Piece[] }[] = [];
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    if ((a[i] ?? "") !== (b[i] ?? "")) out.push({ line: i, pieces: diffWords(a[i] ?? "", b[i] ?? "") });
  }
  return out;
}
