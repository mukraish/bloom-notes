import { describe, expect, it } from "vitest";
import { MINUTES_SAVED, rangeLabel, recap } from "./recap";
import type { RecapData, RecapSeed } from "./types";

const seed = (created: string, more: Partial<RecapSeed> = {}): RecapSeed => ({
  created,
  title: "Note",
  bed: "mig",
  words: 100,
  chars: 500,
  sprouts: 1,
  people: [],
  jira: 0,
  confluence: 0,
  dates: 0,
  links: 0,
  note_links: 0,
  images: 0,
  diagrams: 0,
  charts: 0,
  meeting: false,
  tags: [],
  named_by_gardener: false,
  related_found: 0,
  sprouts_suggested: 0,
  composted: false,
  harvest: false,
  practice: false,
  ...more,
});

const data: RecapData = {
  seeds: [
    seed("2026-11-01T09", { people: ["Ana"], named_by_gardener: true, jira: 2 }),
    seed("2026-11-02T09", { people: ["Ana", "Tom"], meeting: true }),
    seed("2026-11-03T15", { words: 900, title: "Big plan" }),
    seed("2026-12-10T09", { related_found: 3 }),
    seed("2026-12-11T10", { harvest: true }),
  ],
  blooms: ["2026-11-05", "2026-12-01"],
  open_sprouts: 2,
  activity: [{ day: "2026-12-10", visits: 4, searches: 1, active_mins: 30 }],
  work: [{ day: "2026-12-10", kind: "answer", amount: 2 }],
  summaries: [],
  connections: [{ name: "Jira", connected: true, hint: "" }],
  gardener: "Ollama",
};
const now = new Date(2026, 11, 18, 12);

describe("recap", () => {
  it("adds up all time", () => {
    const r = recap(data, [], now);
    expect([r.seeds, r.words, r.bloomed, r.people, r.harvests, r.streak, r.meetings]).toEqual([4, 1200, 2, 2, 1, 3, 1]);
    expect(r.days).toBe(48);
    expect(r.topPeople[0]).toEqual({ name: "Ana", notes: 2 });
    expect(r.longest).toEqual({ title: "Big plan", words: 900 });
    expect(r.peakHour).toBe(9);
    const answer = r.work.find((w) => w.key === "answer")!;
    expect(answer.minutes).toBe(2 * MINUTES_SAVED.answer);
    expect(r.connections[0].usage).toContain("2 issue links");
    expect(r.months).toHaveLength(12);
    expect(r.months[11]).toMatchObject({ key: "2026-12", seeds: 1, bloomed: 1 });
  });

  it("narrows to the picked months", () => {
    const r = recap(data, ["2026-12"], now);
    expect([r.seeds, r.bloomed, r.minutesInBloom, r.harvests]).toEqual([1, 1, 30, 1]);
    expect(r.work.map((w) => w.key).sort()).toEqual(["answer", "harvest", "related"]);
    expect(r.range).toBe(rangeLabel(["2026-12"]));
  });

  it("names ranges", () => {
    expect(rangeLabel([])).toBe("All time");
    expect(rangeLabel(["2026-12", "2026-11"])).toMatch(/Nov.*–.*Dec.*2026/);
    expect(rangeLabel(["2026-10", "2026-12"])).toMatch(/Oct, Dec 2026/);
  });
});
