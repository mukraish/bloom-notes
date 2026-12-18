import { describe, expect, it } from "vitest";
import { cardLinks } from "./Keep";

describe("Keep link previews", () => {
  it("finds markdown and bare links, once each, without chips", () => {
    const body = "Watch https://youtu.be/dQw4w9WgXcQ.\n- [Guide](https://example.com/guide)\n- again https://example.com/guide\n[#x](theme:x) [@Sam](person:sam)";
    expect(cardLinks(body, 5)).toEqual(["https://youtu.be/dQw4w9WgXcQ", "https://example.com/guide"]);
    expect(cardLinks(body)).toHaveLength(2);
    expect(cardLinks("no links here")).toEqual([]);
  });
});
