import { describe, expect, it } from "vitest";
import { CEREMONIES } from "./agile";
import { bestInstalled, missingModels, weakWriter } from "./models";
import { ROLES, firstFor } from "./roles";
import type { Almanac, ModelInfo } from "./types";
import { ranked, score } from "../components/Palette";
import { DEADLINE, resolveDeadline } from "../editor/dates";
import { newPerson } from "../editor/extensions";
import { linkOpen } from "../editor/wikilinks";

describe("finding notes and commands", () => {
  it("finds a word in the middle of a title", () => {
    const notes = ["1:1 with Karen on Offer", "Offsite scrap", "Karen Liu intro"];
    expect(ranked(notes, (n) => n, "karen")).toEqual(["Karen Liu intro", "1:1 with Karen on Offer"]);
    expect(score("Offsite scrap", "karen")).toBeNull();
    expect(ranked(["Go to Today", "Wrap up my day (what you did)"], (n) => n, "wrap")).toEqual(["Wrap up my day (what you did)"]);
  });
});

describe("deadlines in to-dos", () => {
  const sat = new Date(2026, 11, 19);
  const typed = (s: string) => {
    const m = s.match(DEADLINE);
    return m && resolveDeadline(m[1], sat);
  };
  it("reads them in plain words", () => {
    expect(typed("send the doc by Wednesday ")).toBe("2026-12-23");
    expect(typed("send the doc by fri\n")).toBe("2026-12-25");
    expect(typed("sign it due Dec 28 ")).toBe("2026-12-28");
    expect(typed("renew before Jan 15. ")).toBe("2027-01-15");
    expect(typed("renew by 1/15 ")).toBe("2027-01-15");
  });
  it("leaves other words alone", () => {
    expect(typed("stand by sunset ")).toBeNull();
    expect(typed("met on Wednesday ")).toBeNull();
    expect(typed("due Feb 31 ")).toBeNull();
    expect(typed("sort by month ")).toBeNull();
  });
});

describe("adding someone from @", () => {
  it("offers a name, not a sentence or someone known", () => {
    expect(newPerson("karen", [])).toBe("Karen");
    expect(newPerson("Priya Nair", ["Priya Shah"])).toBe("Priya Nair");
    expect(newPerson("priya nair", ["Priya Nair"])).toBeNull();
    expect(newPerson("Priya said that", [])).toBeNull();
    expect(newPerson("k", [])).toBeNull();
  });
});

describe("[[links]]", () => {
  it("stops suggesting once the link is closed", () => {
    expect(linkOpen("[[Q1 plan")).toBe(true);
    expect(linkOpen("[[Q1 plan]] ")).toBe(false);
  });
});

describe("picking a model that's there", () => {
  const m = (name: string, parameters: string, embedding = false) => ({ name, parameters, embedding, size_gb: 4, thinking: false, loaded: false }) as ModelInfo;
  it("says what's missing and offers the best one installed", () => {
    const have = [m("llama3.2:3b", "3.2B"), m("nomic-embed-text:latest", "137M", true), m("qwen3:32b", "32.8B")];
    expect(bestInstalled(have)).toBe("llama3.2:3b");
    expect(bestInstalled([...have, m("qwen3.5:9b", "9.7B")])).toBe("qwen3.5:9b");
    expect(bestInstalled([])).toBeNull();
    const form = { chat_model: "qwen3.5:9b", embed_model: "nomic-embed-text", models: { quick: "", organize: "", writing: "", ask: "" } } as Almanac;
    expect(missingModels(form, have)).toEqual(["qwen3.5:9b"]);
  });
});

describe("roles", () => {
  it("only name meetings that exist, and put them first", () => {
    for (const r of ROLES) for (const k of r.meetings) expect(CEREMONIES.some((c) => c.key === k), `${r.key}: ${k}`).toBe(true);
    const [first, rest] = firstFor(CEREMONIES, (c) => c.key, ["design", "standup"]);
    expect(first.map((c) => c.key)).toEqual(["design", "standup"]);
    expect(first.length + rest.length).toBe(CEREMONIES.length);
  });
});

describe("to-dos from a template", () => {
  it("get real dates from plain words", async () => {
    const { datedTodos } = await import("../editor/dates");
    const sat = new Date(2026, 11, 19);
    expect(datedTodos("- [ ] Review Sam's PR by tomorrow", sat)).toBe("- [ ] Review Sam's PR by [Tomorrow](date:2026-12-20)");
    expect(datedTodos("- [ ] Write the one-pager by Wednesday.", sat)).toBe("- [ ] Write the one-pager by [Wed](date:2026-12-23).");
    expect(datedTodos("- Waiting on Lena by Friday\n- [ ] Standby", sat)).toBe("- Waiting on Lena by Friday\n- [ ] Standby");
  });
});

describe("template labels", () => {
  it("each keep a line of their own", async () => {
    const { spaced } = await import("./templateFill");
    expect(spaced("**Role:** Engineer\n**Start by:** Jan\n\n**Must have**\n- SQL")).toBe("**Role:** Engineer\n\n**Start by:** Jan\n\n**Must have**\n- SQL");
    expect(spaced("**Nice to have**\n- \n\n**Next**\n- [ ] Post it")).toBe("**Nice to have**\n\n- \n\n**Next**\n- [ ] Post it");
  });
});

describe("a note's stand-in title", () => {
  it("is its first sentence, not the paragraph", async () => {
    const { deriveTitle } = await import("../components/Seedbed");
    expect(deriveTitle("Steering meeting for the relaunch. We agreed to pilot in Leeds")).toBe("Steering meeting for the relaunch");
    expect(deriveTitle("- Call with Dr. Lee about v1.2")).toBe("Call with Dr. Lee about v1.2");
    // A tidied note opens with its to-dos; they don't name it.
    expect(deriveTitle("## To-dos\n\n- [ ] Hire for data governance\n\n## Open questions\n- Remote?\n\n## Primary focuses\n- GovCloud")).toBe("Primary focuses");
    expect(deriveTitle("## To-dos\n- [ ] Call Sam")).toBe("To-dos");
  });

  it("warns when a small local model writes reports or answers", () => {
    const form = (chat_model: string, extra = {}) => ({ chat_model, models: { quick: "", organize: "", writing: "", ask: "" }, ...extra }) as unknown as Almanac;
    expect(weakWriter(form("qwen3.5:4b"), "ask")).toBe("qwen3.5:4b");
    expect(weakWriter(form("qwen3.5:9b"), "ask")).toBeNull();
    expect(weakWriter(form("qwen3.5:4b", { provider: "anthropic" }), "ask")).toBeNull();
    expect(weakWriter(form("llama3.2:3b", { models: { quick: "", organize: "", writing: "qwen3.5:9b", ask: "" } }), "writing")).toBeNull();
    expect(weakWriter(form("llama3.2:latest"), "ask")).toBeNull();
  });
});

describe("a note made of dropped files", () => {
  it("is named after its files, not their markdown", async () => {
    const { deriveTitle } = await import("../components/Seedbed");
    expect(deriveTitle("![Screenshot 2026-12-11 at 11.09](attachments/2026-12-23-shot-ab12.png)\n\n[📎 planter-insert-pegged-part3.stl](attachments/2026-12-23-planter-cd34.stl)")).toBe(
      "Screenshot 2026-12-11 at 11.09 and planter-insert-pegged-part3",
    );
    expect(deriveTitle("![board](attachments/x.png)\n\nAmp wiring for the speaker")).toBe("Amp wiring for the speaker");
  });

  it("shows a picture's first sentence, whole", async () => {
    const { glimpse } = await import("../editor/attachments");
    expect(glimpse("Photo of a MAX98357A amp board. It shows a blue board.")).toBe("Photo of a MAX98357A amp board.");
    expect(glimpse("a ".repeat(80)).endsWith("…")).toBe(true);
  });
});
