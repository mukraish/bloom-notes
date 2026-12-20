// Bring an Obsidian vault into the garden: a folder on this computer, or a
// git repository (cloned with your own git sign-in, then thrown away).

import { useState } from "react";
import { api } from "../lib/api";
import type { ImportReport } from "../lib/types";
import { PeopleFound } from "./PeopleFound";

export function ObsidianImport() {
  const [source, setSource] = useState("");
  const [busy, setBusy] = useState(false);
  const [report, setReport] = useState<ImportReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const isRepo = /^(https?:\/\/|ssh:\/\/|git@)/.test(source.trim());

  const run = async () => {
    setBusy(true);
    setError(null);
    setReport(null);
    try {
      setReport(await api.importObsidian(source.trim()));
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="obsidian-import">
      <h3>Import from Obsidian</h3>
      <small className="muted">
        A vault folder (like <code>~/Documents/Vault</code>) or its git repository (like <code>git@github.com:you/vault.git</code>). Notes land in
        Unsorted with their [[links]], tags and pictures, and the Gardener sorts them into topics. Your vault isn't changed, and importing again skips
        notes you already have. People named in your notes are added to People and linked; you can undo that.
      </small>
      <div className="row">
        <input
          value={source}
          onChange={(e) => setSource(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && source.trim() && !busy && run()}
          placeholder="~/Documents/Vault  or  https://github.com/you/vault.git"
          aria-label="Obsidian vault folder or git repository"
          style={{ flex: 1 }}
        />
        <button onClick={run} disabled={!source.trim() || busy}>
          {busy ? (isRepo ? "Cloning, then looking for people…" : "Importing, then looking for people…") : isRepo ? "Clone and import" : "Import"}
        </button>
      </div>
      {report && (
        <div className="status-line ok">
          ● Imported {report.imported} {report.imported === 1 ? "note" : "notes"}
          {report.attachments ? `, ${report.attachments} pictures` : ""}
          {report.skipped ? ` · skipped ${report.skipped} (empty or already here)` : ""}. They're in Unsorted; the Gardener will sort them.
          {report.folders.length > 0 && <div className="muted">From: {report.folders.slice(0, 6).join(", ")}{report.folders.length > 6 ? "…" : ""}</div>}
        </div>
      )}
      {report && <PeopleFound scan={report.people} />}
      {error && <div className="status-line warn">● {error}</div>}
    </div>
  );
}
