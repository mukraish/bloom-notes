import { describe, expect, it } from "vitest";
import { changedLines, diffWords } from "./diff";

describe("what Tidy changed", () => {
  it("marks the words that changed", () => {
    const d = diffWords("we shoud ship it tomorow", "we should ship it tomorrow");
    expect(d.filter((p) => p.op === "drop").map((p) => p.text.trim())).toEqual(["shoud", "tomorow"]);
    expect(d.filter((p) => p.op === "add").map((p) => p.text.trim())).toEqual(["should", "tomorrow"]);
    expect(d.filter((p) => p.op !== "drop").map((p) => p.text).join("")).toBe("we should ship it tomorrow");
  });
  it("lists only the lines that changed", () => {
    expect(changedLines("one\ntwo teh\nthree", "one\ntwo the\nthree").map((c) => c.line)).toEqual([1]);
  });
});
