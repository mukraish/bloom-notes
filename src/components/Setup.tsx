// 🌱 First-run setup: a few questions to make Bloom yours. Which tools you
// use (Calendar, Jira, Confluence, GitHub), how you like notes organized,
// and which AI the Gardener runs on, with step-by-step help for each.
// Every step can be skipped, and the whole thing too. It runs again from
// Help → Set up Bloom…, and everything here also lives in the Almanac.

import { BackupPrivacy } from "./BackupPrivacy";
import { useEffect, useMemo, useState } from "react";
import { api, openExternal } from "../lib/api";
import type { Almanac, ModelInfo, RootStatus, StrategyGuide } from "../lib/types";
import { bestInstalled, missingModels } from "../lib/models";
import { ROLES } from "../lib/roles";
import { ModelSettings } from "./ModelSettings";
import { forgetStrategy } from "./NoteHelper";
import { applyTheme } from "../lib/theme";

export const SETUP_DONE_KEY = "bloom-setup-done";
/** Set once setup has been offered for an empty garden; cleared when notes come. */
export const SETUP_EMPTY_KEY = "bloom-setup-empty";

type Tool = "calendar" | "jira" | "confluence" | "github" | "obsidian";
const TOOLS: { key: Tool; icon: string; name: string; what: string }[] = [
  { key: "calendar", icon: "📅", name: "Google Calendar", what: "Notes know which meeting they're from, and who was there." },
  { key: "jira", icon: "🎫", name: "Jira", what: "Ticket keys in notes show their status; notes find related tickets." },
  { key: "confluence", icon: "📘", name: "Confluence", what: "Pages you mention are linked and searchable from your notes." },
  { key: "github", icon: "🐙", name: "GitHub", what: "A private backup of your notes, with their whole history." },
  { key: "obsidian", icon: "🪨", name: "Obsidian", what: "Bring your existing vault in." },
];

type Step = "welcome" | "role" | "tools" | "organize" | "gardener" | Tool | "done";

export function Setup({ onClose, onWrite, onOpenGuide, onAlmanac }: { onClose: (a?: Almanac) => void; onWrite: () => void; onOpenGuide: () => void; onAlmanac: () => void }) {
  const [form, setForm] = useState<Almanac | null>(null);
  const [secrets, setSecrets] = useState<Record<string, string>>({});
  const [strategies, setStrategies] = useState<StrategyGuide[]>([]);
  const [uses, setUses] = useState<Set<Tool>>(new Set());
  const [step, setStep] = useState<Step>("welcome");
  const [roots, setRoots] = useState<RootStatus | null>(null);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [otherWays, setOtherWays] = useState(false);
  // What Ollama has, so the last step can say whether the Gardener will really run.
  const [installed, setInstalled] = useState<ModelInfo[] | null>(null);

  useEffect(() => {
    void api.getAlmanac().then(setForm);
    void api.strategies().then(setStrategies).catch(() => {});
    void api.rootStatus().then(setRoots).catch(() => {});
  }, []);

  // The steps: the fixed ones, plus one per tool you use, in a sensible order.
  const steps: Step[] = useMemo(() => ["welcome", "role", "tools", "organize", "gardener", ...TOOLS.map((t) => t.key).filter((k) => uses.has(k)), "done"], [uses]);
  const at = steps.indexOf(step);
  const set = <K extends keyof Almanac>(k: K, v: Almanac[K]) => setForm((f) => (f ? { ...f, [k]: v } : f));

  /** Saves what's been chosen so far: settings, and keys into the Keychain. */
  const save = async () => {
    if (!form) return form;
    for (const [name, value] of Object.entries(secrets)) if (value.trim()) await api.setSecret(name, value.trim());
    setSecrets({});
    const saved = await api.saveAlmanac(form);
    forgetStrategy();
    setForm(saved);
    void api.rootStatus().then(setRoots).catch(() => {});
    return saved;
  };
  const go = async (to: Step) => {
    setMessage("");
    try {
      await save();
    } catch (e) {
      setMessage(`Couldn't save: ${e}`);
      return;
    }
    setStep(to);
  };
  const next = () => void go(steps[Math.min(at + 1, steps.length - 1)]);
  const back = () => void go(steps[Math.max(at - 1, 0)]);
  const finish = async (saveIt: boolean) => {
    localStorage.setItem(SETUP_DONE_KEY, new Date().toISOString());
    let saved: Almanac | null | undefined;
    if (saveIt) saved = await save().catch(() => undefined);
    onClose(saved ?? undefined);
  };

  const local = (form?.provider ?? "ollama") === "ollama";
  const checking = step === "gardener" || step === "done";
  useEffect(() => {
    if (!checking || !local || !form) return;
    const look = () => api.ollamaModels(form.ollama_url).then(setInstalled).catch(() => setInstalled([]));
    look();
    // Picks up a model you're downloading in Terminal meanwhile.
    const t = window.setInterval(look, 4000);
    return () => window.clearInterval(t);
  }, [checking, local, form?.ollama_url]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!form) return null;
  const missing = local && installed ? missingModels(form, installed) : [];
  const problem = missing.length ? { missing, running: installed!.length > 0, instead: missing.includes(form.chat_model) ? bestInstalled(installed!) : null } : null;
  const text = (key: keyof Almanac, label: string, placeholder = "") => (
    <label className="field">
      <span>{label}</span>
      <input value={String(form[key] ?? "")} placeholder={placeholder} onChange={(e) => set(key, e.target.value as never)} />
    </label>
  );
  const secret = (name: string, label: string, saved?: boolean) => (
    <label className="field">
      <span>
        {label} {saved && <span className="ok">● saved in Keychain</span>}
      </span>
      <input type="password" value={secrets[name] ?? ""} placeholder={saved ? "•••••••• (leave blank to keep)" : "Paste it here"} onChange={(e) => setSecrets((s) => ({ ...s, [name]: e.target.value }))} />
    </label>
  );
  const link = (url: string, label: string) => (
    <button className="link-button" onClick={() => void openExternal(url)}>
      {label} ↗
    </button>
  );

  return (
    <div className="overlay setup-overlay">
      <div className="setup" role="dialog" aria-label="Set up Bloom">
        <div className="setup-head">
          <div className="setup-dots" aria-hidden>
            {steps.map((s, i) => (
              <span key={s} className={i === at ? "on" : i < at ? "done" : ""} />
            ))}
          </div>
          <button className="link-button small-text" onClick={() => void finish(true)}>
            {step === "welcome" ? "Skip setup" : "Finish later"}
          </button>
        </div>

        <div className="setup-body">
          {step === "welcome" && (
            <>
              <h1>🌼 Welcome to Bloom</h1>
              <p>
                Bloom is a notebook for your work. You write; the Gardener (an AI that runs on your Mac unless you choose otherwise) keeps your notes organized, connects related ones, keeps track of what you said you'd do, and
                writes summaries.
              </p>
              <p className="muted">A few questions, about two minutes, to make it fit how you work. You can skip any step, or all of it: everything here is also in Settings (⌘,).</p>
              <RestoreBackup form={form} onForm={setForm} save={save} />
              <h2>How should it look?</h2>
              <div className="segmented theme-pick" role="radiogroup" aria-label="Appearance">
                {(
                  [
                    ["system", "🖥 Match system"],
                    ["light", "☀️ Light"],
                    ["dark", "🌙 Dark"],
                  ] as const
                ).map(([v, label]) => (
                  <button
                    key={v}
                    role="radio"
                    aria-checked={(form.theme ?? "system") === v}
                    className={(form.theme ?? "system") === v ? "on" : ""}
                    onClick={() => {
                      set("theme", v);
                      applyTheme(v);
                    }}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </>
          )}

          {step === "role" && (
            <>
              <h2>What do you do?</h2>
              <p className="muted">It decides which templates and meeting helpers come first. Nothing is hidden, and you can skip it.</p>
              <div className="setup-cards">
                {ROLES.map((r) => (
                  <button key={r.key} className={`setup-card ${form.role === r.key ? "on" : ""}`} aria-pressed={form.role === r.key} onClick={() => set("role", form.role === r.key ? "" : r.key)}>
                    <span className="setup-card-icon">{r.icon}</span>
                    <strong>{r.name}</strong>
                    <span className="muted small-text">{r.what}</span>
                    <span className="setup-check">{form.role === r.key ? "✓" : ""}</span>
                  </button>
                ))}
              </div>
            </>
          )}

          {step === "tools" && (
            <>
              <h2>What do you use at work?</h2>
              <p className="muted">Pick any; Bloom walks you through connecting each one. Nothing is shared with them beyond reading what your notes mention.</p>
              <div className="setup-cards">
                {TOOLS.map((t) => (
                  <button
                    key={t.key}
                    className={`setup-card ${uses.has(t.key) ? "on" : ""}`}
                    aria-pressed={uses.has(t.key)}
                    onClick={() =>
                      setUses((u) => {
                        const n = new Set(u);
                        if (n.has(t.key)) n.delete(t.key);
                        else n.add(t.key);
                        return n;
                      })
                    }
                  >
                    <span className="setup-card-icon">{t.icon}</span>
                    <strong>{t.name}</strong>
                    <span className="muted small-text">{t.what}</span>
                    <span className="setup-check">{uses.has(t.key) ? "✓" : ""}</span>
                  </button>
                ))}
              </div>
            </>
          )}

          {step === "organize" && (
            <>
              <h2>How should your notes be organized?</h2>
              <p className="muted">A few broad subjects suits most people. You can change it later.</p>
              <div className="setup-cards wide">
                {strategies.filter((g) => otherWays || g.key === "topics" || g.key === form.strategy).map((g) => (
                  <button key={g.key} className={`setup-card ${form.strategy === g.key ? "on" : ""}`} aria-pressed={form.strategy === g.key} onClick={() => set("strategy", g.key)}>
                    <span className="setup-card-icon">{g.emoji}</span>
                    <strong>{g.name}</strong>
                    <span className="small-text">{g.tagline}</span>
                    <span className="muted small-text">Best for: {g.best_for}</span>
                    <span className="muted small-text">Fields: {g.buckets.map((b) => b.title).join(" · ")}</span>
                    <span className="setup-check">{form.strategy === g.key ? "✓" : ""}</span>
                  </button>
                ))}
              </div>
              {!otherWays && (
                <button className="link-button small-text" onClick={() => setOtherWays(true)}>
                  Other ways to organize
                </button>
              )}
            </>
          )}

          {step === "gardener" && (
            <>
              <h2>Which AI should the Gardener use?</h2>
              <p className="muted">
                <strong>On this Mac (Ollama)</strong> is private: your notes never leave your computer. It needs{" "}
                {link("https://ollama.com/download", "Ollama")} installed, then a chat model and <code>nomic-embed-text</code> (for example, in Terminal:{" "}
                <code>ollama pull qwen3.5:9b</code> and <code>ollama pull nomic-embed-text</code>). With 8 GB of memory, use <code>qwen3.5:4b</code> instead. Claude or ChatGPT are faster on older Macs but send the notes being worked on to that company.
              </p>
              {problem && <GardenerProblem {...problem} onUse={(m) => setForm((f) => f && { ...f, chat_model: m })} />}
              <ModelSettings form={form} set={set} secrets={secrets} setSecret={(name, value) => setSecrets((s) => ({ ...s, [name]: value }))} />
            </>
          )}

          {step === "calendar" && (
            <>
              <h2>📅 Connect Google Calendar</h2>
              <ol className="setup-steps">
                <li>Open the {link("https://console.cloud.google.com/apis/credentials", "Google Cloud credentials page")} (any project; create one called “Bloom” if you like).</li>
                <li>
                  Enable the {link("https://console.cloud.google.com/apis/library/calendar-json.googleapis.com", "Google Calendar API")} for that project.
                </li>
                <li>
                  Choose <strong>Create credentials → OAuth client ID</strong>, type <strong>Desktop app</strong>, and paste the client ID and secret below.
                </li>
                <li>Press Connect and sign in in your browser. Bloom only reads your calendar.</li>
              </ol>
              {text("google_client_id", "OAuth client ID", "….apps.googleusercontent.com")}
              {secret("google_client_secret", "OAuth client secret", roots?.google)}
              <div className="row">
                <button
                  disabled={busy}
                  onClick={async () => {
                    setBusy(true);
                    setMessage("Finish signing in in your browser…");
                    try {
                      await save();
                      await api.connectGoogle();
                      setMessage("✅ Google Calendar connected.");
                    } catch (e) {
                      setMessage(`Sign-in didn't finish: ${e}`);
                    } finally {
                      setBusy(false);
                      void api.rootStatus().then(setRoots).catch(() => {});
                    }
                  }}
                >
                  {roots?.google ? "Reconnect" : "Connect Google Calendar"}
                </button>
                {roots?.google && <span className="ok">● connected</span>}
              </div>
            </>
          )}

          {step === "jira" && (
            <>
              <h2>🎫 Connect Jira</h2>
              <ol className="setup-steps">
                <li>Your Jira address is the start of any Jira link, like <code>https://your-company.atlassian.net</code>.</li>
                <li>Create an API token at {link("https://id.atlassian.com/manage-profile/security/api-tokens", "Atlassian: API tokens")} (“Create API token”, any name).</li>
                <li>Paste it below with the email you sign in to Atlassian with. It's kept in your Mac's Keychain, never in a file.</li>
              </ol>
              {text("jira_base_url", "Jira address", "https://your-company.atlassian.net")}
              {text("jira_email", "Atlassian email", "you@company.com")}
              {secret("jira_token", "API token", roots?.jira)}
              <TestJira save={save} />
            </>
          )}

          {step === "confluence" && (
            <>
              <h2>📘 Connect Confluence</h2>
              <ol className="setup-steps">
                <li>
                  Your Confluence address usually ends in <code>/wiki</code>, like <code>https://your-company.atlassian.net/wiki</code>.
                </li>
                <li>It uses the same email and API token as Jira{uses.has("jira") ? " (from the last step)" : ""}. Add a separate token only if Confluence is on a different account.</li>
              </ol>
              {text("confluence_base_url", "Confluence address", "https://your-company.atlassian.net/wiki")}
              {!uses.has("jira") && text("jira_email", "Atlassian email", "you@company.com")}
              {secret(uses.has("jira") ? "confluence_token" : "jira_token", uses.has("jira") ? "Separate API token (optional)" : "API token", uses.has("jira") ? roots?.confluence : roots?.jira)}
            </>
          )}

          {step === "github" && (
            <>
              <h2>🐙 Back up to GitHub</h2>
              <ol className="setup-steps">
                <li>
                  Create a <strong>private</strong> repository at {link("https://github.com/new", "github.com/new")}, for example <code>bloom-garden</code>. Leave it empty (no README).
                </li>
                <li>Copy its address (the green Code button, HTTPS) and paste it below.</li>
                <li>
                  If you already use git with GitHub on this Mac, that's all. Otherwise create a {link("https://github.com/settings/personal-access-tokens/new", "fine-grained token")} with <strong>Contents: Read and write</strong> on just that repository, and paste it below.
                </li>
              </ol>
              {text("github_remote", "Repository address", "https://github.com/you/bloom-garden.git")}
              {secret("github_token", "Token (optional)", roots?.github_token)}
              <BackupPrivacy on={Boolean(form.encrypt_private)} onChange={(on) => set("encrypt_private", on)} />
              <p className="muted small-text">Bloom backs up on its own every so often; change how often in Settings → Automations.</p>
            </>
          )}

          {step === "obsidian" && (
            <>
              <h2>🪨 Bring in your Obsidian vault</h2>
              <p>
                Bloom copies your vault's notes in (your vault is left as it is): links, tags and front matter carry over. Open <strong>Settings → Import from Obsidian</strong> when you're ready; it shows what will
                come in before anything is copied.
              </p>
              <button className="ghost" onClick={() => void finish(true).then(onAlmanac)}>
                Open Settings now
              </button>
            </>
          )}

          {step === "done" && (
            <>
              <h1>{problem ? "🌱 Almost set" : "🌱 You're set"}</h1>
              {problem && <GardenerProblem {...problem} onUse={(m) => setForm((f) => f && { ...f, chat_model: m })} />}
              <ul className="setup-summary">
                <li>
                  Organized by <strong>{strategies.find((g) => g.key === form.strategy)?.name ?? form.strategy}</strong>
                </li>
                <li>
                  The Gardener runs on <strong>{{ ollama: "this Mac (Ollama)", anthropic: "Claude", openai: "ChatGPT", compatible: "your own server" }[form.provider ?? "ollama"]}</strong>
                </li>
                {roots?.google && <li>Google Calendar connected</li>}
                {roots?.jira && <li>Jira connected</li>}
                {form.confluence_base_url && <li>Confluence linked</li>}
                {form.github_remote && <li>Backing up to GitHub</li>}
              </ul>
              <p className="muted">Press ⌘N and write anything; a couple of minutes after you stop, the Gardener names it, tags it and looks for to-dos. Once a few notes pile up, Today offers to group them into topics. Help explains the rest, whenever you want it (Help menu).</p>
            </>
          )}
          {message && <p className="setup-message">{message}</p>}
        </div>

        <div className="setup-foot">
          {at > 0 && step !== "done" ? (
            <button className="ghost" onClick={back}>
              ← Back
            </button>
          ) : (
            <span />
          )}
          <span className="row-actions">
            {step !== "welcome" && step !== "done" && (
              <button className="ghost" onClick={() => setStep(steps[at + 1])}>
                Skip this step
              </button>
            )}
            {step === "done" ? (
              <>
                <button className="ghost" onClick={() => void finish(true).then(onOpenGuide)}>
                  Open Help
                </button>
                <button onClick={() => void finish(true).then(onWrite)}>Start writing</button>
              </>
            ) : (
              <button onClick={next}>{step === "welcome" ? "Let's go" : "Next →"}</button>
            )}
          </span>
        </div>
      </div>
    </div>
  );
}

/** Why the Gardener won't run yet, and what to do about it. */
function GardenerProblem({ missing, running, instead, onUse }: { missing: string[]; running: boolean; instead: string | null; onUse: (model: string) => void }) {
  const commands = missing.map((m) => `ollama pull ${m}`).join("\n");
  return (
    <div className="setup-problem" role="status">
      <strong>{running ? `Ollama doesn't have ${missing.join(" or ")} yet.` : "Ollama isn't running, or has no models yet."}</strong> You can write notes now; the Gardener starts when it's there.
      {instead && (
        <div className="row">
          <button className="small" onClick={() => onUse(instead)}>
            Use {instead} (installed)
          </button>
          <span className="muted small-text">or download the one above, in Terminal:</span>
        </div>
      )}
      <div className="row">
        <code className="setup-command">{commands}</code>
        <button className="ghost small" onClick={() => void navigator.clipboard.writeText(commands)}>
          Copy
        </button>
      </div>
    </div>
  );
}

/** Tries a Jira lookup with what's been typed, so mistakes show now, not later. */
function TestJira({ save }: { save: () => Promise<unknown> }) {
  const [result, setResult] = useState("");
  return (
    <div className="row">
      <button
        className="ghost"
        onClick={async () => {
          setResult("Checking…");
          try {
            await save();
            const ok = await api.rootStatus();
            setResult(ok.jira ? "✅ Saved. Bloom will look up tickets you mention." : "Saved, but Jira isn't answering yet: check the address, email and token.");
          } catch (e) {
            setResult(`Couldn't save: ${e}`);
          }
        }}
      >
        Save and check
      </button>
      {result && <span className="muted small-text">{result}</span>}
    </div>
  );
}

/** New Mac: bring the notes back from the backup, as the first thing. */
function RestoreBackup({ form, onForm, save }: { form: Almanac; onForm: (a: Almanac) => void; save: () => Promise<unknown> }) {
  const [open, setOpen] = useState(false);
  const [token, setToken] = useState("");
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState("");
  const [locked, setLocked] = useState(0);
  const [done, setDone] = useState(false);
  if (done) return <p className="ok">{said}</p>;
  if (!open)
    return (
      <p>
        <button className="link-button" onClick={() => setOpen(true)}>
          Already have a Bloom backup? Restore it here
        </button>
      </p>
    );
  const restore = async () => {
    setBusy(true);
    setSaid("");
    try {
      if (token.trim()) await api.setSecret("github_token", token.trim());
      await save();
      const [notes, left] = await api.restoreBackup(form.github_remote, key.trim() || null);
      onForm(await api.getAlmanac());
      setLocked(left);
      setDone(left === 0);
      setSaid(left ? `${notes} notes are back. ${left} more are encrypted: enter their recovery key or passphrase.` : `✅ ${notes} ${notes === 1 ? "note is" : "notes are"} back. This Mac will keep backing up to the same place.`);
    } catch (e) {
      setSaid(String(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <form
      className="card restore-backup"
      onSubmit={(e) => {
        e.preventDefault();
        void restore();
      }}
    >
      <strong>Restore from your backup</strong>
      <label className="field">
        <span>Repository address</span>
        <input value={form.github_remote} placeholder="https://github.com/you/bloom-garden.git" onChange={(e) => onForm({ ...form, github_remote: e.target.value })} />
      </label>
      {!locked && (
        <label className="field">
          <span>GitHub token (only if this Mac isn’t signed in to GitHub)</span>
          <input type="password" value={token} onChange={(e) => setToken(e.target.value)} />
        </label>
      )}
      <label className="field">
        <span>Recovery key or passphrase (only if you encrypted private notes)</span>
        <input type="password" autoFocus={locked > 0} value={key} onChange={(e) => setKey(e.target.value)} />
      </label>
      {said && <p className="small-text">{said}</p>}
      <div className="row-actions">
        <button className="small" type="submit" disabled={busy || !form.github_remote.trim()}>
          {busy ? "Restoring…" : locked ? "Open them" : "Restore"}
        </button>
        <button className="ghost small" type="button" onClick={() => setOpen(false)}>
          Cancel
        </button>
      </div>
    </form>
  );
}
