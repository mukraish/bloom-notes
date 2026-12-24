import { describe, expect, it } from "vitest";
import { askedWord, findQuote } from "./askSpots";

const notes = "Closing Czech office, but might open a new one.  Can they work from home?\n\nWhat they sell\n - CoreLMS\n\nGSD is a very common term here";

describe("where the questions are", () => {
  it("finds each quote on its line, spacing and case aside, and the word asked about", () => {
    const line = notes.split("\n")[0];
    const at = findQuote(line, "closing Czech office, but might open a new one. Can they work from home?")!;
    expect(line.slice(at.start, at.end)).toMatch(/^Closing.*home\?$/);
    const w = askedWord(line.slice(at.start, at.end), 'Who are "they"?')!;
    expect(line.slice(at.start + w.start, at.start + w.end)).toBe("they");
    // An acronym asked about, and words that aren't there.
    const gsd = notes.split("\n")[5];
    expect(gsd.slice(askedWord(gsd, "What does GSD mean?")!.start, askedWord(gsd, "What does GSD mean?")!.end)).toBe("GSD");
    expect(findQuote(notes, "Something said differently")).toBeNull();
  });

  it("finds a quote in the note as shown, whatever Markdown marks or chips it was written with", () => {
    // The note as the editor shows it has no ** or @; the Markdown it was asked about does.
    expect(findQuote("Matt is responsible for Data Science", "**@Matt** is responsible")).toEqual({ start: 0, end: 19 });
    expect(findQuote("**Matt** is responsible", "Matt is responsible")).toEqual({ start: 2, end: 23 });
    expect(findQuote("nothing here", "Matt is")).toBeNull();
  });
});
