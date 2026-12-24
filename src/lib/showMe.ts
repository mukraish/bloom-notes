// A panel that appears in answer to a button brought into view, so you
// aren't left looking at the bottom of the page while it works at the top.
// Used as a ref: React calls it once when the element appears.

export function showMe(el: HTMLElement | null) {
  el?.scrollIntoView({ block: "start", behavior: "smooth" });
}
