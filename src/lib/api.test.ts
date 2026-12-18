import { expect, test } from "vitest";
import { withSoil } from "./api";
import type { Seed } from "./types";

test("fills in the soil lists the backend leaves out", () => {
  // What the Rust backend sends for a seed with no context: `soil: {}`.
  const raw = { id: "a", title: "", created: "", updated: "", plot: null, bed: null, markers: [], soil: {}, vines: [], suggested_sprouts: [], tended: null, composted: false, path: "", body: "" } as unknown as Seed;
  const s = withSoil(raw);
  expect(s.soil).toEqual({ event: null, jira: [], confluence: [], people: [] });
  expect(withSoil({ ...raw, soil: { jira: ["PLAT-1"] } } as unknown as Seed).soil.jira).toEqual(["PLAT-1"]);
});
