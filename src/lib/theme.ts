// Light, dark, or match the system. The stylesheet writes its dark colours
// in @media (prefers-color-scheme: dark) blocks; choosing a theme rewrites
// those blocks' conditions in place ("all" for dark, "not all" for light),
// so every page, including ones added later, follows the choice with no
// per-component work. Native controls and the window frame follow too.

export type Theme = "system" | "light" | "dark";
const KEY = "bloom-theme";
const DARK_QUERY = "(prefers-color-scheme: dark)";
const MARK = "bloomDark";

let current: Theme = (localStorage.getItem(KEY) as Theme) || "system";

/** The theme as stored (applied at startup before the Almanac loads, so there's no flash). */
export const savedTheme = (): Theme => current;

/** Whether Bloom is showing dark colours right now. */
export function isDark(): boolean {
  return current === "dark" || (current === "system" && window.matchMedia(DARK_QUERY).matches);
}

function rewrite(rules: CSSRuleList) {
  for (const rule of Array.from(rules)) {
    if (rule instanceof CSSMediaRule) {
      // Remember which blocks were the dark ones, whatever they say now.
      const el = rule as CSSMediaRule & { [MARK]?: boolean };
      if (el[MARK] === undefined) el[MARK] = /prefers-color-scheme:\s*dark/.test(rule.media.mediaText);
      if (el[MARK]) rule.media.mediaText = current === "dark" ? "all" : current === "light" ? "not all" : DARK_QUERY;
      rewrite(rule.cssRules);
    } else if ("cssRules" in rule && (rule as CSSGroupingRule).cssRules) {
      rewrite((rule as CSSGroupingRule).cssRules);
    }
  }
}

function applyToSheets() {
  for (const sheet of Array.from(document.styleSheets)) {
    try {
      rewrite(sheet.cssRules);
    } catch {
      // A stylesheet from another origin can't be read; Bloom has none.
    }
  }
}

export function applyTheme(t: Theme = current) {
  current = t;
  localStorage.setItem(KEY, t);
  applyToSheets();
  const root = document.documentElement;
  root.style.colorScheme = t === "system" ? "" : t;
  root.dataset.theme = isDark() ? "dark" : "light";
  // The window's own frame and title bar (desktop app only).
  if ("__TAURI_INTERNALS__" in window) {
    void import("@tauri-apps/api/window")
      .then(({ getCurrentWindow }) => getCurrentWindow().setTheme(t === "system" ? null : t))
      .catch(() => {});
  }
  window.dispatchEvent(new CustomEvent("bloom:theme", { detail: t }));
}

/** Applies the saved theme now, and again to any stylesheet that loads later. */
export function startTheme() {
  applyTheme(current);
  new MutationObserver(() => applyToSheets()).observe(document.head, { childList: true });
  window.matchMedia(DARK_QUERY).addEventListener("change", () => {
    if (current === "system") document.documentElement.dataset.theme = isDark() ? "dark" : "light";
    window.dispatchEvent(new CustomEvent("bloom:theme", { detail: current }));
  });
}
