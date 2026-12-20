// What looking for people found: who was added, how many references were made,
// and the names only you can settle. All of it can be undone.

import { useState } from "react";
import { api } from "../lib/api";
import type { PeopleScan } from "../lib/types";

const many = (n: number, what: string) => `${n} ${what}${n === 1 ? "" : "s"}`;

export function PeopleFound({ scan, onChanged, onOpen }: { scan: PeopleScan; onChanged?: () => void; onOpen?: (id: string) => void }) {
  const [added, setAdded] = useState(scan.added);
  const [unsure, setUnsure] = useState(scan.unsure);
  const [all, setAll] = useState(false);
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState("");
  const [undone, setUndone] = useState(false);

  const act = async (f: () => Promise<void>) => {
    setBusy(true);
    setSaid("");
    try {
      await f();
      onChanged?.();
    } catch (e) {
      setSaid(`Couldn't do that: ${e}`);
    } finally {
      setBusy(false);
    }
  };

  if (undone) return <p className="status-line ok">● Undone. Your notes and People are as they were{said ? `, except: ${said}` : ""}.</p>;
  const shown = all ? added : added.slice(0, 12);
  return (
    <section className="insight-card people-found" aria-label="People found in your notes">
      <h3>👥 {scan.added.length ? `Added ${many(scan.added.length, "person").replace("persons", "people")}` : "Nobody new"}</h3>
      <p className="muted small-text">
        {scan.references
          ? `Made ${many(scan.references, "reference")} in ${many(scan.notes, "note")}${scan.known ? `, including to ${scan.known} you already had` : ""}. The words you wrote are the same.`
          : "No new references to make."}
      </p>
      {added.length > 0 && (
        <ul>
          {shown.map((p) => (
            <li key={p.id}>
              <span>
                {onOpen ? (
                  <button className="link-button" onClick={() => onOpen(p.id)}>
                    {p.name}
                  </button>
                ) : (
                  <strong>{p.name}</strong>
                )}
                <span className="muted small-text"> · {many(p.notes, "note")}</span>
              </span>
              <button
                className="ghost small"
                disabled={busy}
                title="Take them out of People, turn the references back into plain words, and don't add them again"
                onClick={() =>
                  void act(async () => {
                    await api.notAPerson(p.id);
                    setAdded((a) => a.filter((x) => x.id !== p.id));
                  })
                }
              >
                Not a person
              </button>
            </li>
          ))}
        </ul>
      )}
      {added.length > shown.length && (
        <button className="ghost small" onClick={() => setAll(true)}>
          Show all {added.length}
        </button>
      )}
      {unsure.length > 0 && (
        <details open={added.length === 0}>
          <summary>Not sure about {many(unsure.length, "name")}</summary>
          <ul>
            {unsure.map((u) => (
              <li key={u.name}>
                <span>
                  <strong>{u.name}</strong>
                  <span className="muted small-text"> · {u.shared ? "more than one person has this name, so it was left as it is" : u.line}</span>
                </span>
                {!u.shared && (
                  <button
                    className="ghost small"
                    disabled={busy}
                    onClick={() =>
                      void act(async () => {
                        await api.addPerson(u.name);
                        setUnsure((l) => l.filter((x) => x.name !== u.name));
                        setSaid(`Added ${u.name}.`);
                      })
                    }
                  >
                    Add
                  </button>
                )}
              </li>
            ))}
          </ul>
        </details>
      )}
      {said && <p className="muted small-text">{said}</p>}
      {(scan.references > 0 || scan.added.length > 0) && (
        <button
          className="ghost small"
          disabled={busy}
          onClick={() =>
            void act(async () => {
              await api.undoPeopleScan();
              setUndone(true);
            })
          }
        >
          Undo all of this
        </button>
      )}
    </section>
  );
}
