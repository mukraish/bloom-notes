import { useIsPrivate } from "../lib/privateNotes";

/** 🔒 before a private note's title, wherever notes are listed. */
export function PrivateMark({ id }: { id: string | undefined }) {
  return useIsPrivate(id) ? (
    <span className="private-mark" title="Private: only for you. Never in reports, talking points, ideas or online AI." aria-label="Private">
      🔒
    </span>
  ) : null;
}
