import { describe, expect, it } from "vitest";
import { renderCited } from "./Converse";

describe("renderCited", () => {
  it("marks what isn't from the notes", () => {
    const html = renderCited("Five people [1].\n\nGenerally: lunches cost $25–40 each.", 1);
    expect(html).toContain('class="cite"');
    expect(html).toContain('<span class="not-notes"');
    expect(html).not.toContain("Generally");
  });
  it("leaves an answer from the notes alone", () => {
    expect(renderCited("We stay on 3.6 [1].", 1)).not.toContain("not-notes");
  });
});
