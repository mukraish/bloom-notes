// Which AI the Gardener uses: Ollama on this computer (a model per kind of
// task, each with a speed test), or an online one (Claude, ChatGPT, or any
// OpenAI-style server) with its API key in the Keychain.

import { fitModels, sameModel } from "../lib/modelFit";
import { useEffect, useState } from "react";
import { api } from "../lib/api";
import { ollamaAddress, onThisMac, THIS_MAC } from "../lib/ollamaAddress";
import type { Almanac, CloudModel, CloudModels, CloudSettings, ModelInfo, OllamaFound, Provider, SpeedTest, TaskModels } from "../lib/types";

const PROVIDERS: { key: Provider; label: string }[] = [
  { key: "ollama", label: "🖥 Ollama" },
  { key: "anthropic", label: "Claude" },
  { key: "openai", label: "ChatGPT" },
  { key: "compatible", label: "Other" },
];

const COMPANY: Record<string, string> = { anthropic: "Anthropic", openai: "OpenAI" };

/** Servers that speak OpenAI's API, one click to fill in. */
const PRESETS = [
  { label: "LM Studio", url: "http://localhost:1234/v1" },
  { label: "OpenRouter", url: "https://openrouter.ai/api/v1" },
  { label: "Gemini", url: "https://generativelanguage.googleapis.com/v1beta/openai" },
];

const DEFAULT_CLOUD: CloudSettings = {
  anthropic: { model: "claude-opus-5-5", quick: "" },
  openai: { model: "", quick: "" },
  compatible: { model: "", quick: "" },
  compatible_url: "",
};

const TASKS: { key: keyof TaskModels; label: string; hint: string }[] = [
  { key: "quick", label: "⚡ Quick jobs", hint: "Sorting each note as you write, plant labels, where a note's pieces go. Runs often in the background: pick something fast." },
  { key: "organize", label: "🧭 Organize", hint: "Reorganizing the whole garden: one call per note, so speed adds up." },
  { key: "writing", label: "✍️ Writing", hint: "Reports, summaries and note tools. A bigger model writes better." },
  { key: "ask", label: "🌿 Ask the Gardener", hint: "Answering your questions from your notes, with sources." },
];

const describe = (m: ModelInfo) =>
  [m.name, m.parameters, `${m.size_gb} GB`, m.thinking ? "reasoning" : "", m.loaded ? "loaded" : ""].filter(Boolean).join(" · ");

/** Matches "nomic-embed-text" to "nomic-embed-text:latest". */
const same = sameModel;

type Props = {
  form: Almanac;
  set: <K extends keyof Almanac>(k: K, v: Almanac[K]) => void;
  /** Keys typed but not saved yet, by secret name. */
  secrets: Record<string, string>;
  setSecret: (name: string, value: string) => void;
};

export function ModelSettings(props: Props) {
  const { form, set } = props;
  const provider = form.provider ?? "ollama";
  return (
    <>
      <div className="segmented provider-pick" role="radiogroup" aria-label="Which AI the Gardener uses">
        {PROVIDERS.map((p) => (
          <button key={p.key} role="radio" aria-checked={provider === p.key} className={provider === p.key ? "on" : ""} onClick={() => set("provider", p.key)}>
            {p.label}
          </button>
        ))}
      </div>
      {provider === "ollama" ? <OllamaModels form={form} set={set} /> : <CloudPicker {...props} provider={provider} />}
    </>
  );
}

/** An online provider: its key, its server (for "Other"), and its models. */
function CloudPicker({ form, set, secrets, setSecret, provider }: Props & { provider: Exclude<Provider, "ollama"> }) {
  const cloud = form.cloud ?? DEFAULT_CLOUD;
  const mine: CloudModels = cloud[provider];
  const keyName = `${provider}_api_key`;
  const [hasKey, setHasKey] = useState<Record<string, boolean>>({});
  const [models, setModels] = useState<CloudModel[] | null>(null);
  const [error, setError] = useState("");
  const [test, setTest] = useState<SpeedTest | "testing" | string | null>(null);
  const typed = secrets[keyName] ?? "";
  const url = cloud.compatible_url;

  const setModels_ = (m: Partial<CloudModels>) => set("cloud", { ...cloud, [provider]: { ...mine, ...m } });

  useEffect(() => {
    api.cloudKeys().then(setHasKey).catch(() => undefined);
  }, []);

  const load = () => {
    setError("");
    setModels(null);
    if (provider === "compatible" && !url.trim()) return;
    if (provider !== "compatible" && !typed && !hasKey[provider]) return;
    api
      .cloudModels(provider, url, typed)
      .then(setModels)
      .catch((e) => setError(String(e)));
  };
  // Look the models up once a key is in, and again when the server changes.
  useEffect(load, [provider, url, hasKey[provider], typed.length > 20]); // eslint-disable-line react-hooks/exhaustive-deps

  const pick = (value: string, onChange: (v: string) => void, blank?: string) => {
    if (!models?.length) return <input value={value} placeholder={blank ?? "model name"} onChange={(e) => onChange(e.target.value)} />;
    return (
      <select value={value} onChange={(e) => onChange(e.target.value)}>
        {blank !== undefined && <option value="">{blank}</option>}
        {value && !models.some((m) => m.id === value) && <option value={value}>{value}</option>}
        {!value && blank === undefined && <option value="">Pick a model…</option>}
        {models.map((m) => (
          <option key={m.id} value={m.id}>
            {m.name === m.id ? m.id : `${m.name} · ${m.id}`}
          </option>
        ))}
      </select>
    );
  };

  const runTest = async () => {
    setTest("testing");
    try {
      // The test runs with the saved settings, so a typed key is saved first.
      if (typed) {
        await api.setSecret(keyName, typed);
        setSecret(keyName, "");
        setHasKey((k) => ({ ...k, [provider]: true }));
      }
      await api.saveAlmanac(form);
      setTest(await api.testModel(mine.model));
    } catch (e) {
      setTest(String(e));
    }
  };

  const company = COMPANY[provider];
  return (
    <div className="model-settings">
      <p className="cloud-warning">
        ☁️ With {company ? `${company}'s` : "an online"} model, the text of the notes the Gardener works on is sent to{" "}
        {company ?? "that server"} to be answered. Pick “On this Mac” to keep everything on this computer.
      </p>
      {provider === "compatible" && (
        <label className="field">
          <span>Server address</span>
          <input value={url} placeholder="https://…/v1" onChange={(e) => set("cloud", { ...cloud, compatible_url: e.target.value })} />
          <span className="preset-row">
            {PRESETS.map((p) => (
              <button key={p.label} type="button" className="ghost small" onClick={() => set("cloud", { ...cloud, compatible_url: p.url })}>
                {p.label}
              </button>
            ))}
          </span>
        </label>
      )}
      <label className="field">
        <span>
          API key {hasKey[provider] && <span className="ok">● saved in Keychain</span>}
          {provider === "compatible" && <span className="muted"> (if the server needs one)</span>}
        </span>
        <input
          type="password"
          value={typed}
          placeholder={hasKey[provider] ? "•••••••• (leave blank to keep)" : provider === "anthropic" ? "sk-ant-…  from platform.claude.com" : provider === "openai" ? "sk-…  from platform.openai.com" : "Paste key"}
          onChange={(e) => setSecret(keyName, e.target.value)}
        />
      </label>
      <div className="chart-head">
        <span className={`status-line ${models?.length ? "ok" : error ? "warn" : ""}`}>
          {models?.length ? `● ${models.length} models available` : error ? `● ${error}` : provider === "compatible" && !url ? "Add the server address" : !typed && !hasKey[provider] ? "Add your API key to see the models" : "Looking up models…"}
        </span>
        <button className="ghost small" onClick={load}>
          ↻ Refresh
        </button>
      </div>
      <div className="model-row">
        <div className="model-row-head">
          <strong>Model</strong>
          <small className="muted">For writing, answers and everything else.</small>
        </div>
        <div className="model-row-pick">
          {pick(mine.model, (v) => setModels_({ model: v }))}
          <button className="ghost small" disabled={!mine.model || test === "testing"} onClick={runTest} title="Saves these settings and times a small job">
            ⏱ Test
          </button>
          {test === "testing" ? (
            <span className="muted small-text">asking…</span>
          ) : typeof test === "string" ? (
            <span className="warn small-text">{test}</span>
          ) : test ? (
            <span className="ok small-text" title={test.answer ? `It answered “${test.answer}”` : undefined}>
              ✓ {test.seconds.toFixed(1)}s
            </span>
          ) : null}
        </div>
      </div>
      <div className="model-row">
        <div className="model-row-head">
          <strong>⚡ Quick jobs</strong>
          <small className="muted">Sorting notes and naming plants runs often in the background; a smaller model is faster and cheaper.</small>
        </div>
        <div className="model-row-pick">{pick(mine.quick, (v) => setModels_({ quick: v }), "Same as the model above")}</div>
      </div>
      <p className="muted small-text">
        Related notes (the roots between plants) still come from Ollama’s embedding model ({form.embed_model}) when Ollama is running; without it the
        Gardener works, but finds fewer links.
      </p>
    </div>
  );
}

function OllamaModels({ form, set }: { form: Almanac; set: <K extends keyof Almanac>(k: K, v: Almanac[K]) => void }) {
  const [models, setModels] = useState<ModelInfo[] | null>(null);
  const [error, setError] = useState("");
  const [tests, setTests] = useState<Record<string, SpeedTest | "testing" | string>>({});
  // What was changed or is missing so the models are ones this Ollama has.
  const [fit, setFit] = useState<{ notes: string[]; blocked: boolean } | null>(null);

  const load = () => {
    setError("");
    setFit(null);
    api
      .ollamaModels(form.ollama_url)
      .then((list) => {
        setModels(list);
        const f = fitModels(form, list);
        for (const [k, v] of Object.entries(f.changes)) set(k as keyof Almanac, v as never);
        setFit(f.notes.length ? { notes: f.notes, blocked: f.blocked } : null);
      })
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
    if (typeof t === "string") return <span className="warn small-text">{/404|not found/i.test(t) ? `Not installed. In Terminal: ollama pull ${name}` : t}</span>;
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
      <OllamaWhere url={form.ollama_url} onChange={(u) => set("ollama_url", u)} />
      <div className="chart-head">
        <span className={`status-line ${models ? "ok" : "warn"}`}>
          {models ? `● ${chat.length} chat and ${embed.length} embedding models in Ollama` : error ? `● Can't reach Ollama at ${form.ollama_url}: ${error}` : "Checking Ollama…"}
        </span>
        <button className="ghost small" onClick={load}>
          ↻ Refresh
        </button>
      </div>
      {fit && (
        <div className={`model-fit ${fit.blocked ? "warn" : ""}`} role="status">
          {fit.notes.map((n) => (
            <p key={n}>
              {fit.blocked ? "⚠️ " : "ℹ️ "}
              {n}
            </p>
          ))}
        </div>
      )}
      {row("Default model", "Used for every task without its own model below.", picker(form.chat_model, (v) => set("chat_model", v), chat), form.chat_model)}
      <details className="task-models" open={Object.values(tasks).some(Boolean) || undefined}>
        <summary>Use a different model for some tasks</summary>
      {TASKS.map((t) =>
        row(
          t.label,
          t.hint,
          picker(tasks[t.key], (v) => set("models", { ...tasks, [t.key]: v }), chat, form.chat_model),
          tasks[t.key] || form.chat_model,
        ),
      )}
      {row("🔗 Embeddings", "Finds related notes (the roots between plants). Must be an embedding model.", picker(form.embed_model, (v) => set("embed_model", v), embed.length ? embed : (models ?? [])), "")}
      </details>
      <p className="muted small-text">
        Reasoning models (like Qwen 3.5) run with their thinking turned off, which makes them many times faster. New models: run{" "}
        <code>ollama pull &lt;name&gt;</code>, then ↻ Refresh. Models stay loaded 30 minutes after use; two large ones at once can crowd memory.
      </p>
    </div>
  );
}

/** Where Ollama runs: this Mac, or another computer you name or find. */
function OllamaWhere({ url, onChange }: { url: string; onChange: (url: string) => void }) {
  const [elsewhere, setElsewhere] = useState(() => !onThisMac(url || THIS_MAC));
  const [typed, setTyped] = useState(elsewhere ? url : "");
  const [found, setFound] = useState<OllamaFound[] | "looking" | null>(null);
  const [error, setError] = useState("");

  const use = (u: string) => {
    const full = ollamaAddress(u);
    setTyped(onThisMac(full) ? "" : full);
    setElsewhere(!onThisMac(full));
    if (full && full !== url) onChange(full);
  };
  const look = () => {
    setFound("looking");
    setError("");
    api
      .findOllama()
      .then(setFound)
      .catch((e) => {
        setFound(null);
        setError(String(e));
      });
  };

  return (
    <div className="ollama-where">
      <div className="segmented" role="radiogroup" aria-label="Where Ollama runs">
        <button role="radio" aria-checked={!elsewhere} className={!elsewhere ? "on" : ""} onClick={() => use(THIS_MAC)}>
          On this Mac
        </button>
        <button role="radio" aria-checked={elsewhere} className={elsewhere ? "on" : ""} onClick={() => setElsewhere(true)}>
          On another computer
        </button>
      </div>
      {elsewhere && (
        <>
          <div className="ollama-address">
            <input
              aria-label="The other computer's address"
              value={typed}
              placeholder="192.168.1.20 or desktop.local"
              onChange={(e) => setTyped(e.target.value)}
              onBlur={() => typed.trim() && use(typed)}
              onKeyDown={(e) => e.key === "Enter" && typed.trim() && use(typed)}
            />
            <button className="ghost small" onClick={look} disabled={found === "looking"}>
              {found === "looking" ? "Looking…" : "🔍 Find on my network"}
            </button>
          </div>
          {Array.isArray(found) && (
            <ul className="ollama-found">
              {found.length === 0 && <li className="muted small-text">No Ollama answered on your network. On the other computer, check it's running and accepts connections (below).</li>}
              {found.map((f) => {
                const current = ollamaAddress(url) === f.url;
                return (
                  <li key={f.url}>
                    <div>
                      <strong>{f.name}</strong>
                      <small className="muted">
                        {" "}
                        {f.this_mac ? "" : `${f.url} · `}Ollama {f.version} · {f.models.length ? `${f.models.length} model${f.models.length === 1 ? "" : "s"}: ${f.models.slice(0, 3).join(", ")}${f.models.length > 3 ? "…" : ""}` : "no models yet"}
                      </small>
                    </div>
                    {current ? <span className="ok small-text">In use</span> : <button className="small" onClick={() => use(f.url)}>Use</button>}
                  </li>
                );
              })}
            </ul>
          )}
          {error && <p className="warn small-text">Couldn't look: {error}</p>}
          <p className="muted small-text">
            Your notes go to that computer over your network. Private notes and 1:1s stay away from the Gardener there, as they do from an online AI.
            On that computer, Ollama has to accept connections from other computers: set <code>OLLAMA_HOST=0.0.0.0</code>, restart Ollama, and
            allow port 11434 on private networks. Bloom looks round your network only when you press Find.
          </p>
        </>
      )}
    </div>
  );
}
