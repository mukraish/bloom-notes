// Locking the backup until each note is cleared: shows the recovery key to save before
// it turns on, or takes the key from another Mac.

import { useEffect, useState } from "react";
import { api } from "../lib/api";
import type { BackupPrivacy as Status } from "../lib/types";

/** Why a readable note waits when it links to a locked one (as the backend says it). */
const LINKED = "a link to a locked note";

export function BackupPrivacy({ on, onChange }: { on: boolean; onChange: (on: boolean) => void }) {
  const [status, setStatus] = useState<Status | null>(null);
  const [key, setKey] = useState<string | null>(null);
  const [step, setStep] = useState<"" | "choose" | "save" | "paste" | "own" | "off">("");
  const [typed, setTyped] = useState("");
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);
  const [again, setAgain] = useState("");

  useEffect(() => {
    api.backupPrivacy().then(setStatus).catch(() => undefined);
  }, [on, step]);

  // On, but with no key there's nothing to lock with, so nothing is sent.
  const ready = on && Boolean(status?.key);
  const [all, setAll] = useState(false);
  const settle = (f: Promise<unknown>) =>
    void f
      .then(() => api.backupPrivacy())
      .then(setStatus)
      .catch((e) => setError(String(e)));

  const close = () => {
    setStep("");
    setKey(null);
    setTyped("");
    setAgain("");
    setError("");
    setCopied(false);
  };
  const make = () =>
    api
      .newBackupKey()
      .then((k) => {
        setKey(k);
        setStep("save");
        setError("");
      })
      .catch((e) => setError(String(e)));

  return (
    <div className="backup-privacy">
      <label className="check">
        <input type="checkbox" checked={ready} onChange={() => setStep(ready ? "off" : "choose")} />
        <span>🔒 Lock everything in the backup until it's cleared</span>
      </label>
      <small className="muted">
        A note goes up readable only once the Gardener on this Mac has read it and found nothing sensitive, or you say it's fine. Change it, and it's checked again. Private notes, 1:1s, pictures, the Scratchpad and what you keep about people always stay locked. A note that links to a locked one waits too, since the link shows its title. On this Mac you can read everything.
      </small>
      {on && status && !status.key && step === "" && (
        <div className="card recovery-key">
          <strong>Nothing is backed up to GitHub until you save a key</strong>
          <div className="row-actions">
            <button className="small" onClick={() => setStep("choose")}>
              Save a key
            </button>
            <button className="ghost small" onClick={() => setStep("off")}>
              Back up without locking
            </button>
          </div>
        </div>
      )}
      {ready && status && (
        <details className="backup-waiting">
          <summary>
            {status.readable} {status.readable === 1 ? "note goes" : "notes go"} up readable
            {status.waiting.length > 0 && `, ${status.waiting.length} locked until ${status.waiting.length === 1 ? "it's" : "they're"} cleared`}
          </summary>
          {status.waiting.some(([, , why]) => !why) && <p className="muted small-text">The Gardener works through new ones by itself when it runs on this Mac. An online AI is never asked, so then it's up to you.</p>}
          <ul>
            {(all ? status.waiting : status.waiting.slice(0, 8)).map(([id, title, why]) => (
              <li key={id}>
                <span>
                  {title} <span className="muted small-text">· {why === LINKED ? "links to a locked note, so its title would show" : why ? `looks like ${why}` : "not checked yet"}</span>
                </span>
                <span className="row-actions">
                  <button className="ghost small" title="Anyone with access to the repository can read it" onClick={() => settle(api.clearSensitive(id))}>
                    It's fine
                  </button>
                  <button className="ghost small" onClick={() => settle(api.setPrivate(id, true))}>
                    🔒 Make private
                  </button>
                </span>
              </li>
            ))}
          </ul>
          {!all && status.waiting.length > 8 && (
            <button className="link-button small-text" onClick={() => setAll(true)}>
              Show all {status.waiting.length}
            </button>
          )}
          {status.addresses > 0 && (
            <p className="muted small-text">
              {status.addresses} readable {status.addresses === 1 ? "note keeps" : "notes keep"} people's email addresses, from a meeting invite or a mention. Anyone who can read the repository sees them too.
            </p>
          )}
          <p className="muted small-text">
            Sharing the repository? People see the readable notes, and only a list of locked files for the rest. Never give out this key: it opens everything. On a personal GitHub account, anyone you add can also change the repository; for read-only, put it in a GitHub organization and give them the Read role.
          </p>
        </details>
      )}

      {step === "choose" && (
        <div className="card recovery-key">
          <strong>{on && status?.key ? "Change the key" : "The key that locks your backup"}</strong>
          <p className="muted small-text">
            Bloom keeps it in this Mac's Keychain to lock each backup, and never shows it. Keep your own copy: you need it on a new Mac, and nobody can open these notes without it.
            {on && status?.key && " Your other Macs will need the new one."}
          </p>
          <div className="row-actions">
            <button className="small" onClick={() => setStep("own")}>
              Use a key from my password manager
            </button>
            <button className="ghost small" onClick={() => void make()}>
              Let Bloom make one
            </button>
            <button className="ghost small" onClick={close}>
              Cancel
            </button>
          </div>
        </div>
      )}

      {step === "save" && key && (
        <div className="card recovery-key">
          <strong>Save this key in your password manager now</strong>
          <code>{key}</code>
          <p className="muted small-text">It's shown this once. If you lose this Mac and the key, nobody can open these notes from the backup: not GitHub, not Bloom, not you.</p>
          <div className="row-actions">
            <button className="ghost small" onClick={() => void navigator.clipboard.writeText(key).then(() => setCopied(true))}>
              {copied ? "Copied" : "Copy"}
            </button>
            <button
              className="small"
              onClick={() =>
                void api
                  .keepBackupKey(key)
                  .then(() => {
                    onChange(true);
                    close();
                  })
                  .catch((e) => setError(String(e)))
              }
            >
              I’ve saved it: {on && status?.key ? "use it" : "turn on"}
            </button>
            <button className="ghost small" onClick={close}>
              Cancel
            </button>
          </div>
        </div>
      )}

      {step === "own" && (
        <form
          className="card recovery-key"
          onSubmit={(e) => {
            e.preventDefault();
            if (typed.trim() !== again.trim()) return setError("Those two aren’t the same.");
            setError("");
            void api
              .chooseBackupPassphrase(typed)
              .then(() => {
                onChange(true);
                close();
              })
              .catch((x) => setError(String(x)));
          }}
        >
          <strong>Your own key</strong>
          <p className="muted small-text">
            Have your password manager make a password of 20 characters or more and paste it here, or use four or more words picked at random. Anyone with a copy of the backup can guess as often as they like, so a quote or a name is not enough.
          </p>
          <label className="field">
            <span>Key</span>
            <input type="password" autoComplete="new-password" value={typed} onChange={(e) => setTyped(e.target.value)} />
          </label>
          <label className="field">
            <span>Once more</span>
            <input type="password" autoComplete="new-password" value={again} onChange={(e) => setAgain(e.target.value)} />
          </label>
          <div className="row-actions">
            <button className="small" type="submit" disabled={!typed.trim() || !again.trim()}>
              {on && status?.key ? "Change to this" : "Use this: turn on"}
            </button>
            <button className="ghost small" type="button" onClick={close}>
              Cancel
            </button>
          </div>
        </form>
      )}

      {step === "paste" && (
        <div className="card recovery-key">
          <label className="field">
            <span>The key this backup was locked with</span>
            <input value={typed} type="password" placeholder="From your password manager" spellCheck={false} onChange={(e) => setTyped(e.target.value)} />
          </label>
          <div className="row-actions">
            <button
              className="small"
              disabled={!typed.trim()}
              onClick={() =>
                void api
                  .useBackupKey(typed)
                  .then(() => {
                    onChange(true);
                    close();
                  })
                  .catch((e) => setError(String(e)))
              }
            >
              Use this key
            </button>
            <button className="ghost small" onClick={close}>
              Cancel
            </button>
          </div>
        </div>
      )}

      {step === "off" && (
        <div className="card recovery-key">
          <strong>Back up every note, private ones too, so anyone with access to the repository can read them?</strong>
          <div className="row-actions">
            <button
              className="small"
              onClick={() => {
                onChange(false);
                close();
              }}
            >
              Turn locking off
            </button>
            <button className="ghost small" onClick={close}>
              Keep it on
            </button>
          </div>
        </div>
      )}

      {step === "" && (
        <div className="row-actions">
          {ready && (
            <button className="link-button small-text" onClick={() => setStep("choose")}>
              Change the key
            </button>
          )}
          {(!status?.key || status.locked > 0) && (
            <button className="link-button small-text" onClick={() => setStep("paste")}>
              I have a key from another Mac
            </button>
          )}
        </div>
      )}
      {error && <p className="warn small-text">{error}</p>}
      {status && status.locked > 0 && <p className="warn small-text">{status.locked} encrypted {status.locked === 1 ? "note" : "notes"} in this backup can’t be opened until you add its recovery key.</p>}
      {status && status.exposed > 0 && (
        <p className="warn small-text">
          Earlier backups already hold {status.exposed} private {status.exposed === 1 ? "file" : "files"} in readable form, and a repository keeps its history. Encryption covers backups from now on. The setup guide says how to start a fresh one.
        </p>
      )}
    </div>
  );
}
