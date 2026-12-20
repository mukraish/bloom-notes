import { describe, expect, it } from "vitest";
import { asTodos, consequences, hints, merge, split, type Piece } from "./scratch";

const piece = (over: Partial<Piece>): Piece => ({
  chunk: "",
  formatted: "",
  action: "new",
  seed_id: null,
  seed_title: null,
  title: "",
  plot: null,
  bed: null,
  bed_title: null,
  new_bed: false,
  reason: "",
  candidates: [],
  parts: [],
  include: true,
  editing: false,
  ...over,
});

describe("scratchpad pieces", () => {
  it("splits by line, keeping indented children with their parent", () => {
    const p = piece({ chunk: "idea: demo day fridays\ntodo: ping lena\n  - re start date\nq: who owns cutover?" });
    const parts = split(p);
    expect(parts.map((x) => x.chunk)).toEqual(["idea: demo day fridays", "todo: ping lena\n  - re start date", "q: who owns cutover?"]);
    expect(parts[0].title).toBe("idea: demo day fridays");
    // Merging back takes every part off the pad.
    expect(merge(parts[0], parts[1]).parts).toEqual(["idea: demo day fridays", "todo: ping lena\n  - re start date"]);
  });

  it("turns lines into to-dos", () => {
    expect(asTodos("- ping lena\nsend the doc\n## Heading")).toBe("- [ ] ping lena\n- [ ] send the doc");
  });

  it("says plainly what planting will do", () => {
    const tree = { plots: [{ slug: "projects", title: "Projects", beds: [] }], seedbed: [] } as never;
    const out = consequences(
      piece({ formatted: "- [ ] ask [@Sam Lee](person:sam@x.com) re #migration 🌵", title: "Cutover", plot: "projects", bed: "migration", bed_title: "Migration", new_bed: true }),
      tree,
    );
    expect(out).toEqual([
      "Starts a new topic, Projects / Migration.",
      "Creates a new note “Cutover” in Projects / Migration.",
      "1 open to-do shows in To-dos.",
      "Links it to @Sam Lee on the People page.",
      "Tags #migration.",
      "Shows up under Friction.",
      "Takes this piece off the scratchpad.",
    ]);
    expect(consequences(piece({ action: "append", seed_id: "1", seed_title: "Token svc", formatted: "a\nb" }), null, new Date(2026, 11, 17))[0]).toMatch(
      /^Adds 2 lines to the end of “Token svc”/,
    );
  });

  it("suggests merging, splitting and to-dos", () => {
    const pieces = [
      piece({ action: "append", seed_id: "1", seed_title: "Hiring", chunk: "lena can start jan" }),
      piece({ action: "append", seed_id: "1", seed_title: "Hiring", chunk: "offer approved" }),
      piece({ chunk: "idea: demo day\ntodo: book room", title: "Mixed" }),
      piece({ chunk: "ping jordan\nsend the doc\nemail finance", title: "Errands" }),
    ];
    expect(hints(pieces).map((h) => [h.kind, h.pieces])).toEqual([
      ["merge", [0, 1]],
      ["split", [2]],
      ["todos", [3]],
    ]);
  });
});
