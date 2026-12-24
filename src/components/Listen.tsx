// 🎙 Transcribing a meeting: the statement when you first turn it on, the
// offer when a call starts, the "Currently transcribing" strip on every page,
// and, in the note, suggestions as they come and the outcomes at the end.
// The words themselves are never kept (see src-tauri/src/listen.rs).

import { addItem, addSummary } from "../editor/meetingSection";
import { useCallback, useEffect, useRef, useState } from "react";
import type { Editor } from "@tiptap/core";
import { api, onBackendEvent } from "../lib/api";
import { groups, total } from "../lib/listen";
import type { Almanac, ListenItem, ListenOutcome, ListenSettings as Settings, ListenStatus, Seed } from "../lib/types";

export const LISTEN_DEFAULTS: Settings = { on: false, prompt: "ask", call_audio: true, service: "local", model: "" };

/** Starts transcribing into a note (or the meeting on now). */
export const startListening = (id: string | null) => window.dispatchEvent(new CustomEvent("bloom:listen", { detail: id }));

function useListening() {
  const [status, setStatus] = useState<ListenStatus | null>(null);
  const load = useCallback(() => void api.listenStatus().then(setStatus).catch(() => undefined), []);
  useEffect(() => {
    load();
    const off = onBackendEvent("listen-changed", load);
    return () => void off.then((f) => f());
  }, [load]);
  return status;
}

function Statement({ service }: { service: Settings["service"] }) {
  return (
    <ul className="listen-facts">
      <li>
        <strong>Tell people.</strong> Bloom doesn't announce itself to the others on a call. Many places and workplaces require that everyone knows, or agrees. That's up to you.
      </li>
      <li>
        <strong>Nothing said is kept.</strong> Audio is never saved. The words stay in memory until the Gardener has read them, about a minute, and are then thrown away. Only what the Gardener noted from them is kept: a summary, key points, to-dos, decisions and open questions.
      </li>
      <li>
        {service === "local" ? (
          <>
            <strong>Speech becomes text on this Mac.</strong> Nothing goes to a speech service.
          </>
        ) : (
          <>
            <strong>Audio is sent to the speech service you chose,</strong> in short pieces. Its own rules apply to what it keeps.
          </>
        )}{" "}
        The text is then read by the same AI as your notes.
      </li>
      <li>
        <strong>It will mishear.</strong> Check the outcomes before you rely on them.
      </li>
    </ul>
  );
}

/** Everything about transcribing that isn't in a note. */
export function Listening({ almanac, onAlmanac, openSeed, onOpen, notify }: { almanac: Almanac | null; onAlmanac: (a: Almanac) => void; openSeed: string | null; onOpen: (s: Seed) => void; notify: (m: string) => void }) {
  const status = useListening();
  // Waiting for you to read the statement: which note to start in afterwards.
  const [asking, setAsking] = useState<{ id: string | null } | null>(null);
  const [offer, setOffer] = useState<string | null>(null);
  const [hidden, setHidden] = useState("");
  const [, tick] = useState(0);
  useEffect(() => {
    if (!status) return;
    const t = window.setInterval(() => tick((n) => n + 1), 15_000);
    return () => window.clearInterval(t);
  }, [status]);

  const settings = { ...LISTEN_DEFAULTS, ...almanac?.listen };
  const change = async (patch: Partial<Settings>) => {
    if (!almanac) return;
    onAlmanac(await api.saveAlmanac({ ...almanac, listen: { ...settings, ...patch } }));
  };
  const begin = async (id: string | null) => {
    setOffer(null);
    try {
      const note = await api.listenNote(id ?? openSeed);
      onOpen(note);
      await api.listenStart(note.id);
    } catch (e) {
      notify(String(e));
    }
  };
  const start = (id: string | null) => (settings.on ? void begin(id) : setAsking({ id }));
  const latest = useRef({ start, settings });
  latest.current = { start, settings };

  useEffect(() => {
    const go = (e: Event) => latest.current.start((e as CustomEvent<string | null>).detail);
    window.addEventListener("bloom:listen", go);
    const subs = [
      onBackendEvent("listen-prompt", (p) => {
        const { app, start: now } = p as { app?: string; start?: boolean };
        if (now) latest.current.start(null);
        else setOffer(app ?? "An app");
      }),
      onBackendEvent("listen-failed", (why) => notify(String(why))),
    ];
    return () => {
      window.removeEventListener("bloom:listen", go);
      subs.forEach((s) => void s.then((off) => off()));
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const mins = status ? Math.max(0, Math.floor((Date.now() - Date.parse(status.started)) / 60_000)) : 0;
  return (
    <>
      {status && hidden !== status.started && (
        <div className={`listen-strip ${status.state}`} role="status">
          <span className="listen-dot" aria-hidden />
          <span className="listen-strip-text">
            <strong>{{ starting: "Getting ready to transcribe", on: "Currently transcribing", finishing: "Noting the outcomes of", waiting: "Couldn't finish" }[status.state]}</strong>{" "}
            <button className="link-button" onClick={() => void api.loadSeed(status.seed_id).then(onOpen)}>
              {status.title}
            </button>
            {status.state === "on" && <span className="muted"> · {mins ? `${mins} min` : "just started"} · {status.call ? "you and the call" : "your microphone"}</span>}
          </span>
          {(status.state === "on" || status.state === "starting") && (
            <>
              <button className="small" onClick={() => void api.listenStop()}>
                Stop
              </button>
              <button className="ghost small" title="Keeps transcribing. 🎙 stays in the bar at the bottom." onClick={() => setHidden(status.started)}>
                Hide this
              </button>
            </>
          )}
        </div>
      )}
      {status && hidden === status.started && (
        <button className="listen-mini" title="Currently transcribing. Click to show" onClick={() => setHidden("")}>
          <span className="listen-dot" aria-hidden /> 🎙
        </button>
      )}
      {offer && !status && (
        <div className="listen-offer" role="alertdialog" aria-label="Transcribe this meeting?">
          <strong>🎙 {offer} is using your microphone</strong>
          <span>Transcribe this meeting? You'll get what was agreed and decided, not a transcript.</span>
          <span className="row-actions">
            <button className="small" onClick={() => start(null)}>
              Transcribe
            </button>
            <button className="ghost small" onClick={() => setOffer(null)}>
              Not this one
            </button>
          </span>
          <span className="row-actions small-text">
            Don't ask again:
            <button className="link-button" onClick={() => void change({ prompt: "always" }).then(() => start(null))}>
              always transcribe
            </button>
            <button
              className="link-button"
              onClick={() => {
                setOffer(null);
                void change({ prompt: "never" });
              }}
            >
              never offer
            </button>
          </span>
        </div>
      )}
      {asking && (
        <div className="overlay" onClick={() => setAsking(null)}>
          <div className="dialog listen-consent" role="dialog" aria-label="Turn on transcribing" onClick={(e) => e.stopPropagation()}>
            <h2>🎙 Turn on transcribing?</h2>
            <Statement service={settings.service} />
            <p className="muted small-text">macOS will ask to let Bloom use the microphone, and to hear other apps for the far side of a call. Turn it off any time in Settings.</p>
            <span className="row-actions">
              <button
                onClick={async () => {
                  const { id } = asking;
                  setAsking(null);
                  await change({ on: true });
                  await begin(id);
                }}
              >
                I understand, turn it on
              </button>
              <button className="ghost" onClick={() => setAsking(null)}>
                Not now
              </button>
            </span>
          </div>
        </div>
      )}
    </>
  );
}

/** In the note being transcribed: suggestions as they come, then the outcomes. */
export function ListenPanel({ seedId, editor, notify }: { seedId: string; editor: Editor; notify: (m: string) => void }) {
  const all = useListening();
  const status = all?.seed_id === seedId ? all : null;
  const [outcome, setOutcome] = useState<ListenOutcome | null>(null);
  const [picked, setPicked] = useState<Set<number>>(new Set());
  const [keepSummary, setKeepSummary] = useState(true);
  const here = Boolean(status);
  useEffect(() => {
    if (here) return setOutcome(null);
    let live = true;
    void api
      .listenOutcome(seedId)
      .then((o) => {
        if (!live) return;
        setOutcome(o);
        setPicked(new Set(o?.items.filter((i) => i.state === "new").map((i) => i.id)));
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [seedId, here]);

  // Into the note's "From the meeting" section, each in its group, without
  // taking the cursor from where you're typing.
  const add = (i: ListenItem) => {
    addItem(editor, i);
    void api.listenDecide(i.id, "added");
  };

  if (status) {
    const fresh = status.items.filter((i) => i.state === "new");
    return (
      <section className="listen-panel" aria-live="polite">
        <div className="listen-panel-head">
          <strong>🎙 {status.state === "finishing" ? "Noting the outcomes…" : status.state === "waiting" ? "Not finished" : "Listening"}</strong>
          {status.state === "on" && <span className="listen-last muted small-text">{status.last || "Nothing heard yet"}</span>}
        </div>
        {status.message && <p className="small-text listen-message">{status.message}</p>}
        {(status.so_far?.length ?? 0) > 0 && (
          <div className="listen-so-far">
            <span className="route-label">So far</span>
            <ul>
              {status.so_far!.slice(-4).map((g, k) => (
                <li key={k}>{g}</li>
              ))}
            </ul>
          </div>
        )}
        {status.state === "waiting" && (
          <span className="row-actions">
            <button className="small" onClick={() => void api.listenRetry()}>
              Try again
            </button>
            <button className="ghost small" onClick={() => void api.listenDiscard()}>
              Throw it away
            </button>
          </span>
        )}
        {fresh.map((i) => (
          <Suggestion key={i.id} item={i}>
            <button className="small" onClick={() => add(i)}>
              Add
            </button>
            <button className="ghost small" onClick={() => void api.listenDecide(i.id, "dismissed")}>
              No
            </button>
          </Suggestion>
        ))}
        {status.state === "on" && fresh.length === 0 && <p className="muted small-text">Every 20 seconds or so, key points, to-dos, decisions and questions show up here as the Gardener catches them. Adding one puts it in the note. A summary comes when it ends.</p>}
      </section>
    );
  }
  if (!outcome) return null;
  const done = async () => {
    await api.listenOutcomeDone(outcome.id);
    setOutcome(null);
  };
  const chosen = outcome.items.filter((i) => picked.has(i.id));
  const withSummary = Boolean(outcome.summary) && keepSummary;
  return (
    <section className="listen-panel">
      <div className="listen-panel-head">
        <strong>🎙 From this meeting</strong>
        <span className="muted small-text">{total(outcome)}</span>
      </div>
      {outcome.summary && (
        <div className="listen-group">
          <h3>Summary</h3>
          <label className="listen-item">
            <input type="checkbox" checked={keepSummary} onChange={() => setKeepSummary(!keepSummary)} />
            <span>{outcome.summary}</span>
          </label>
        </div>
      )}
      {groups(outcome).map((g) => (
        <div key={g.title} className="listen-group">
          <h3>
            {g.title} · {g.items.length}
          </h3>
          {g.items.map((i) => (
            <label key={i.id} className="listen-item">
              <input
                type="checkbox"
                disabled={i.state === "added"}
                checked={picked.has(i.id) || i.state === "added"}
                onChange={() =>
                  setPicked((p) => {
                    const n = new Set(p);
                    if (!n.delete(i.id)) n.add(i.id);
                    return n;
                  })
                }
              />
              <span>
                {i.who && i.who !== "me" && <strong>{i.who}: </strong>}
                {i.text}
                {i.due && <span className="muted small-text"> · by {i.due}</span>}
                {i.state === "added" && <span className="muted small-text"> · in the note</span>}
              </span>
            </label>
          ))}
        </div>
      ))}
      <span className="row-actions">
        {(chosen.length > 0 || withSummary) && (
          <button
            className="small"
            onClick={async () => {
              if (withSummary) addSummary(editor, outcome.summary);
              for (const i of chosen) addItem(editor, i);
              await Promise.all(chosen.map((i) => api.listenDecide(i.id, "added").catch(() => undefined)));
              await done();
              notify("Added to the note, under “From the meeting”.");
            }}
          >
            {chosen.length ? `Add ${withSummary ? "the summary and " : ""}${chosen.length} to the note` : "Add the summary to the note"}
          </button>
        )}
        <button className="ghost small" onClick={() => void done()}>
          {chosen.length || withSummary ? "Discard" : "Done"}
        </button>
      </span>
    </section>
  );
}

const ICON: Record<ListenItem["kind"], string> = { todo: "☐", decision: "⚖️", question: "❓", point: "📌" };

function Suggestion({ item, children }: { item: ListenItem; children: React.ReactNode }) {
  return (
    <div className="listen-item">
      <span>
        <span aria-label={item.kind}>{ICON[item.kind]}</span> {item.who && <strong>{item.who === "me" ? "You" : item.who}: </strong>}
        {item.text}
        {item.due && <span className="muted small-text"> · by {item.due}</span>}
      </span>
      <span className="row-actions">{children}</span>
    </div>
  );
}

/** The Almanac's section. */
export function ListenSettings({ form, set, secrets, setSecret }: { form: Almanac; set: <K extends keyof Almanac>(k: K, v: Almanac[K]) => void; secrets: Record<string, string>; setSecret: (name: string, v: string) => void }) {
  const l = { ...LISTEN_DEFAULTS, ...form.listen };
  const change = (patch: Partial<Settings>) => set("listen", { ...l, ...patch });
  return (
    <>
      <h3 id="transcribing">🎙 Transcribing meetings</h3>
      <label className="check-row">
        <input type="checkbox" checked={l.on} onChange={(e) => change({ on: e.target.checked })} /> Turn meetings into notes as they happen: a summary, key points, to-dos and decisions
      </label>
      {l.on && (
        <>
          <Statement service={l.service} />
          <label className="field">
            <span>When a call starts (another app uses the microphone)</span>
            <select value={l.prompt} onChange={(e) => change({ prompt: e.target.value as Settings["prompt"] })}>
              <option value="ask">Ask me whether to transcribe</option>
              <option value="always">Always transcribe, and show that it is</option>
              <option value="never">Do nothing: I'll start it myself</option>
            </select>
          </label>
          <label className="check-row">
            <input type="checkbox" checked={l.call_audio} onChange={(e) => change({ call_audio: e.target.checked })} /> Hear the other side of a call too, to tell what you agreed to from what others did
          </label>
          <label className="field">
            <span>Turn speech into text with</span>
            <select value={l.service} onChange={(e) => change({ service: e.target.value as Settings["service"] })}>
              <option value="local">This Mac (private; needs macOS 26)</option>
              <option value="openai">OpenAI (audio is sent to them)</option>
              <option value="compatible">Another server with an OpenAI-style API</option>
            </select>
          </label>
          {l.service !== "local" && (
            <>
              {l.service === "compatible" && form.cloud && (
                <label className="field">
                  <span>Server address</span>
                  <input value={form.cloud.compatible_url} placeholder="http://localhost:8000/v1" onChange={(e) => set("cloud", { ...form.cloud!, compatible_url: e.target.value })} />
                </label>
              )}
              <label className="field">
                <span>API key</span>
                <input type="password" autoComplete="off" value={secrets[`${l.service}_api_key`] ?? ""} placeholder="Leave empty to keep the one you saved" onChange={(e) => setSecret(`${l.service}_api_key`, e.target.value)} />
                <small className="muted">Kept in your Mac's Keychain. The same key as the Gardener's, if you use this service for both.</small>
              </label>
              <label className="field">
                <span>Speech model</span>
                <input value={l.model} placeholder="whisper-1" onChange={(e) => change({ model: e.target.value })} />
              </label>
            </>
          )}
        </>
      )}
    </>
  );
}
