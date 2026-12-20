import { describe, expect, it } from "vitest";
import { amount, detect, pieces, plain, sum, work } from "./chart";

const answer = 'About $600 a year.\n\n```chart\n{"title":"Birthday lunches","unit":"$","estimate":true,"total":true,"items":[["Apr",100],["Sep","$100"],["Dec",200]]}\n```\n\n- Assumes $50 each.';

describe("charts in answers", () => {
  it("splits text and charts, and adds up by itself", () => {
    const p = pieces(answer);
    expect(p.map((x) => Object.keys(x)[0])).toEqual(["text", "chart", "text"]);
    const c = (p[1] as { chart: import("./chart").Chart }).chart;
    expect(c.items).toEqual([["Apr", 100], ["Sep", 100], ["Dec", 200]]);
    expect(sum(c)).toBe(400);
    expect(c.estimate).toBe(true);
  });
  it("keeps a broken chart from breaking the answer", () => {
    expect(pieces("Here.\n```chart\n{nope\n```").map((x) => Object.keys(x)[0])).toEqual(["text", "broken"]);
  });
  it("does the sums itself", () => {
    expect(work("5 × $30")).toBe(150);
    expect(work("2*50 + 20")).toBe(120);
    expect(work("$1,200")).toBe(1200);
    expect(work("(3 + 2) x 40 / 2")).toBe(100);
    expect(work("about 30")).toBeNull();
    const c = (pieces('```chart\n{"unit":"$","items":[["Mar","5 × $30"],["Apr",0]]}\n```')[0] as { chart: import("./chart").Chart }).chart;
    expect(c.items).toEqual([["Mar", 150], ["Apr", 0]]);
    expect(c.working).toEqual(["5 × $30", null]);
  });
  it("finds numbers worth drawing in plain answers", () => {
    const costs = detect("No costs in the notes [1].\n\nGenerally: at $30 each:\n*   March: 5 × $30 = $150 (Dana)\n*   May: 5 × $30 = $150 (Tom)\n*   **July**: 5 × $30 = $150\n*   October: $150", "Cost by month")!;
    expect(costs.items).toEqual([["March", 150], ["May", 150], ["July", 150], ["October", 150]]);
    expect([costs.unit, costs.estimate, costs.time, costs.total, sum(costs)]).toEqual(["$", true, true, true, 600]);
    expect(costs.working[0]).toBe("5 × $30");
    const q = detect("By quarter [1]:\n\n*   **Q1 (Jan–Mar):** 1 birthday (Dana).\n*   **Q2 (Apr–Jun):** 1 birthday (Tom).\n*   **Q3 (Jul–Sep):** 1 birthday.\n*   **Q4 (Oct–Dec):** 2 birthdays.")!;
    expect(q.items).toEqual([["Q1", 1], ["Q2", 1], ["Q3", 1], ["Q4", 2]]);
    expect([q.unit, q.estimate]).toEqual(["", false]);
    const share = detect("- Infra: 40%\n- Data: 35%\n- Apps — 25%")!;
    expect([share.unit, share.total, share.time]).toEqual(["%", false, false]);
  });
  it("leaves answers alone that aren't numbers to compare", () => {
    expect(detect("- Decision: Stay on 3.6 until Q2 [1]\n- Deadline: Friday, Dec 25 [1]")).toBeNull();
    expect(detect("- Tom: 2\n- Dana: 3")).toBeNull();
    expect(detect("- Budget: $500\n- Team: 5 people\n- Rooms: 3")).toBeNull();
    expect(detect('Here.\n```chart\n{"items":[["a",1]]}\n```\n- a: 1\n- b: 2\n- c: 3')).toBeNull();
  });
  it("writes amounts and tables", () => {
    expect(amount(1200, "$")).toBe("$1,200");
    expect(amount(3, "hrs")).toBe("3 hrs");
    const t = plain(answer);
    expect(t).toContain("| Dec | $200 |");
    expect(t).toContain("**Total** | **$400**");
    expect(t).not.toContain("```");
  });
});
