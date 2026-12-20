import { describe, expect, it } from "vitest";
import { composeWrapup } from "./wrapup";
import type { DayReview } from "./types";

const review: DayReview = {
  day: "2026-12-18",
  tomorrow: "2026-12-19",
  notes: [
    { id: "a", title: "Cutover plan", new: true, created: "", updated: "", markers: [], snippet: "", open_sprouts: 0 },
    { id: "b", title: "Old note", new: false, created: "", updated: "", markers: [], snippet: "", open_sprouts: 0 },
  ],
  meetings: [{ event: { id: "m1", title: "Standup", start: "2026-12-18T09:00:00Z", end: "2026-12-18T09:15:00Z", attendees: [], is_one_on_one: false }, seed_id: null }],
  bloomed: [{ seed_id: "a", seed_title: "Cutover plan", line: 2, text: "Book the window", done: true }],
  due: [],
  suggested: [],
};

describe("composeWrapup", () => {
  it("writes what you did, what you added, and tomorrow's focus", () => {
    const md = composeWrapup(review, { context: { a: "agreed on Jan 9\nwith Ana" }, skip: ["b"], missed: "Called the vendor", focus: ["Send the runbook", " "] });
    expect(md).toContain("## Worked on\n- 🌱 [[Cutover plan]]: agreed on Jan 9 with Ana");
    expect(md).not.toContain("Old note");
    expect(md).toMatch(/- Standup \(.+\): no notes taken/);
    expect(md).toContain("- ✓ Book the window · [[Cutover plan]]");
    expect(md).toContain("## Also today\n- Called the vendor");
    expect(md).toContain("## Focus for tomorrow\n- [ ] Send the runbook [");
    expect(md).toContain("(date:2026-12-19)");
    expect(md.match(/- \[ \]/g)).toHaveLength(1);
  });
});

describe("plainSprout", () => {
  it("reads people by name and drops the date chip", async () => {
    const { plainSprout, focusText } = await import("./wrapup");
    expect(plainSprout("Sketch it with [@Elena Vasquez](person:elena-vasquez) [Dec 22](date:2026-12-22)")).toBe("Sketch it with @Elena Vasquez");
    expect(focusText("Order gifts [Dec 22](date:2026-12-22)")).toBe("Order gifts");
    expect(focusText("Renew passport due [Dec 1](date:2026-12-01)")).toBe("Renew passport");
  });
});
