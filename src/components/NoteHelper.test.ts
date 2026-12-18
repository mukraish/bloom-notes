import { describe, expect, it } from "vitest";
import { looksLikePractice, nudgesFor } from "./NoteHelper";

const long = (s: string) => `${s} ${"word ".repeat(30)}`;

describe("note nudges", () => {
  it("asks GFD notes for the value and a next action", () => {
    expect(nudgesFor(long("migrate the token service"), "gfd", false).map((n) => n.id)).toEqual(["value", "next"]);
    expect(nudgesFor(long("**Value:** saves on-call 4h/wk\n- [ ] draft plan"), "gfd", false)).toEqual([]);
  });
  it("asks meeting notes for decisions and action items, whatever the strategy", () => {
    expect(nudgesFor(long("talked about the roadmap"), "topics", true).map((n) => n.id)).toEqual(["decisions", "actions"]);
  });
  it("leaves short notes alone", () => {
    expect(nudgesFor("call dentist", "gfd", true)).toEqual([]);
  });
});

describe("practice notes", () => {
  it("spots tips and principles", () => {
    const comms = "Communication\n - 1. Have A Strong Opening. Tell the audience what they'll be able to do by the end.\n - 2. Say it 3 times - Make your main point three times.\n - 3. Use Props - Give people something to watch.\n - 4. Inspire the audience you have.";
    expect(looksLikePractice(comms, false)).toBe(true);
    expect(looksLikePractice(comms, true)).toBe(false);
    expect(looksLikePractice("- [ ] send doc\n- [ ] book room\n- [ ] ping sam", false)).toBe(false);
  });
});
