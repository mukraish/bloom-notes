// Picking a model that's really there. Setup used to say "you're set" with a
// model Ollama didn't have.

import type { Almanac, ModelInfo } from "./types";

const same = (a: string, b: string) => a === b || a.replace(/:latest$/, "") === b.replace(/:latest$/, "");
const billions = (m: ModelInfo) => Number.parseFloat((m.parameters ?? "").replace(/[^\d.]/g, "")) || m.size_gb * 1.6;

/** The installed chat model to start with: the largest up to about 10B, which
 * a 16 GB Mac runs comfortably, or else the smallest there is. */
export function bestInstalled(models: ModelInfo[]): string | null {
  const chat = models.filter((m) => !m.embedding).sort((a, b) => billions(a) - billions(b));
  return ([...chat].reverse().find((m) => billions(m) <= 10.5) ?? chat[0])?.name ?? null;
}

/** Models the settings name that Ollama doesn't have. */
export function missingModels(form: Almanac, models: ModelInfo[]): string[] {
  const wanted = [form.chat_model, ...Object.values(form.models ?? {}), form.embed_model].filter((m): m is string => Boolean(m?.trim()));
  return [...new Set(wanted)].filter((w) => !models.some((m) => same(m.name, w)));
}

/** The model that writes reports or answers, when it's one that gets details
 * wrong often (under about 7B, running locally). Null when it's fine. */
export function weakWriter(a: Almanac | null | undefined, task: "writing" | "ask"): string | null {
  if (!a || (a.provider ?? "ollama") !== "ollama") return null;
  const name = a.models?.[task]?.trim() || a.chat_model;
  const size = /(\d+(?:\.\d+)?)b\b/i.exec(name)?.[1];
  return size && Number(size) < 7 ? name : null;
}
