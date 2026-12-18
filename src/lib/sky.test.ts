import { describe, expect, it } from "vitest";
import { arc, mix, skyAt } from "./sky";

const DAY: [string, string, string] = ["#bfe3ff", "#e6f4ff", "#fff3f6"];

describe("skyAt", () => {
  it("arcs the sun from the left hills to the right", () => {
    const rise = skyAt(6.4, "spring", DAY);
    const noon = skyAt(12.9, "spring", DAY);
    const set = skyAt(19.3, "spring", DAY);
    expect(rise.body.moon).toBe(false);
    expect(rise.body.x).toBeLessThan(150);
    expect(rise.body.y).toBeGreaterThan(440); // just peeking over the hill
    expect(noon.body.y).toBeLessThan(120);
    expect(Math.abs(noon.body.x - 600)).toBeLessThan(40);
    expect(set.body.x).toBeGreaterThan(1050);
  });

  it("is dark at night with the moon up, and glows at sunrise and sunset", () => {
    const night = skyAt(1, "winter", DAY);
    expect(night.night).toBe(true);
    expect(night.body.moon).toBe(true);
    expect(night.stars).toBeGreaterThan(0.9);
    expect(skyAt(13, "winter", DAY).light).toBe(1);
    expect(skyAt(13, "winter", DAY).glow).toBe(0);
    const dusk = skyAt(16.8, "winter", DAY);
    expect(dusk.glow).toBeGreaterThan(0.8);
    expect(dusk.dawn).toBe(false);
    expect(skyAt(7.3, "winter", DAY).dawn).toBe(true);
  });

  it("blends colours", () => {
    expect(mix("#000000", "#ffffff", 0.5)).toBe("#808080");
    expect(arc(0.5).y).toBeLessThan(arc(0.1).y);
  });
});
