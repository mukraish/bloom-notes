// The Almanac: settings, Roots (connections) and the Gardener's model.
// Tokens go straight to the OS keychain and are never shown again.

import { forgetStrategy } from "./NoteHelper";
import { applyTheme } from "../lib/theme";
import { useEffect, useState } from "react";
import { RhythmSettings } from "./RhythmSettings";
import { AutomationsPanel } from "./Automations";
import { api } from "../lib/api";
import { StrategiesView } from "./Strategies";
import { ShareNotes } from "./ShareNotes";
import { BackupPrivacy } from "./BackupPrivacy";
import { ListenSettings } from "./Listen";
import { ModelSettings } from "./ModelSettings";
import { ObsidianImport } from "./ObsidianImport";
import type {
  Almanac as AlmanacT,
  GardenTree,
  OllamaCheck,
  RootStatus,
} from "../lib/types";

const PAGES = [
  ["general", "General"],
  ["gardener", "Gardener"],
  ["automations", "Automations"],
  ["connections", "Connections"],
  ["backup", "Backup & privacy"],
  ["organize", "Organizing"],
  ["advanced", "Advanced"],
] as const;

interface Props {
  onClose: () => void;
  onSaved: (a: AlmanacT) => void;
  /** Which tab opens first. */
  tab?: "organize" | "settings" | "automations";
  /** Opened to get topic suggestions, not to read about strategies. */
  suggest?: boolean;
  tree?: GardenTree | null;
  onChanged: () => void;
  notify: (msg: string) => void;
}

export function Almanac({
  onClose,
  onSaved,
  tab: firstTab = "organize",
  suggest = false,
  onChanged,
  notify,
  tree = null,
}: Props) {
  const [tab, setTab] = useState(firstTab);
  const [page, setPage] = useState<(typeof PAGES)[number][0]>("general");
  const [form, setForm] = useState<AlmanacT | null>(null);
  const [roots, setRoots] = useState<RootStatus | null>(null);
  const [ollama, setOllama] = useState<OllamaCheck | null>(null);
  const [secrets, setSecrets] = useState<Record<string, string>>({});
  const [message, setMessage] = useState("");

  const refreshRoots = () =>
    api
      .rootStatus()
      .then(setRoots)
      .catch(() => undefined);

  useEffect(() => {
    api.getAlmanac().then(setForm);
    refreshRoots();
    api
      .checkOllama()
      .then(setOllama)
      .catch(() => undefined);
  }, []);

  if (!form) return null;

  const set = <K extends keyof AlmanacT>(key: K, value: AlmanacT[K]) =>
    setForm({ ...form, [key]: value });
  const text = (
    key: keyof AlmanacT,
    label: string,
    placeholder = "",
    hint?: string,
  ) => (
    <label className="field">
      <span>{label}</span>
      <input
        value={String(form[key] ?? "")}
        placeholder={placeholder}
        onChange={(e) => set(key, e.target.value as never)}
      />
      {hint && <small className="muted">{hint}</small>}
    </label>
  );
  const check = (key: keyof AlmanacT, label: string) => (
    <label className="toggle">
      <input
        type="checkbox"
        checked={Boolean(form[key])}
        onChange={(e) => set(key, e.target.checked as never)}
      />{" "}
      {label}
    </label>
  );
  const secret = (name: string, label: string, connected?: boolean) => (
    <label className="field">
      <span>
        {label} {connected && <span className="ok">● saved in Keychain</span>}
      </span>
      <input
        type="password"
        value={secrets[name] ?? ""}
        placeholder={
          connected ? "•••••••• (leave blank to keep)" : "Paste token"
        }
        onChange={(e) => setSecrets({ ...secrets, [name]: e.target.value })}
      />
    </label>
  );

  const save = async () => {
    try {
      for (const [name, value] of Object.entries(secrets)) {
        if (value.trim()) await api.setSecret(name, value.trim());
      }
      setSecrets({});
      const saved = await api.saveAlmanac(form);
    forgetStrategy();
      onSaved(saved);
      await refreshRoots();
      setMessage("Saved.");
      api
        .checkOllama()
        .then(setOllama)
        .catch(() => undefined);
    } catch (e) {
      setMessage(`Couldn't save: ${e}`);
    }
  };

  return (
    <div className="overlay" onMouseDown={onClose}>
      <div
        className="dialog wide"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="dialog-head">
          <h2>📖 Settings</h2>
          <button className="ghost" onClick={onClose} aria-label="Close">
            ✕
          </button>
        </div>

        <div className="settings-pages" role="tablist" aria-label="Settings">
          {PAGES.map(([k, label]) => {
            const on = tab === "settings" ? page === k : tab === k;
            return (
              <button
                key={k}
                role="tab"
                aria-selected={on}
                className={`chip-button ${on ? "on" : ""}`}
                onClick={() => {
                  if (k === "automations" || k === "organize") return setTab(k);
                  setTab("settings");
                  setPage(k);
                }}
              >
                {label}
              </button>
            );
          })}
        </div>

        {tab === "automations" ? (
          <div className="dialog-body">
            <p className="muted small-text">Everything Bloom does on its own. Each has its own switch and schedule; changes save as you make them.</p>
            <AutomationsPanel tree={tree} notify={notify} />
          </div>
        ) : tab === "organize" ? (
          <div className="dialog-body">
            <StrategiesView
              almanac={form}
              onAlmanac={(a) => {
                setForm(a);
                onSaved(a);
              }}
              onChanged={onChanged}
              notify={notify}
              suggest={suggest}
            />
          </div>
        ) : (
          <div className="dialog-body">
            {page === "general" && (
              <>
            <h3>Updates</h3>
            {check("check_updates", "Tell me when a new version of Bloom is out")}
            <small className="muted">Bloom asks GitHub for its latest release when it opens and twice a day after, and shows a note in the bottom corner. Nothing about you or your notes is sent.</small>
            <h3>Privacy on this Mac</h3>
            {check("lock_private", "Ask for Touch ID before a private note or a 1:1 opens")}
            <small className="muted">
              Or your Mac's password, on a Mac without Touch ID. Once you've unlocked, they stay open until 5 minutes after you last opened one, and search shows only their titles while they're locked. To lock them sooner, use "Lock private notes and 1:1s now" in the command menu (⌘P).
            </small>
            <h3>Appearance</h3>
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
            <small className="muted">Applies right away; Save keeps it.</small>

            <h3>Your day</h3>
            <RhythmSettings />

            <h3>Typing</h3>
            {check(
              "slack_style_bold",
              "Slack-style formatting: *bold* and _italic_",
            )}
            {text(
              "quick_capture_shortcut",
              "Quick capture shortcut",
              "CommandOrControl+Shift+Space",
            )}
              </>
            )}
            {page === "gardener" && (
              <>
            <h3>Gardener (the AI that looks after your notes)</h3>
            <div className={`status-line ${ollama?.ok ? "ok" : "warn"}`}>
              {ollama
                ? ollama.ok
                  ? (form.provider ?? "ollama") === "ollama"
                    ? `● Ollama is running (${ollama.models.length} models)`
                    : `● ${ollama.message}`
                  : `● ${ollama.message}`
                : "Checking the Gardener…"}
            </div>
            <ModelSettings form={form} set={set} secrets={secrets} setSecret={(name, value) => setSecrets((s) => ({ ...s, [name]: value }))} />
            <label className="field">
              <span>When you Ask and your notes don't have the answer</span>
              <select value={form.ask_general === false ? "notes" : "general"} onChange={(e) => set("ask_general", (e.target.value === "general") as never)}>
                <option value="general">Fill in from general knowledge, marked "Not from your notes"</option>
                <option value="notes">Say so: answer only from my notes and connections</option>
              </select>
              <small className="muted">General knowledge comes from the AI model, not the internet, so prices and facts can be dated or wrong.</small>
            </label>
            {check("online_one_on_ones", "Let an AI that isn't on this Mac read my 1:1s")}
            <small className="muted">
              Covers an online AI, an Ollama on another computer, and assistants connected to Bloom. Private notes, and ones that plainly hold someone's pay, a password or the like, never go to them.
            </small>
            <ListenSettings form={form} set={set} secrets={secrets} setSecret={(name, value) => setSecrets((s) => ({ ...s, [name]: value }))} />
            <p className="muted small-text">
              How often the Gardener tidies, and everything else it does on its own:{" "}
              <button className="link-button" onClick={() => setTab("automations")}>
                ⏱ Automations
              </button>
            </p>

              </>
            )}
            {page === "connections" && (
              <>
            <ObsidianImport />
            <h3>Google Calendar</h3>
            {text(
              "google_client_id",
              "OAuth client ID",
              "….apps.googleusercontent.com",
              "Create a “Desktop app” OAuth client in Google Cloud Console. See docs/roots.md.",
            )}
            {secret("google_client_secret", "OAuth client secret")}
            <div className="row">
              <button
                onClick={async () => {
                  setMessage("Finish signing in in your browser…");
                  try {
                    await save();
                    await api.connectGoogle();
                    setMessage("Google Calendar connected.");
                    refreshRoots();
                  } catch (e) {
                    setMessage(`Google sign-in failed: ${e}`);
                  }
                }}
              >
                {roots?.google ? "Reconnect Google" : "Connect Google Calendar"}
              </button>
              {roots?.google && <span className="ok">● connected</span>}
            </div>

            <h3>Jira and Confluence (Atlassian Cloud)</h3>
            {text(
              "jira_base_url",
              "Jira URL",
              "https://your-company.atlassian.net",
            )}
            {text("jira_email", "Atlassian account email")}
            {secret("jira_token", "Atlassian API token", roots?.jira)}
            {text(
              "confluence_base_url",
              "Confluence URL",
              "https://your-company.atlassian.net/wiki",
              "Uses the same email and token unless you save a separate one below.",
            )}
            {secret(
              "confluence_token",
              "Confluence API token (optional)",
              roots?.confluence,
            )}

              </>
            )}
            {page === "backup" && (
              <>
            {text(
              "garden_path",
              "Garden folder",
              "~/BloomGarden",
              "Your notes live here as Markdown files.",
            )}

            <h3>Backup to GitHub</h3>
            {text(
              "github_remote",
              "Private repo URL",
              "https://github.com/you/bloom-garden.git",
            )}
            {secret(
              "github_token",
              "GitHub token (optional)",
              roots?.github_token,
            )}
            <small className="muted">
              Without a token Bloom uses your normal git sign-in (SSH key or
              credential helper). A fine-grained token needs “Contents: read and
              write” on this one repo.
            </small>
            <BackupPrivacy
              on={Boolean(form.encrypt_private)}
              onChange={(encrypt_private) =>
                // Saved at once: a backup could run before you press Save.
                void api
                  .saveAlmanac({ ...form, encrypt_private })
                  .then((saved) => {
                    setForm(saved);
                    onSaved(saved);
                    setMessage(encrypt_private ? "From the next backup on, everything is locked until it's cleared." : "Locking is off: every note is backed up readable.");
                  })
                  .catch((e) => setMessage(`Couldn't save: ${e}`))
              }
            />
            <p className="muted small-text">
              How often it backs up:{" "}
              <button className="link-button" onClick={() => setTab("automations")}>
                ⏱ Automations
              </button>
            </p>

                <ShareNotes />
              </>
            )}
            {page === "advanced" && (
              <>
            {(form.provider ?? "ollama") !== "ollama" && text("ollama_url", "Ollama address (for related notes)", "http://localhost:11434", "An IP or a name is enough, like 192.168.1.20.")}
            <label className="field">
              <span>What kind of garden is this?</span>
              <select
                value={form.persona}
                onChange={(e) =>
                  set("persona", e.target.value as AlmanacT["persona"])
                }
              >
                <option value="business">
                  Business: meetings, 1:1s, projects, decisions
                </option>
                <option value="life" disabled>
                  Life: journal, workouts, food, events (coming soon)
                </option>
              </select>
              <small className="muted">
                The Gardener organizes notes, picks topics and writes reports to
                suit this.
              </small>
            </label>
            <McpSetup />
            {import.meta.env.DEV && (
              <>
            {text("google_base_url", "Google address (leave empty)", "", "Only for the demo services; empty means Google itself.")}
            <div className="demo-roots">
              <div>
                <strong>Try the roots without accounts</strong>
                <small className="muted">
                  Points Calendar, Jira and Confluence at the demo services on this computer (run <code>npm run demo:services</code>). Nothing leaves
                  your machine. Switch back by clearing the addresses below.
                </small>
              </div>
              <button
                onClick={async () => {
                  const demo = "http://127.0.0.1:4590";
                  const next = {
                    ...form,
                    google_client_id: "bloom-demo",
                    google_base_url: `${demo}/google`,
                    jira_base_url: demo,
                    jira_email: "you@example.com",
                    confluence_base_url: `${demo}/wiki`,
                  };
                  try {
                    await api.setSecret("jira_token", "demo-token");
                    await api.setSecret("google_client_secret", "demo-secret");
                    const saved = await api.saveAlmanac(next as AlmanacT);
                    setForm(saved);
                    onSaved(saved);
                    setMessage("Connecting the demo calendar…");
                    await api.connectGoogle();
                    setMessage("Demo services connected: Calendar, Jira and Confluence.");
                    refreshRoots();
                  } catch (e) {
                    setMessage(`Couldn't reach the demo services (is npm run demo:services running?): ${e}`);
                  }
                }}
              >
                Use the demo services
              </button>
            </div>

              </>
            )}
              </>
            )}
          </div>
        )}

        {tab === "settings" && (
          <div className="dialog-foot">
            <span className="muted">{message}</span>
            <button onClick={save}>Save</button>
          </div>
        )}
      </div>
    </div>
  );
}

/** How to let AI assistants (Claude Desktop, Claude Code…) search your garden. */
function McpSetup() {
  const [cmd, setCmd] = useState("");
  const [copied, setCopied] = useState("");
  useEffect(() => {
    api.mcpCommand().then(setCmd).catch(() => undefined);
  }, []);
  if (!cmd) return null;
  const desktop = JSON.stringify({ mcpServers: { "bloom-notes": { command: cmd, args: ["--mcp"] } } }, null, 2);
  const code = `claude mcp add bloom-notes -- "${cmd}" --mcp`;
  const copy = async (what: string, text: string) => {
    await navigator.clipboard.writeText(text);
    setCopied(what);
  };
  return (
    <fieldset className="mcp-setup">
      <legend>🔌 Let AI assistants search your garden (MCP)</legend>
      <p className="muted small-text">
        Assistants can search notes (with @person, #tag, is:open filters), read them, look up people and to-dos, and add a
        note to Unsorted. Nothing else is written, and it all stays on this Mac; whatever the assistant reads goes to its model.
      </p>
      <div className="mcp-snippet">
        <div className="chart-head">
          <strong className="small-text">Claude Code</strong>
          <button className="ghost small" onClick={() => copy("code", code)}>
            {copied === "code" ? "Copied" : "Copy"}
          </button>
        </div>
        <pre>{code}</pre>
      </div>
      <div className="mcp-snippet">
        <div className="chart-head">
          <strong className="small-text">Claude Desktop (claude_desktop_config.json)</strong>
          <button className="ghost small" onClick={() => copy("desktop", desktop)}>
            {copied === "desktop" ? "Copied" : "Copy"}
          </button>
        </div>
        <pre>{desktop}</pre>
      </div>
    </fieldset>
  );
}
