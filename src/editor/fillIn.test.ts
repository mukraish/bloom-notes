import { describe, expect, it } from "vitest";
import { applyAnswers, type Answer } from "./fillIn";

const a = (field: string, label: string, kind: string, value: string): Answer => ({ field, label, kind, value });

describe("filling in what's missing", () => {
  it("puts answers at the top, owner and due first, with chips", () => {
    const out = applyAnswers("Plan the cutover.\n\n- [ ] Write the runbook", [
      a("risks", "Risks", "text", "Data loss"),
      a("next_step", "Next step", "todo", "Book the window"),
      a("owner", "Owner", "person", "Tom Becker"),
      a("due", "Due", "date", "2026-12-19"),
    ]);
    expect(out.split("\n").slice(0, 6)).toEqual([
      "**Owner:** [@Tom Becker](person:Tom%20Becker)  ",
      "**Due:** [Dec 19, 2026](date:2026-12-19)  ",
      "**Risks:** Data loss",
      "",
      "- [ ] Book the window by [Dec 19, 2026](date:2026-12-19)",
      "",
    ]);
    expect(out).toContain("Plan the cutover.");
  });

  it("goes under a leading heading and updates lines already there", () => {
    const out = applyAnswers("# Cutover\n\n**Owner:** someone\n\nBody", [a("owner", "Owner", "person", "Ana, Tom"), a("success", "Success measure", "text", "No downtime")]);
    expect(out).toBe("# Cutover\n\n**Success measure:** No downtime\n\n**Owner:** [@Ana](person:Ana), [@Tom](person:Tom)\n\nBody");
  });

  it("skips blank answers", () => {
    expect(applyAnswers("Body", [a("risks", "Risks", "text", "  ")])).toBe("Body");
  });
});
