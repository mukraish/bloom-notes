// Which model does what: a default, then one per kind of task, picked from
// the models installed in Ollama, each with a speed test.

import { useEffect, useState } from "react";
import { api } from "../lib/api";
import type { Almanac, ModelInfo, SpeedTest, TaskModels } from "../lib/types";

const TASKS: { key: keyof TaskModels; label: string; hint: string }[] = [
  { key: "quick", label: "⚡ Quick jobs", hint: "Sorting each note as you write, plant labels, scratchpad suggestions. Runs often in the background: pick something fast." },
  { key: "organize", label: "🧭 Organize", hint: "Reorganizing the whole garden: one call per note, so speed adds up." },
  { key: "writing", label: "✍️ Writing", hint: "Reports, summaries, harvests and note tools. A bigger model writes better." },
  { key: "ask", label: "🌿 Ask the Gardener", hint: "Answering your questions from your notes, with sources." },
];

const describe = (m: ModelInfo) =>
  [m.name, m.parameters, `${m.size_gb} GB`, m.thinking ? "reasoning" : "", m.loaded ? "loaded" : ""].filter(Boolean).join(" · ");

/** Matches "nomic-embed-text" to "nomic-embed-text:latest". */
const same = (a: string, b: string) => a === b || a.replace(/:latest$/, "") === b.replace(/:latest$/, "");

export function ModelSettings({ form, set }: { form: Almanac; set: <K extends keyof Almanac>(k: K, v: Almanac[K]) => void }) {
  const [models, setModels] = useState<ModelInfo[] | null>(null);
  const [error, setError] = useState("");
  const [tests, setTests] = useState<Record<string, SpeedTest | "testing" | string>>({});

  const load = () => {
    setError("");
    api
      .ollamaModels(form.ollama_url)
      .then(setModels)
      .catch((e) => {
        setModels(null);
        setError(String(e));
      });
  };
  useEffect(load, [form.ollama_url]); // eslint-disable-line react-hooks/exhaustive-deps

  const test = async (name: string) => {
    if (!name) return;
    setTests((t) => ({ ...t, [name]: "testing" }));
    try {
      const r = await api.testModel(name);
      setTests((t) => ({ ...t, [name]: r }));
    } catch (e) {
      setTests((t) => ({ ...t, [name]: String(e) }));
    }
  };

  const chat = (models ?? []).filter((m) => !m.embedding);
  const embed = (models ?? []).filter((m) => m.embedding);
  const tasks = form.models ?? { quick: "", organize: "", writing: "", ask: "" };

  /** A model dropdown; falls back to typing a name when Ollama can't be reached. */
  const picker = (value: string, onChange: (v: string) => void, list: ModelInfo[], fallback?: string) => {
    if (!models) return <input value={value} placeholder={fallback ?? "model name"} onChange={(e) => onChange(e.target.value)} />;
    const known = !value || list.some((m) => same(m.name, value));
    return (
      <select value={known ? (list.find((m) => same(m.name, value))?.name ?? value) : value} onChange={(e) => onChange(e.target.value)}>
        {fallback !== undefined && <option value="">Same as default ({fallback || "none"})</option>}
        {!known && <option value={value}>{value} · not installed</option>}
        {list.map((m) => (
          <option key={m.name} value={m.name}>
            {describe(m)}
          </option>
        ))}
      </select>
    );
  };

  const result = (name: string) => {
    const t = tests[name];
    if (!t) return null;
    if (t === "testing") return <span className="muted small-text">timing…</span>;
    if (typeof t === "string") return <span className="warn small-text">{t}</span>;
    const speed = t.seconds - t.load_seconds;
    return (
      <span className={`small-text ${speed < 4 ? "ok" : speed < 15 ? "" : "warn"}`} title={t.answer ? `It answered “${t.answer}”` : undefined}>
        {speed.toFixed(1)}s{t.load_seconds > 1 ? ` (+${t.load_seconds.toFixed(0)}s to load)` : ""}
      </span>
    );
  };

  const row = (label: string, hint: string, control: React.ReactNode, testName: string) => (
    <div className="model-row">
      <div className="model-row-head">
        <strong>{label}</strong>
        <small className="muted">{hint}</small>
      </div>
      <div className="model-row-pick">
        {control}
        <button className="ghost small" disabled={!testName || !models} onClick={() => test(testName)} title="Time a small job with this model">
          ⏱ Test
        </button>
        {result(testName)}
      </div>
    </div>
  );

  return (
    <div className="model-settings">
      <div className="chart-head">
        <span className={`status-line ${models ? "ok" : "warn"}`}>
          {models ? `● ${chat.length} chat and ${embed.length} embedding models in Ollama` : error ? `● Can't list models: ${error}` : "Checking Ollama…"}
        </span>
        <button className="ghost small" onClick={load}>
          ↻ Refresh
        </button>
      </div>
      {row("Default model", "Used for every task without its own model below.", picker(form.chat_model, (v) => set("chat_model", v), chat), form.chat_model)}
      {TASKS.map((t) =>
        row(
          t.label,
          t.hint,
          picker(tasks[t.key], (v) => set("models", { ...tasks, [t.key]: v }), chat, form.chat_model),
          tasks[t.key] || form.chat_model,
        ),
      )}
      {row("🔗 Embeddings", "Finds related notes (the roots between plants). Must be an embedding model.", picker(form.embed_model, (v) => set("embed_model", v), embed.length ? embed : (models ?? [])), "")}
      <p className="muted small-text">
        Reasoning models (like Qwen 3.5) run with their thinking turned off, which makes them many times faster. New models: run{" "}
        <code>ollama pull &lt;name&gt;</code>, then ↻ Refresh. Models stay loaded 30 minutes after use; two large ones at once can crowd memory.
      </p>
    </div>
  );
}
