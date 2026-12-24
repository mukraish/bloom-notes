// Which notes are private, so every list can mark them with a lock. Kept from
// the garden tree, which lists every note, each time it's loaded.

import { useSyncExternalStore } from "react";
import type { GardenTree, SeedSummary } from "./types";

let ids = new Set<string>();
const listeners = new Set<() => void>();

export function notePrivacy(tree: GardenTree) {
  const all: SeedSummary[] = [...tree.seedbed, ...tree.plots.flatMap((p) => p.beds.flatMap((b) => b.seeds ?? []))];
  const next = new Set(all.filter((s) => s.private).map((s) => s.id));
  if (next.size === ids.size && [...next].every((id) => ids.has(id))) return;
  ids = next;
  listeners.forEach((l) => l());
}

/** A note just made private, or not, before the tree is loaded again. */
export function markPrivate(id: string, on: boolean) {
  if (ids.has(id) === on) return;
  ids = new Set(ids);
  if (on) ids.add(id);
  else ids.delete(id);
  listeners.forEach((l) => l());
}

export function useIsPrivate(id: string | undefined): boolean {
  const set = useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => ids,
  );
  return id ? set.has(id) : false;
}
