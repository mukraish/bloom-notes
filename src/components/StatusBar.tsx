import type { GardenerStatus } from "../lib/types";
import { formatTime } from "../lib/format";
import { openExternal } from "../lib/api";

export function StatusBar({ status, onSync, onTend, onGardener }: { status: GardenerStatus | null; onSync: () => void; onTend: () => void; onGardener: () => void }) {
  if (!status) return <footer className="status-bar" />;
  const icon = { idle: "🪴", tending: "🌀", offline: "🔌", error: "⚠️" }[status.state];
  return (
    <footer className="status-bar">
      <button
        className={`status-item ${status.state === "offline" ? "offline" : ""}`}
        onClick={status.state === "offline" ? onGardener : onTend}
        title={status.state === "offline" ? "Summaries, suggestions and answers wait until it's back; writing notes works as usual. Click for the Gardener's settings." : "Tidy the whole garden now"}
      >
        {icon} {status.message}
        {status.last_tended && status.state === "idle" && <span className="muted"> · last {formatTime(status.last_tended, true)}</span>}
      </button>
      <button className="status-item" onClick={onSync} title="Back up to GitHub now">
        {status.sync_state === "syncing" ? "🔄" : status.sync_state === "error" ? "⚠️" : "☁️"} {status.sync_message}
        {status.last_sync && <span className="muted"> · {formatTime(status.last_sync, true)}</span>}
      </button>
      {status.update && (
        <button className="status-item update" onClick={() => openExternal(status.update!.url)} title="Opens the release page, where the download is. Your notes and settings stay as they are.">
          ⬆️ Bloom {status.update.version} is available
        </button>
      )}
    </footer>
  );
}
