import { describe, expect, it } from "vitest";
import { remember } from "./recent";

describe("recent searches", () => {
  it("puts the newest first and keeps each search once", () => {
    let list: string[] = [];
    for (const q of ["cutover", "@sam", "  Cutover ", "budget"]) list = remember(list, q);
    expect(list).toEqual(["budget", "Cutover", "@sam"]);
  });
  it("ignores blanks and keeps only the most recent few", () => {
    expect(remember(["a"], "   ")).toEqual(["a"]);
    expect(remember(["a", "b", "c"], "d", 3)).toEqual(["d", "a", "b"]);
  });
});
