// The Bloom Notes recap: click the name in the sidebar for a seasonal scene
// (snow in winter, leaves in autumn, petals in spring, butterflies and
// fireflies in summer) and everything you've grown so far. The meadow grows
// one flower per month; click flowers to see just those months. Now and then
// a bee drops by, and a ladybug wanders past.

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { api } from "../lib/api";
import { MINUTES_SAVED, duration, recap, type RecapStats } from "../lib/recap";
import type { RecapData } from "../lib/types";
import { farmClock } from "./IsoValley";
import { mix, skyAt } from "../lib/sky";

type Season = "spring" | "summer" | "autumn" | "winter";

const reduceMotion = () => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;

/** Sky, hills and flowers for each season; night swaps the sky. */
const PALETTE: Record<Season, { sky: [string, string, string]; hills: [string, string, string]; petals: string[]; ground: string }> = {
  spring: { sky: ["#bfe3ff", "#e6f4ff", "#fff3f6"], hills: ["#b9dca0", "#93c47d", "#6aa84f"], petals: ["#f7a8c4", "#ffd6e5", "#f9c74f", "#c9a7f5", "#ff9fb2"], ground: "#5d9b45" },
  summer: { sky: ["#7cc4ff", "#bfe6ff", "#fff6d8"], hills: ["#9ccc65", "#7cb342", "#558b2f"], petals: ["#ff7043", "#ffca28", "#ec407a", "#ab47bc", "#42a5f5"], ground: "#4c8a2f" },
  autumn: { sky: ["#f6c27a", "#fbe0b5", "#fff1dc"], hills: ["#e0a35a", "#c9783a", "#9c5a2c"], petals: ["#e76f51", "#f4a261", "#e9c46a", "#d1495b", "#c9733a"], ground: "#7d5a2e" },
  winter: { sky: ["#a9c4e0", "#d5e3f0", "#f2f6fa"], hills: ["#eef3f8", "#dce6f0", "#c7d5e3"], petals: ["#e06c9f", "#7fb3e6", "#f2c14e", "#b58ee6", "#ef8a8a"], ground: "#b7c8d8" },
};

/** The meadow, in the scene's 1200×800 units. */
const GROUND = 740;
const TALLEST = 150;
const MEADOW_TOP = GROUND - TALLEST - 70;

const DAY = (iso: string) => new Date(`${iso}T12:00:00`).toLocaleDateString(undefined, { month: "long", day: "numeric", year: "numeric" });

/** Counts up from 0 whenever `target` or `run` changes. */
function useCountUp(target: number, delay: number, run: string) {
  const still = reduceMotion();
  const [n, setN] = useState(still ? target : 0);
  useEffect(() => {
    if (still) return setN(target);
    let raf = 0;
    const start = performance.now() + delay;
    const tick = (t: number) => {
      const p = Math.min(1, Math.max(0, (t - start) / 1200));
      setN(Math.round(target * (1 - Math.pow(1 - p, 3))));
      if (p < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [target, delay, still, run]);
  return n;
}

function Stat({ icon, value, label, note, i, run }: { icon: string; value: number | string; label: string; note?: string; i: number; run: string }) {
  const counted = useCountUp(typeof value === "number" ? value : 0, 300 + i * 120, run);
  return (
    <div className="recap-card" style={{ animationDelay: `${0.4 + i * 0.12}s, ${i * 0.7}s` }}>
      <div className="recap-card-icon">{icon}</div>
      <div className={`recap-card-value ${typeof value === "number" ? "" : "words"}`}>{typeof value === "number" ? counted.toLocaleString() : value}</div>
      <div className="recap-card-label">{label}</div>
      {note && <div className="recap-card-note">{note}</div>}
    </div>
  );
}

/** Things drifting through the air for the season. */
function Weather({ season, night }: { season: Season; night: boolean }) {
  const bits = useMemo(() => {
    const n = season === "winter" ? 70 : season === "autumn" ? 26 : season === "spring" ? 30 : night ? 30 : 10;
    return Array.from({ length: n }, () => ({
      left: Math.random() * 100,
      delay: -Math.random() * 14,
      dur: (season === "winter" ? 9 : 12) + Math.random() * 8,
      size: season === "winter" ? 3 + Math.random() * 6 : 10 + Math.random() * 10,
      sway: 20 + Math.random() * 60,
      top: 10 + Math.random() * 60,
    }));
  }, [season, night]);
  const p = PALETTE[season];
  // Fireflies come out on warm nights; drifting petals and leaves carry on in spring and autumn.
  const flies =
    night && season !== "winter"
      ? bits.slice(0, season === "summer" ? bits.length : 12).map((b, i) => (
          <span key={`f${i}`} className="recap-firefly" style={{ left: `${b.left}%`, top: `${b.top + 25}%`, animationDelay: `${b.delay}s`, animationDuration: `${3 + (i % 5)}s` }} />
        ))
      : null;
  if (season === "summer") {
    return (
      <div className="recap-weather" aria-hidden>
        {night
          ? flies
          : bits.map((b, i) => (
            <span key={i} className="recap-butterfly" style={{ left: `${b.left}%`, top: `${b.top}%`, animationDelay: `${b.delay}s`, animationDuration: `${b.dur}s` }}>
              🦋
            </span>
          ))}
      </div>
    );
  }
  return (
    <div className="recap-weather" aria-hidden>
      {flies}
      {bits.map((b, i) => (
        <span
          key={i}
          className={`recap-fall recap-${season}`}
          style={
            {
              left: `${b.left}%`,
              animationDelay: `${b.delay}s`,
              animationDuration: `${b.dur}s`,
              "--sway": `${b.sway}px`,
              "--size": `${b.size}px`,
              "--tint": season === "autumn" ? ["#d9822b", "#c4552d", "#e0a33a", "#b5432a", "#c9a23a"][i % 5] : p.petals[i % 2],
            } as React.CSSProperties
          }
        />
      ))}
    </div>
  );
}

type Head = { x: number; y: number; r: number; key: string };

/** Where each month's flower stands and how big its head is. */
function layout(months: RecapStats["months"]) {
  const max = Math.max(1, ...months.map((m) => m.seeds));
  const step = 1200 / (months.length + 1);
  return months.map((m, i) => {
    const h = m.seeds ? 50 + (m.seeds / max) * (TALLEST - 50) : 24;
    const r = m.seeds ? 9 + (m.seeds / max) * 12 : 0;
    return { m, i, x: step * (i + 1), h, r, top: GROUND - h };
  });
}

/** One flower per month; taller for busier months, fuller for more blooms. Click to pick months. */
function Meadow({ months, season, picked, onPick, visited }: { months: RecapStats["months"]; season: Season; picked: string[]; onPick: (key: string, add: boolean) => void; visited: string | null }) {
  const p = PALETTE[season];
  return (
    <g className="recap-meadow">
      {layout(months).map(({ m, i, x, h, r, top }) => {
        const petals = m.seeds ? Math.min(12, 5 + m.bloomed) : 0;
        const color = p.petals[i % p.petals.length];
        const on = picked.includes(m.key);
        const dim = picked.length > 0 && !on;
        return (
          <g
            key={m.key}
            className={`recap-flower ${on ? "on" : ""} ${dim ? "dim" : ""} ${visited === m.key ? "visited" : ""}`}
            style={{ animationDelay: `${0.2 + i * 0.07}s`, transformOrigin: `${x}px ${GROUND}px` }}
            onClick={(e) => onPick(m.key, e.shiftKey || e.metaKey)}
            role="button"
            aria-pressed={on}
            aria-label={`${m.label}: ${m.seeds} new seeds, ${m.bloomed} sprouts bloomed`}
          >
            <title>{`${m.label}: ${m.seeds} new seeds, ${m.words.toLocaleString()} words, ${m.bloomed} sprouts bloomed. Click to see this month; ⇧-click to add it.`}</title>
            {/* A wide, invisible target: easier to click than a stem. */}
            <rect x={x - 40} y={top - 50} width={80} height={GROUND - top + 85} fill="transparent" />
            {on && <circle cx={x} cy={top} r={Math.max(r * 2.4, 22)} className="recap-halo" />}
            <path d={`M${x} ${GROUND} C ${x - 10} ${GROUND - h * 0.4}, ${x + 10} ${GROUND - h * 0.7}, ${x} ${top}`} stroke="#3f7a32" strokeWidth={4} fill="none" strokeLinecap="round" />
            <path d={`M${x} ${GROUND - h * 0.35} q -20 -9 -27 -23 q 20 2 27 20`} fill="#5c9c46" />
            {h > 80 && <path d={`M${x} ${GROUND - h * 0.6} q 20 -9 27 -23 q -20 2 -27 20`} fill="#5c9c46" />}
            {petals > 0 ? (
              <g className="recap-head" style={{ transformOrigin: `${x}px ${top}px`, animationDelay: `${i * 0.4}s` }}>
                {Array.from({ length: petals }, (_, k) => (
                  <ellipse key={k} cx={x} cy={top - r * 0.9} rx={r * 0.45} ry={r * 0.95} fill={color} opacity={0.95} transform={`rotate(${(360 / petals) * k} ${x} ${top})`} />
                ))}
                <circle cx={x} cy={top} r={r * 0.55} fill="#ffd54f" stroke="#f2a93b" strokeWidth={2} />
              </g>
            ) : (
              <circle cx={x} cy={top} r={5} fill="#8bc34a" />
            )}
            <text x={x} y={GROUND + 28} textAnchor="middle" className="recap-month">
              {m.label}
            </text>
            {m.seeds > 0 && (
              <text x={x} y={top - r * 2.1 - 6} textAnchor="middle" className="recap-month-count">
                {m.seeds}
              </text>
            )}
          </g>
        );
      })}
    </g>
  );
}

/** A bee that now and then flies in, visits a few flowers, and flies off. */
/** By day a bee visits the flowers; at night a moth does (bees stay in the hive after dark). */
function Bee({ heads, onVisit, moth = false, bird = false }: { heads: Head[]; onVisit: (key: string | null) => void; moth?: boolean; bird?: boolean }) {
  const ref = useRef<SVGGElement>(null);
  useEffect(() => {
    if (reduceMotion() || !heads.length) return;
    let raf = 0;
    let timer = 0;
    let alive = true;
    const g = () => ref.current;
    const flight = () => {
      const fromLeft = Math.random() < 0.5;
      const stops = [...heads].sort(() => Math.random() - 0.5).slice(0, 2 + Math.floor(Math.random() * 2));
      if (fromLeft) stops.sort((a, b) => a.x - b.x);
      else stops.sort((a, b) => b.x - a.x);
      const start = { x: fromLeft ? -80 : 1280, y: 380 + Math.random() * 120 };
      const end = { x: fromLeft ? 1280 : -80, y: 360 + Math.random() * 120 };
      // Legs of the trip: fly to each flower, hover, then away.
      const legs: { to: { x: number; y: number }; hover: number; key: string | null }[] = [
        ...stops.map((s) => ({ to: { x: s.x, y: s.y - s.r - 12 }, hover: 1300 + Math.random() * 1200, key: s.key })),
        { to: end, hover: 0, key: null },
      ];
      let at = start;
      let leg = 0;
      let legStart = performance.now();
      let hovering = false;
      const step = (t: number) => {
        if (!alive) return;
        const L = legs[leg];
        const dist = Math.hypot(L.to.x - at.x, L.to.y - at.y);
        const flyMs = Math.max(600, dist * (moth ? 6.5 : 4.5));
        const e = t - legStart;
        let x: number;
        let y: number;
        if (!hovering) {
          const p = Math.min(1, e / flyMs);
          const k = p < 0.5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2;
          // A lazy curve and a bob, as bees do.
          x = at.x + (L.to.x - at.x) * k;
          // Moths flutter: a looser, jerkier path.
          // Birds swoop in a bounding flight; moths flutter.
          y = at.y + (L.to.y - at.y) * k - Math.sin(p * Math.PI) * (bird ? 70 : 40) + (bird ? Math.abs(Math.sin(t / 160)) * -10 : moth ? Math.sin(t / 60) * 7 + Math.sin(t / 23) * 3 : Math.sin(t / 90) * 3);
          if (p >= 1) {
            hovering = L.hover > 0;
            legStart = t;
            if (hovering) onVisit(L.key);
            else if (leg === legs.length - 1) {
              g()?.setAttribute("opacity", "0");
              onVisit(null);
              timer = window.setTimeout(flight, 9000 + Math.random() * 14000);
              return;
            }
          }
        } else {
          // Buzz around the flower head in a little figure-eight.
          if (bird) {
            // A cardinal perches on the flower head, with a little hop now and then.
            x = L.to.x;
            y = L.to.y + 4 - Math.max(0, Math.sin(e / 140)) * (Math.floor(e / 900) % 3 === 0 ? 6 : 0);
          } else {
            x = L.to.x + Math.sin(e / (moth ? 380 : 260)) * (moth ? 16 : 10);
            y = L.to.y + Math.sin(e / (moth ? 170 : 130)) * (moth ? 9 : 5);
          }
          if (e >= L.hover) {
            hovering = false;
            onVisit(null);
            at = { x, y };
            leg++;
            legStart = t;
          }
        }
        const facing = legs[leg].to.x >= x ? 1 : -1;
        g()?.setAttribute("transform", `translate(${x} ${y}) scale(${facing} 1)`);
        g()?.setAttribute("opacity", "1");
        raf = requestAnimationFrame(step);
      };
      raf = requestAnimationFrame(step);
    };
    timer = window.setTimeout(flight, 1800 + Math.random() * 2500);
    return () => {
      alive = false;
      cancelAnimationFrame(raf);
      window.clearTimeout(timer);
    };
  }, [heads.map((h) => h.key).join(), moth, bird]); // eslint-disable-line react-hooks/exhaustive-deps
  if (bird) {
    // A northern cardinal: red, crested, black mask, orange beak.
    return (
      <g ref={ref} opacity="0" className="recap-bee recap-bird" aria-hidden>
        <path d="M-12 2 L-22 -2 L-21 6 Z" fill="#9b1c1c" />
        <ellipse cx="0" cy="2" rx="12" ry="9.5" fill="#d42a2a" stroke="#7f1d1d" strokeWidth="0.8" />
        <g className="wing">
          <path d="M-6 -1 C -2 -8, 6 -6, 6 2 C 2 5, -4 5, -6 -1 Z" fill="#a51f1f" />
        </g>
        <circle cx="9" cy="-6" r="6.5" fill="#d42a2a" />
        <path d="M5 -11 L7 -20 L11 -11 Z" fill="#d42a2a" />
        <path d="M10 -8 C 14 -8, 16 -5, 15 -2 C 12 -1, 9 -3, 10 -8 Z" fill="#1f1414" />
        <path d="M14 -6 L20 -4.5 L14 -2.5 Z" fill="#f59e0b" />
        <circle cx="11.5" cy="-6.5" r="1" fill="#fff" />
        <path d="M-2 11 v4 M3 11 v4" stroke="#5b3a29" strokeWidth="1.2" />
      </g>
    );
  }
  if (moth) {
    return (
      <g ref={ref} opacity="0" className="recap-bee recap-moth" aria-hidden>
        <g className="wing">
          <path d="M-2 -3 C -16 -26, -30 -18, -24 -2 C -20 4, -8 2, -2 -1 Z" fill="#e9dfc6" stroke="#a8977a" strokeWidth="0.8" />
          <path d="M-2 0 C -14 6, -20 16, -10 16 C -5 15, -2 8, -2 1 Z" fill="#d9ccae" stroke="#a8977a" strokeWidth="0.8" />
          <circle cx="-16" cy="-11" r="2.6" fill="#b5a27f" />
        </g>
        <g className="wing back">
          <path d="M2 -3 C 16 -26, 30 -18, 24 -2 C 20 4, 8 2, 2 -1 Z" fill="#e3d8bc" stroke="#a8977a" strokeWidth="0.8" />
          <circle cx="16" cy="-11" r="2.6" fill="#b5a27f" />
        </g>
        <ellipse cx="0" cy="2" rx="3.6" ry="10" fill="#cbbd9c" stroke="#8c7b5e" strokeWidth="0.8" />
        <circle cx="0" cy="-8" r="3.4" fill="#bfae8b" />
        <path d="M-1 -11 q -5 -7 -9 -6 M1 -11 q 5 -7 9 -6" stroke="#8c7b5e" strokeWidth="1" fill="none" />
      </g>
    );
  }
  return (
    <g ref={ref} opacity="0" className="recap-bee" aria-hidden>
      <ellipse className="wing" cx="-2" cy="-9" rx="7" ry="10" fill="#e8f6ff" fillOpacity="0.85" stroke="#9cc3dc" strokeWidth="0.8" />
      <ellipse className="wing back" cx="4" cy="-8" rx="6" ry="9" fill="#e8f6ff" fillOpacity="0.7" stroke="#9cc3dc" strokeWidth="0.8" />
      <ellipse cx="0" cy="0" rx="12" ry="8" fill="#ffc928" stroke="#3a2a10" strokeWidth="1" />
      <path d="M-4 -7.5 v15 M3 -7.8 v15.6" stroke="#3a2a10" strokeWidth="3" />
      <circle cx="11" cy="-1" r="4.5" fill="#3a2a10" />
      <circle cx="12.5" cy="-2.5" r="1.1" fill="#fff" />
      <path d="M-12 0 l-4 1.5 l4 1" fill="#3a2a10" />
    </g>
  );
}

/** A ladybug that wanders along the ground now and then. */
function Ladybug() {
  const [walk, setWalk] = useState<{ id: number; ltr: boolean } | null>(null);
  useEffect(() => {
    if (reduceMotion()) return;
    let timer = window.setTimeout(function go() {
      setWalk({ id: Date.now(), ltr: Math.random() < 0.5 });
      timer = window.setTimeout(go, 40000 + Math.random() * 30000);
    }, 6000 + Math.random() * 8000);
    return () => window.clearTimeout(timer);
  }, []);
  if (!walk) return null;
  return (
    <g key={walk.id} className={`recap-ladybug ${walk.ltr ? "ltr" : "rtl"}`} aria-hidden>
      <g transform={`translate(0 ${GROUND + 2})`}>
        <ellipse cx="0" cy="-6" rx="9" ry="7" fill="#d62828" stroke="#2b1a1a" strokeWidth="1" />
        <path d="M0 -13 v13" stroke="#2b1a1a" strokeWidth="1" />
        <circle cx="-4" cy="-7" r="1.6" fill="#2b1a1a" />
        <circle cx="4" cy="-5" r="1.6" fill="#2b1a1a" />
        <circle cx="-2" cy="-3" r="1.3" fill="#2b1a1a" />
        <circle cx="9" cy="-6" r="3.5" fill="#2b1a1a" />
      </g>
    </g>
  );
}

function Panel({ icon, title, children, wide }: { icon: string; title: string; children: React.ReactNode; wide?: boolean }) {
  return (
    <section className={`recap-panel ${wide ? "wide" : ""}`}>
      <h2>
        <span>{icon}</span> {title}
      </h2>
      {children}
    </section>
  );
}

/** A number and what it counts; nothing at all when it's zero. */
const Fact = ({ n, label }: { n: string | number; label: string }) =>
  n === 0 || n === "0 min" ? null : (
  <div className="recap-fact">
    <strong>{typeof n === "number" ? n.toLocaleString() : n}</strong>
    <span>{label}</span>
  </div>
);

export function Recap({ onBack }: { onBack: () => void }) {
  const [data, setData] = useState<RecapData | null>(null);
  const [picked, setPicked] = useState<string[]>([]);
  const [visited, setVisited] = useState<string | null>(null);
  const [meadowPx, setMeadowPx] = useState(260);
  const box = useRef<HTMLDivElement>(null);
  const { season, hour: startHour } = farmClock();
  const p = PALETTE[season];
  // The sky follows the clock while the page is open.
  const [hour, setHour] = useState(startHour);
  useEffect(() => {
    const t = window.setInterval(() => setHour(farmClock().hour), 60_000);
    return () => window.clearInterval(t);
  }, []);
  const lit = useMemo(() => skyAt(hour, season, p.sky), [hour, season, p.sky]);
  const night = lit.night;
  const sky = lit.sky;
  const b = lit.body;

  useEffect(() => {
    api.recapData().then(setData).catch(() => undefined);
  }, []);

  useEffect(() => {
    const esc = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (picked.length) setPicked([]);
      else onBack();
    };
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [onBack, picked.length]);

  // The scene is scaled to cover the page; keep the cards above the meadow.
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const fit = () => {
      const s = Math.max(el.clientWidth / 1200, el.clientHeight / 800);
      setMeadowPx(Math.round((800 - MEADOW_TOP) * s));
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const r = useMemo(() => (data ? recap(data, picked) : null), [data, picked]);
  const heads: Head[] = useMemo(() => (r ? layout(r.months).filter((f) => f.m.seeds > 0).map((f) => ({ x: f.x, y: f.top, r: f.r, key: f.m.key })) : []), [r]);

  const burst = useMemo(
    () =>
      Array.from({ length: reduceMotion() ? 0 : 36 }, (_, i) => {
        const a = (i / 36) * Math.PI * 2 + Math.random() * 0.3;
        const d = 160 + Math.random() * 260;
        return { x: Math.cos(a) * d, y: Math.sin(a) * d * 0.7, r: Math.random() * 540, c: p.petals[i % p.petals.length], delay: Math.random() * 0.25 };
      }),
    [season], // eslint-disable-line react-hooks/exhaustive-deps
  );

  const pick = (key: string, add: boolean) =>
    setPicked((now) => (now.includes(key) ? now.filter((k) => k !== key) : add ? [...now, key] : now.length === 1 && now[0] === key ? [] : [key]));

  const cards = r
    ? [
        { icon: "🌱", value: r.seeds, label: "seeds planted", keep: true },
        { icon: "✍️", value: r.words, label: "words written", note: r.pages >= 1 ? `≈ ${r.pages} pages` : undefined },
        { icon: "🌸", value: r.bloomed, label: "sprouts bloomed", note: !picked.length && r.openNow ? `${r.openNow} still growing` : undefined },
        { icon: "⏳", value: duration(r.savedMins), label: "saved by the Gardener", note: "a rough estimate" },
        { icon: "🧑‍🌾", value: r.people, label: "people mentioned" },
        { icon: "🔥", value: r.streak, label: r.streak === 1 ? "day streak" : "days in a row", note: "longest run of new notes" },
      ].filter((c) => ("keep" in c && c.keep) || (c.value !== 0 && c.value !== "0 min"))
    : [];

  return (
    <div ref={box} className={`recap recap-${season} ${night ? "recap-night" : ""}`}>
      <svg className="recap-scene" viewBox="0 0 1200 800" preserveAspectRatio="xMidYMax slice">
        <defs>
          <linearGradient id="recap-sky" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor={sky[0]} />
            <stop offset="0.6" stopColor={sky[1]} />
            <stop offset="1" stopColor={sky[2]} />
          </linearGradient>
          <radialGradient id="recap-glow">
            <stop offset="0" stopColor={b.halo} stopOpacity="0.9" />
            <stop offset="1" stopColor={b.halo} stopOpacity="0" />
          </radialGradient>
          {/* Sunrise and sunset light along the horizon. */}
          <radialGradient id="recap-horizon" cx={b.x / 1200} cy="0.6" r="0.6">
            <stop offset="0" stopColor={lit.dawn ? "#ffc48a" : "#ff9a5c"} stopOpacity={lit.glow * 0.75} />
            <stop offset="1" stopColor={lit.dawn ? "#ffc48a" : "#ff9a5c"} stopOpacity="0" />
          </radialGradient>
        </defs>
        <rect x="-400" y="-400" width="2000" height="1600" fill="url(#recap-sky)" />
        {lit.glow > 0 && <rect x="-400" y="-400" width="2000" height="1600" fill="url(#recap-horizon)" />}
        {lit.stars > 0 && (
          <g opacity={lit.stars}>
            {Array.from({ length: 60 }, (_, i) => (
              <circle key={i} className="recap-star" cx={(i * 197) % 1200} cy={(i * 89) % 380} r={i % 7 === 0 ? 1.8 : 1.1} fill="#fff" style={{ animationDelay: `${(i % 9) * 0.4}s` }} />
            ))}
          </g>
        )}
        {/* The sun (or moon) on its arc: up from behind the left hills, down behind the right. */}
        <g transform={`translate(${b.x.toFixed(1)} ${b.y.toFixed(1)})`}>
          <g className="recap-sun">
            <circle r={b.moon ? 100 : 130 + lit.glow * 60} fill="url(#recap-glow)" />
            {b.moon ? (
              <>
                <mask id="recap-crescent">
                  <rect x="-50" y="-50" width="100" height="100" fill="#fff" />
                  <circle cx="15" cy="-10" r="30" fill="#000" />
                </mask>
                <circle r="34" fill={b.color} mask="url(#recap-crescent)" />
              </>
            ) : (
              <circle r={46 + lit.glow * 6} fill={b.color} />
            )}
          </g>
        </g>
        {!night && (
          <g className="recap-clouds" fill={lit.glow > 0.2 ? mix("#ffffff", lit.dawn ? "#ffc9b8" : "#ffb38a", lit.glow) : "#fff"} opacity={0.5 + lit.light * 0.35}>
            <g className="recap-cloud">
              <ellipse cx="200" cy="140" rx="70" ry="24" />
              <ellipse cx="240" cy="124" rx="44" ry="26" />
            </g>
            <g className="recap-cloud slow">
              <ellipse cx="620" cy="90" rx="58" ry="18" />
              <ellipse cx="650" cy="78" rx="34" ry="20" />
            </g>
          </g>
        )}
        <path d="M-400 520 C 100 420, 300 470, 560 430 S 1000 380, 1600 470 L 1600 1200 L -400 1200 Z" fill={lit.tint(p.hills[0])} />
        {season === "winter" && <path opacity={0.4 + lit.light * 0.4} d="M-400 520 C 100 420, 300 470, 560 430 S 1000 380, 1600 470 L 1600 490 C 1000 400, 600 450, 560 452 S 100 440, -400 540 Z" fill={lit.tint("#ffffff")} />}
        <path d="M-400 600 C 0 520, 380 560, 700 530 S 1100 500, 1600 560 L 1600 1200 L -400 1200 Z" fill={lit.tint(p.hills[1])} />
        <path d="M-400 680 C 200 650, 600 670, 900 655 S 1300 650, 1600 665 L 1600 1200 L -400 1200 Z" fill={lit.tint(p.hills[2])} />
        <rect x="-400" y={GROUND + 4} width="2000" height="600" fill={lit.tint(p.ground)} opacity="0.35" />
        {r && <Meadow months={r.months} season={season} picked={picked} onPick={pick} visited={visited} />}
        {!night && <Ladybug />}
        {/* Bees by day, moths at night; in winter a cardinal by day, and nothing out at night. */}
        {!(season === "winter" && night) && <Bee heads={heads} onVisit={setVisited} moth={night} bird={season === "winter"} />}
        {/* Evening and night fall on the meadow too; sunrise and sunset warm it. */}
        <rect x="-400" y={MEADOW_TOP - 40} width="2000" height="900" fill="#1b2547" opacity={(1 - lit.light) * 0.4} pointerEvents="none" style={{ mixBlendMode: "multiply" }} />
        {lit.glow > 0 && <rect x="-400" y="380" width="2000" height="900" fill={lit.dawn ? "#ff9a8a" : "#ff8f55"} opacity={lit.glow * 0.14} pointerEvents="none" style={{ mixBlendMode: "soft-light" }} />}
      </svg>

      <Weather season={season} night={night} />

      <div className="recap-burst" aria-hidden>
        {burst.map((b, i) => (
          <span key={i} style={{ "--x": `${b.x}px`, "--y": `${b.y}px`, "--r": `${b.r}deg`, background: b.c, animationDelay: `${b.delay}s` } as React.CSSProperties} />
        ))}
      </div>

      <button className="recap-back" onClick={onBack}>
        ← Back
      </button>

      <div className="recap-content" style={{ bottom: meadowPx }}>
        <div className="recap-head">
          <div className="recap-logo">🌼</div>
          <h1>{picked.length ? `Your garden in ${r?.range}` : "Your garden so far"}</h1>
          {r &&
            (r.firstDay ? (
              <p>
                {picked.length ? (
                  <button className="recap-chip" onClick={() => setPicked([])}>
                    ✕ Back to all time
                  </button>
                ) : (
                  <>
                    <strong>{r.days.toLocaleString()}</strong> {r.days === 1 ? "day" : "days"} of gardening since {DAY(r.firstDay)}
                  </>
                )}
              </p>
            ) : (
              <p>Plant your first seed and watch this meadow grow.</p>
            ))}
          <p className="recap-foot">Each flower below is a month: taller for more notes, fuller for more sprouts bloomed. Click one to see just that month; ⇧-click to add more.</p>
        </div>

        {r && (
          <>
            <div className="recap-cards">
              {cards.map(({ icon, value, label, note }, i) => (
                <Stat key={label} i={i} icon={icon} value={value} label={label} note={note} run={r.range} />
              ))}
            </div>

            <div className="recap-panels">
              <Panel icon="🧑‍🌾" title="What the Gardener did for you" wide>
                {r.work.length ? (
                  <>
                    <p className="recap-big">
                      ≈ <strong>{duration(r.savedMins)}</strong> saved
                      <span>
                        {" "}
                        · tending with {r.gardener}
                      </span>
                    </p>
                    <div className="recap-work">
                      {r.work.map((w) => (
                        <div key={w.key} className="recap-work-row" title={`${MINUTES_SAVED[w.key]} min each`}>
                          <span className="recap-work-label">
                            {w.icon} <strong>{w.count.toLocaleString()}</strong> {w.label}
                          </span>
                          <span className="recap-work-bar">
                            <span style={{ width: `${Math.max(3, (w.minutes / r.work[0].minutes) * 100)}%` }} />
                          </span>
                          <span className="recap-work-mins">{duration(w.minutes)}</span>
                        </div>
                      ))}
                    </div>
                    <details className="recap-how">
                      <summary>How this is counted</summary>
                      Each piece of work counts the minutes it would take you by hand: filing a note 1 min, naming or tagging ½ min, each related note or
                      to-do found ½ min, a meeting filled in 1 min, each Jira or Confluence lookup ½ min, an answer or note tool 3 min, a summary 5 min, a
                      report 15 min. Filing notes, answers, tool runs and summaries are counted from this version on.
                    </details>
                  </>
                ) : (
                  <p className="muted">Nothing yet in this period. Once the Gardener is set up in the Almanac, it sorts, names and links your notes as you write.</p>
                )}
              </Panel>

              <Panel icon="✍️" title="Your writing">
                <div className="recap-facts">
                  <Fact n={r.words} label="words" />
                  <Fact n={r.chars} label="characters" />
                  <Fact n={duration(r.typingMins)} label="of typing, at 40 wpm" />
                  <Fact n={r.avgWords} label="words per note" />
                  <Fact n={r.sproutsPlanted} label="sprouts planted" />
                  <Fact n={r.extras.dates} label="dates set" />
                  {r.extras.images > 0 && <Fact n={r.extras.images} label="pictures" />}
                  {r.extras.diagrams + r.extras.charts > 0 && <Fact n={r.extras.diagrams + r.extras.charts} label="diagrams and charts" />}
                  {r.extras.links > 0 && <Fact n={r.extras.links} label="web links" />}
                  {r.extras.noteLinks > 0 && <Fact n={r.extras.noteLinks} label="links between notes" />}
                </div>
                {r.longest && (
                  <p className="recap-line">
                    📜 Longest: <strong>{r.longest.title}</strong> · {r.longest.words.toLocaleString()} words
                  </p>
                )}
              </Panel>

              <Panel icon="🔌" title="Your connections">
                <ul className="recap-conn">
                  {r.connections.map((c) => (
                    <li key={c.name} className={c.connected ? "on" : "off"}>
                      <span className="dot" />
                      <div>
                        <strong>{c.name}</strong> <span className="muted small-text">{c.connected ? "connected" : "not connected"}</span>
                        <div className="small-text">{c.connected ? c.usage : `${c.hint}. Connect it in the Almanac.`}</div>
                      </div>
                    </li>
                  ))}
                </ul>
              </Panel>

              <Panel icon="✨" title="Did you know">
                <ul className="recap-did">
                  {r.facts.map((f) => (
                    <li key={f}>{f}</li>
                  ))}
                  {!r.facts.length && <li className="muted">Write a little more and the garden will have stories to tell.</li>}
                </ul>
              </Panel>

              <Panel icon="👥" title="People and themes">
                {r.topPeople.length > 0 && (
                  <div className="recap-tags">
                    {r.topPeople.map((p) => (
                      <span key={p.name} className="recap-tag person">
                        @{p.name} <em>{p.notes}</em>
                      </span>
                    ))}
                  </div>
                )}
                {r.tags.length > 0 && (
                  <div className="recap-tags">
                    {r.tags.map((t) => (
                      <span key={t.tag} className="recap-tag">
                        #{t.tag} <em>{t.notes}</em>
                      </span>
                    ))}
                  </div>
                )}
                <div className="recap-facts">
                  <Fact n={r.meetings} label="meetings with notes" />
                  <Fact n={r.beds} label="beds written in" />
                  {r.harvests > 0 && <Fact n={r.harvests} label="harvests gathered" />}
                </div>
              </Panel>

              <Panel icon="⏱" title="Time in Bloom">
                <div className="recap-facts">
                  <Fact n={duration(r.minutesInBloom)} label="spent in your notes" />
                  <Fact n={r.activeDays} label="days you gardened" />
                  <Fact n={r.visits} label="notes opened" />
                  <Fact n={r.searches} label="times a note came up in search" />
                </div>
                {r.bestWeekday && r.peakHour !== null && (
                  <p className="recap-line">
                    🗓 You plant most on <strong>{r.bestWeekday}s</strong>, around <strong>{new Date(2026, 0, 1, r.peakHour).toLocaleTimeString(undefined, { hour: "numeric" })}</strong>.
                  </p>
                )}
              </Panel>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
