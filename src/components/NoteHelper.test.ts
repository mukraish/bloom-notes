import { describe, expect, it } from "vitest";
import { looksLikePractice, nudgesFor } from "./NoteHelper";

const long = (s: string) => `${s} ${"word ".repeat(30)}`;

describe("note nudges", () => {
  it("never asks a note for a value or a next action: how you write is yours", () => {
    expect(nudgesFor(long("migrate the token service"), false)).toEqual([]);
  });
  it("asks meeting notes for decisions and action items, the same in every style", () => {
    expect(nudgesFor(long("talked about the roadmap"), true).map((n) => n.id)).toEqual(["decisions", "actions"]);
  });
  it("leaves short notes alone", () => {
    expect(nudgesFor("call dentist", true)).toEqual([]);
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

describe("nudges by kind of note", () => {
  const long = "Talked about the migration and how the team is doing with the new on-call rotation, plus hiring for the platform team and the budget for next year.";
  it("a 1:1 gets talking points, never value or a next action", async () => {
    const { nudgesFor } = await import("./NoteHelper");
    const ids = nudgesFor(long, true, "one-on-one", "Sarah").map((n) => n.id);
    expect(ids[0]).toBe("talking");
    expect(ids).not.toContain("value");
    expect(ids).not.toContain("next");
    expect(ids).not.toContain("actions");
  });
  it("a project isn't asked for a value or a next action either", async () => {
    const { nudgesFor } = await import("./NoteHelper");
    const ids = nudgesFor(long, false, "project").map((n) => n.id);
    expect(ids).not.toContain("value");
    expect(ids).not.toContain("next");
  });
});

describe("a prepared 1:1", () => {
  it("doesn't offer talking points it already has", () => {
    const body = "## Talking points with Dana\n- Thank them for the rollout and ask how the on-call change is landing with the team this week.";
    expect(nudgesFor(body, false, "one-on-one", "Dana").map((n) => n.id)).not.toContain("talking");
  });
});
