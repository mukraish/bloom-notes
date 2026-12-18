import { describe, expect, it } from "vitest";
import rust from "../../src-tauri/src/lib.rs?raw";
import { GUIDE, searchGuide } from "./guide";

describe("Field Guide", () => {
  it("finds topics by the words people use", () => {
    expect(searchGuide("what is a bed")[0].id).toBe("beds");
    expect(searchGuide("cutting")[0].id).toBe("cuttings");
    expect(searchGuide("archive")[0].id).toBe("rest");
    expect(searchGuide("zzzz")).toHaveLength(0);
  });

  it("links only to topics that exist", () => {
    const ids = new Set(GUIDE.map((t) => t.id));
    for (const t of GUIDE) for (const m of t.body.matchAll(/\]\(#([\w-]+)\)/g)) expect(ids, `${t.id} → ${m[1]}`).toContain(m[1]);
  });

  it("has every topic in the Help menu", () => {
    for (const t of GUIDE) expect(rust, t.id).toContain(`("${t.id}", `);
  });
});
