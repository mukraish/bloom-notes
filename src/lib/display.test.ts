import { describe, expect, it } from "vitest";
import { displayHtml, inlineHtml } from "./display";

describe("note text shown outside the editor", () => {
  it("shows people as name chips and links as their text", () => {
    const html = displayHtml("Ask [@Dana Whitfield](person:dana) · from [[Dana 1:1 · Dec 10]] and [[Platform SLOs|the SLOs]]");
    expect(html).toContain('class="chip chip-person"');
    expect(html).toContain(">@Dana Whitfield<");
    expect(html).not.toContain("[[");
    expect(html).toMatch(/data-target="Dana 1:1 · Dec 10"[^>]*>Dana 1:1 · Dec 10<\/a>/);
    expect(html).toMatch(/data-target="Platform SLOs"[^>]*>the SLOs<\/a>/);
  });
  it("leaves [[ ]] in code alone and escapes HTML", () => {
    const html = displayHtml("`[[not a link]]` <b>x</b>");
    expect(html).toContain("<code>[[not a link]]</code>");
    expect(html).not.toContain("<b>");
  });
  it("tidies a snippet onto one line", () => {
    const html = inlineHtml("**Why we met:** weekly staff with [@Dana Whitfield](person:dana), [@Elen");
    expect(html).toContain("<strong>Why we met:</strong>");
    expect(html).toContain("chip-person");
    expect(html).toContain("@Elen");
    expect(html).not.toContain("[@");
  });
  it("drops list marks and shows checkboxes as boxes", () => {
    expect(inlineHtml("- [ ] send the slide")).toBe("☐ send the slide");
    expect(inlineHtml("## Heading\n- one\n- two")).toBe("Heading · one · two");
  });
  it("drops a stray ** where a snippet was cut", () => {
    expect(inlineHtml("**Value:** cut worker cost ~30%. **")).toBe("<strong>Value:</strong> cut worker cost ~30%.");
  });
});
