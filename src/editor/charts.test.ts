import { describe, expect, it } from "vitest";
import { parseChart, renderChart } from "./charts";

describe("chart blocks", () => {
  it("reads rows, flags and titles", () => {
    const c = parseChart("stats At a glance\nNotes: 14\nOverdue: 2 !\nAt 10:30: 1")!;
    expect(c.kind).toBe("stats");
    expect(c.title).toBe("At a glance");
    expect(c.rows[1]).toMatchObject({ label: "Overdue", n: 2, flag: true });
    expect(c.rows[2].label).toBe("At 10:30");
  });

  it("reads tables and escapes what it draws", () => {
    const c = parseChart("table Open\nTo-do | From | Due\n<b>x</b> | 1:1 | 2026-01-01 !")!;
    expect(c.head).toEqual(["To-do", "From", "Due"]);
    expect(c.cells[0][2]).toEqual({ text: "2026-01-01", flag: true });
    const html = renderChart("table Open\nA | B\n<img src=x onerror=alert(1)> | y");
    expect(html).not.toContain("<img");
    expect(html).toContain("&lt;img");
  });

  it("says so when the kind is missing", () => {
    expect(renderChart("Shipping: 3")).toContain("chart-error");
  });
});

import { repairFlowchart } from "./attachments";
describe("flowcharts", () => {
  it("draws a bare list of steps as a chain", () => {
    const fixed = repairFlowchart("flowchart TD\n    On-Call Process\n    Paged 6 times last week\n    Q: Can we auto-restart cache?");
    expect(fixed).toContain('n0["On-Call Process"]');
    expect(fixed).toContain("n0 --> n1");
    expect(fixed).toContain("n1 --> n2");
  });
  it("leaves a real flowchart alone", () => {
    const ok = "flowchart TD\n  A[Idea] --> B{Worth it?}";
    expect(repairFlowchart(ok)).toBe(ok);
  });
});
