import { describe, expect, it } from "vitest";
import { ceremonyFor } from "./agile";
import { groups, outcomeMarkdown, total } from "./listen";
import type { ListenItem, ListenOutcome } from "./types";

const item = (id: number, kind: ListenItem["kind"], text: string, who = "", due: string | null = null): ListenItem => ({ id, kind, text, who, due, state: "new" });
const o: ListenOutcome = {
  id: 1, seed_id: "a", title: "Staff", at: "", minutes: 32, told_apart: true, summary: "Deploys pause over the holidays.",
  items: [item(1, "todo", "Send Dana the forecast", "me", "2026-12-21"), item(2, "todo", "Resize the warehouse", "Raj"), item(3, "todo", "Check the renewal"), item(4, "decision", "Freeze deploys")],
};

describe("meeting outcomes", () => {
  it("tells mine from others' and adds them up", () => {
    expect(groups(o).map((g) => g.title)).toEqual(["You agreed to", "Others agreed to", "Someone else agreed to", "Decided"]);
    expect(total(o)).toBe("In all: 3 to-dos (1 yours, 2 others'), 1 decision · 32 min");
    expect(total({ items: [], minutes: 5 })).toBe("Nothing to note · 5 min");
  });
  it("keeps what an update meeting shared, first", () => {
    const update = { ...o, items: [item(5, "point", "Churn fell to 2% in November"), item(6, "point", "Hiring pauses until March"), ...o.items] };
    expect(groups(update)[0]).toMatchObject({ title: "Key points" });
    expect(total(update)).toMatch(/^In all: 2 key points, 3 to-dos/);
    const md = outcomeMarkdown(update, update.items.slice(0, 2));
    expect(md).toContain("Deploys pause over the holidays.");
    expect(md).toContain("**Key points**");
    expect(outcomeMarkdown(update, [], true)).toContain("Deploys pause");
  });
  it("writes only what you chose", () => {
    const md = outcomeMarkdown(o, o.items.slice(0, 2));
    expect(md).toContain("- [ ] Send Dana the forecast [");
    expect(md).toContain("- [ ] @Raj Resize the warehouse");
    expect(md).not.toContain("Freeze");
  });
  it("knows a team meeting by its title", () => {
    expect(ceremonyFor("Platform stand-up · Dec 18")?.key).toBe("standup");
    expect(ceremonyFor("Q4 Retro")?.key).toBe("retro");
    expect(ceremonyFor("Snowflake cost plan")).toBeUndefined();
  });
});
