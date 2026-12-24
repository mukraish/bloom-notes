// When Bloom points at an Ollama (this Mac's or another computer's), the
// models it's set to use must be ones that Ollama has. Any it doesn't have
// are swapped for ones it does, and you're told; if it has nothing that can
// do the job, you're told that instead.

import type { Almanac, ModelInfo } from "./types";

/** "qwen3.5:9b" and "qwen3.5:9b:latest"-style names are the same model. */
export const sameModel = (a: string, b: string) => a === b || a.replace(/:latest$/, "") === b.replace(/:latest$/, "");

const family = (name: string) => name.split(":")[0].toLowerCase();

/** The best of `list` to stand in for `wanted`: one already loaded (what that computer runs), then the same family, then the biggest. */
function standIn(wanted: string, list: ModelInfo[]): ModelInfo | undefined {
  const bySize = [...list].sort((a, b) => b.size_gb - a.size_gb);
  return bySize.find((m) => m.loaded) ?? bySize.find((m) => family(m.name) === family(wanted)) ?? bySize[0];
}

export type Fit = {
  /** Settings to change so every model named is one this Ollama has. */
  changes: Partial<Almanac>;
  /** What changed, in words, or what's missing. */
  notes: string[];
  /** Nothing here can write: Bloom's AI won't work with this Ollama as it is. */
  blocked: boolean;
};

export function fitModels(form: Almanac, models: ModelInfo[]): Fit {
  const chat = models.filter((m) => !m.embedding);
  const embed = models.filter((m) => m.embedding);
  const has = (list: ModelInfo[], name: string) => list.some((m) => sameModel(m.name, name));
  const changes: Partial<Almanac> = {};
  const notes: string[] = [];
  let blocked = false;

  if (!chat.length) {
    blocked = true;
    notes.push("This Ollama has no model that can write, so Tidy, Ask and the Gardener won't work with it yet. On that computer, run: ollama pull qwen3.5:9b");
  } else if (!has(chat, form.chat_model)) {
    const pick = standIn(form.chat_model, chat)!;
    changes.chat_model = pick.name;
    notes.push(`${form.chat_model ? `It doesn't have ${form.chat_model}, so` : "So"} Bloom will use ${pick.name}, which it does have. You can pick another below.`);
  }

  if (chat.length && form.models) {
    const tasks = { ...form.models };
    let cleared = false;
    for (const k of Object.keys(tasks) as (keyof typeof tasks)[]) {
      if (tasks[k] && !has(chat, tasks[k])) {
        tasks[k] = "";
        cleared = true;
      }
    }
    if (cleared) {
      changes.models = tasks;
      notes.push("Tasks set to models it doesn't have now use the default model.");
    }
  }

  if (!embed.length) {
    notes.push("It has no embedding model, so related notes won't be found. On that computer, run: ollama pull nomic-embed-text");
  } else if (!has(embed, form.embed_model)) {
    const pick = embed.find((m) => family(m.name) === "nomic-embed-text") ?? embed[0];
    changes.embed_model = pick.name;
    notes.push(`For related notes it will use ${pick.name}.`);
  }
  return { changes, notes, blocked };
}
