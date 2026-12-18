// 🏢 Brings in who's who from a company directory: Slack, Google Workspace, or
// anything pasted (a spreadsheet, an HR export, an email signature). It shows
// what would change, and changes only what you tick.

import { useEffect, useState } from "react";
import { api } from "../lib/api";
import type { DirectoryRow } from "../lib/types";

export function DirectoryImport({ onDone, onClose, notify }: { onDone: () => void; onClose: () => void; notify: (m: string) => void }) {
  const [from, setFrom] = useState<"paste" | "slack" | "google">("paste");
  const [text, setText] = useState("");
  const [token, setToken] = useState("");
  const [ready, setReady] = useState<Record<string, boolean>>({});
  const [busy, setBusy] = useState(false);
  const [rows, setRows] = useState<DirectoryRow[] | null>(null);
  const [picked, setPicked] = useState<Set<number>>(new Set());
  const [query, setQuery] = useState("");
  useEffect(() => void api.directoryReady().then(setReady).catch(() => undefined), []);

  const read = async (f: () => Promise<DirectoryRow[]>) => {
    setBusy(true);
    try {
      const got = await f();
      setRows(got);
      // People you know are ticked; anyone else is your choice.
      setPicked(new Set(got.flatMap((r, i) => (r.known_as ? [i] : []))));
      setReady(await api.directoryReady());
    } catch (e) {
      notify(String(e));
    } finally {
      setBusy(false);
    }
  };
  const readSlack = () =>
    read(async () => {
      if (token.trim()) {
        await api.setSecret("slack_token", token.trim());
        setToken("");
      }
      return api.directorySlack();
    });
  const apply = async () => {
    if (!rows) return;
    setBusy(true);
    try {
      const n = await api.directoryApply(rows.filter((_, i) => picked.has(i)).map((r) => r.entry));
      notify(`Updated ${n} ${n === 1 ? "person" : "people"}. 🧑‍🌾`);
      onDone();
    } catch (e) {
      notify(String(e));
    } finally {
      setBusy(false);
    }
  };
  const toggle = (is: number[], on: boolean) =>
    setPicked((p) => {
      const n = new Set(p);
      for (const i of is) if (on) n.add(i);
      else n.delete(i);
      return n;
    });

  const q = query.trim().toLowerCase();
  const list = (rows ?? []).map((r, i) => ({ r, i })).filter(({ r }) => !q || [r.entry.name, r.entry.title, r.entry.department, r.entry.manager].some((t) => t.toLowerCase().includes(q)));
  const part = (title: string, items: typeof list) =>
    items.length > 0 && (
      <div className="dir-part">
        <label className="dir-part-head">
          <input type="checkbox" checked={items.every(({ i }) => picked.has(i))} onChange={(e) => toggle(items.map(({ i }) => i), e.target.checked)} />
          <strong>
            {title} · {items.length}
          </strong>
        </label>
        {items.slice(0, 200).map(({ r, i }) => (
          <label key={i} className="dir-row">
            <input type="checkbox" checked={picked.has(i)} onChange={(e) => toggle([i], e.target.checked)} />
            <span>
              <strong>{r.known_as ?? r.entry.name}</strong>
              {r.changes.map((c) => (
                <span key={c.field} className="dir-change">
                  <span className="muted">{c.field}:</span> {c.from && <s className="muted">{c.from}</s>} {c.to}
                </span>
              ))}
            </span>
          </label>
        ))}
        {items.length > 200 && <p className="muted small-text">And {items.length - 200} more. Search to see them; ticking the heading ticks them all.</p>}
      </div>
    );

  return (
    <section className="insight-card dir-import">
      <div className="chart-head">
        <h3>🏢 Import who's who</h3>
        <button className="ghost small" onClick={onClose} aria-label="Close">
          ✕
        </button>
      </div>
      {!rows ? (
        <>
          <div className="segmented" role="radiogroup" aria-label="Where from">
            {(
              [
                ["paste", "📋 Paste"],
                ["slack", "Slack"],
                ["google", "Google Workspace"],
              ] as const
            ).map(([k, label]) => (
              <button key={k} role="radio" aria-checked={from === k} className={from === k ? "on" : ""} onClick={() => setFrom(k)}>
                {label}
              </button>
            ))}
          </div>
          {from === "paste" && (
            <>
              <p className="muted small-text">
                Rows from a spreadsheet or an HR export, with headings (Name, Email, Title, Department, Manager, Products…). Or an email signature, an introduction, an org chart in words: the Gardener reads those.
              </p>
              <textarea rows={7} value={text} onChange={(e) => setText(e.target.value)} placeholder={"Name, Title, Department, Manager\nSam Lee, Staff Engineer, Platform, Maria Chen"} />
              <span className="row-actions">
                <button disabled={busy || !text.trim()} onClick={() => void read(() => api.directoryPasted(text))}>
                  {busy ? "Reading…" : "Read it"}
                </button>
                <label className="file-pick">
                  or choose a .csv file{" "}
                  <input type="file" accept=".csv,.tsv,.txt,text/csv,text/plain" onChange={(e) => void e.target.files?.[0]?.text().then(setText)} />
                </label>
              </span>
            </>
          )}
          {from === "slack" && (
            <>
              <p className="muted small-text">
                Needs a Slack token that can read people (<code>users:read</code>, <code>users:read.email</code>, and <code>users.profile:read</code> for department and manager). Create an app at api.slack.com/apps, add those under OAuth &amp;
                Permissions, and install it; your workspace may need an admin to approve it. The token is kept in your Mac's Keychain.
              </p>
              <input type="password" autoComplete="off" value={token} onChange={(e) => setToken(e.target.value)} placeholder={ready.slack ? "Saved. Paste a new one to replace it" : "xoxp-… or xoxb-…"} />
              <span className="row-actions">
                <button disabled={busy || !(ready.slack || token.trim())} onClick={() => void readSlack()}>
                  {busy ? "Reading Slack…" : "Read Slack"}
                </button>
              </span>
            </>
          )}
          {from === "google" && (
            <>
              <p className="muted small-text">
                Reads your company's directory with the Google app you set up for Calendar. It's a separate permission: the People API has to be on for that app, and your company has to share its directory. Your browser opens to ask the first time.
              </p>
              <span className="row-actions">
                <button disabled={busy} onClick={() => void read(api.directoryGoogle)}>
                  {busy ? "Waiting for Google…" : ready.google ? "Read the directory" : "Connect and read"}
                </button>
              </span>
            </>
          )}
        </>
      ) : (
        <>
          <p className="muted small-text">{rows.length ? "Tick who to update. Blank fields never replace what you've written." : "Nothing new: everyone there is up to date already."}</p>
          {rows.length > 12 && <input className="search-input" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Find someone in the list…" />}
          <div className="dir-list">
            {part("People you know", list.filter(({ r }) => r.known_as))}
            {part("Others in the directory", list.filter(({ r }) => !r.known_as))}
          </div>
          <span className="row-actions">
            <button disabled={busy || !picked.size} onClick={() => void apply()}>
              Update {picked.size}
            </button>
            <button className="ghost" onClick={() => setRows(null)}>
              Back
            </button>
          </span>
        </>
      )}
    </section>
  );
}
