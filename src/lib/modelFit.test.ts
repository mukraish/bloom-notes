import { describe, expect, it } from "vitest";
import { fitModels } from "./modelFit";
import type { Almanac, ModelInfo } from "./types";

const m = (name: string, size_gb: number, extra: Partial<ModelInfo> = {}): ModelInfo => ({ name, size_gb, parameters: "", family: "", embedding: false, thinking: false, loaded: false, ...extra });
const form = (over: Partial<Almanac> = {}) => ({ chat_model: "qwen3.5:9b", embed_model: "nomic-embed-text", models: { quick: "", organize: "", writing: "", ask: "" }, ...over }) as Almanac;

describe("using another computer's Ollama", () => {
  it("keeps models it has", () => {
    const fit = fitModels(form(), [m("qwen3.5:9b", 6), m("nomic-embed-text:latest", 0.3, { embedding: true })]);
    expect(fit.changes).toEqual({});
    expect(fit.notes).toEqual([]);
  });

  it("swaps a missing model for the one that computer runs, and says so", () => {
    const fit = fitModels(form({ models: { quick: "llama3.2:3b", organize: "", writing: "", ask: "" } }), [
      m("gemma3:27b", 17),
      m("qwen4:35b-a3b", 26, { loaded: true }),
      m("nomic-embed-text:latest", 0.3, { embedding: true }),
    ]);
    expect(fit.changes.chat_model).toBe("qwen4:35b-a3b");
    expect(fit.changes.models?.quick).toBe("");
    expect(fit.notes[0]).toContain("doesn't have qwen3.5:9b");
    expect(fit.blocked).toBe(false);
  });

  it("prefers the same family when nothing is loaded, then the biggest", () => {
    expect(fitModels(form(), [m("llama3.2:3b", 2), m("qwen3.5:4b", 3)]).changes.chat_model).toBe("qwen3.5:4b");
    expect(fitModels(form(), [m("llama3.2:3b", 2), m("gemma3:12b", 8)]).changes.chat_model).toBe("gemma3:12b");
  });

  it("warns when nothing there can write, or find related notes", () => {
    const fit = fitModels(form(), [m("nomic-embed-text:latest", 0.3, { embedding: true })]);
    expect(fit.blocked).toBe(true);
    expect(fit.notes[0]).toContain("ollama pull");
    expect(fitModels(form(), [m("qwen3.5:9b", 6)]).notes[0]).toContain("no embedding model");
  });
});
