import { describe, expect, it } from "vitest";
import { blanksIn, fillTemplate } from "./templateFill";

const T = `**Severity:** SEV? · **Started:** · **Lead:**
**Impact:** who can't do what

**Timeline**
- HH:MM detected by …

**What went well**
-

**Actions now**
- [ ] Post in #data-incidents

## Next steps
- [ ]
`;

describe("template blanks", () => {
  it("finds one-line blanks and empty lists, not lists with text", () => {
    const b = blanksIn(T);
    expect(b.map((x) => `${x.kind}:${x.label}`)).toEqual(["line:Severity", "line:Started", "line:Lead", "line:Impact", "list:What went well", "list:Next steps"]);
    expect(b[0].hint).toBe("SEV?");
  });

  it("puts answers in place and leaves the rest", () => {
    const out = fillTemplate(T, { Lead: "Raj", "What went well": "Fast rollback\nGood comms", "Next steps": "- Fix the alert", Severity: "" });
    expect(out).toContain("**Severity:** SEV? · **Started:** · **Lead:** Raj");
    expect(out).toContain("**What went well**\n- Fast rollback\n- Good comms\n");
    expect(out).toContain("## Next steps\n- [ ] Fix the alert");
    expect(out).toContain("- [ ] Post in #data-incidents");
  });
});
