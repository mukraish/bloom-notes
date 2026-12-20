// Picks what the Gardener should look at: everything, or one bed, theme or person.

import { useEffect, useState } from "react";
import { api } from "../lib/api";
import type { GardenTree, Scope } from "../lib/types";

export interface PickedScope {
  scope: Scope;
  label: string;
}

export const EVERYTHING: PickedScope = { scope: { kind: "all" }, label: "everything" };

export function ScopePick({ tree, value, onChange }: { tree: GardenTree | null; value: PickedScope; onChange: (s: PickedScope) => void }) {
  const [themes, setThemes] = useState<string[]>([]);
  const [people, setPeople] = useState<{ id: string; name: string }[]>([]);
  useEffect(() => {
    api.themes().then((t) => setThemes(t.map((x) => x.slug))).catch(() => undefined);
    api.farmers().then((f) => setPeople(f.people.map((p) => ({ id: p.farmer.id, name: p.farmer.name })))).catch(() => undefined);
  }, []);
  const beds = (tree?.plots ?? []).flatMap((p) => p.beds.map((b) => ({ key: `${p.slug}/${b.slug}`, label: `${p.title} / ${b.title}` })));
  const key = value.scope.kind === "all" ? "all" : `${value.scope.kind}:${value.scope.id}`;
  return (
    <label className="scope-pick">
      About
      <select
        value={key}
        onChange={(e) => {
          const [kind, ...rest] = e.target.value.split(":");
          if (kind === "all") return onChange(EVERYTHING);
          onChange({ scope: { kind, id: rest.join(":") } as Scope, label: e.target.selectedOptions[0].textContent?.trim() ?? rest.join(":") });
        }}
      >
        <option value="all">Everything</option>
        {beds.length > 0 && <optgroup label="Topics">{beds.map((b) => <option key={b.key} value={`bed:${b.key}`}>{b.label}</option>)}</optgroup>}
        {themes.length > 0 && <optgroup label="Tags">{themes.slice(0, 30).map((t) => <option key={t} value={`theme:${t}`}>#{t}</option>)}</optgroup>}
        {people.length > 0 && <optgroup label="People">{people.map((p) => <option key={p.id} value={`farmer:${p.id}`}>@{p.name}</option>)}</optgroup>}
      </select>
    </label>
  );
}
