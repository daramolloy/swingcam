import { describe, expect, it } from "vitest";
import { badgeFor, shotConfidence } from "../../src/core/quality.ts";

const good = { divotFound: true, speedSource: "clubhead", speedSightings: 6, matSource: "auto" as const, fps: 60, tempo: 3 };

describe("metric badges", () => {
  it("timing from pose is measured, the brush mark is measured, face is estimated, flight is modelled", () => {
    const ctx = { divotFound: true, speedSource: "clubhead" };
    for (const k of ["tempo", "backswing", "downswing", "sway"] as const) expect(badgeFor(k, ctx)).toBe("measured");
    for (const k of ["lowPoint", "path"] as const) expect(badgeFor(k, ctx)).toBe("measured");
    expect(badgeFor("face", ctx)).toBe("estimated");
    expect(badgeFor("clubSpeed", ctx)).toBe("estimated");
    expect(badgeFor("strike", ctx)).toBe("estimated");
    for (const k of ["ballSpeed", "launch", "spin", "carry", "offline", "apex", "shape"] as const) expect(badgeFor(k, ctx)).toBe("modelled");
  });
  it("club speed with no speed seen is modelled", () => {
    expect(badgeFor("clubSpeed", { divotFound: true, speedSource: "default" })).toBe("modelled");
  });
  it("no brush mark: low point and path are not measured", () => {
    expect(badgeFor("lowPoint", { divotFound: false, speedSource: "clubhead" })).toBe("modelled");
  });
});

describe("shot confidence", () => {
  it("a clean 60 fps shot with a mark and a clubhead track is high", () => {
    const c = shotConfidence(good);
    expect(c.level).toBe("high");
    expect(c.score).toBeGreaterThan(0.9);
    expect(c.reasons).toEqual([]);
  });
  it("drops with each missing input and lists the reasons", () => {
    const a = shotConfidence({ ...good, speedSource: "wrist" });
    const b = shotConfidence({ ...good, speedSource: "wrist", divotFound: false });
    const c = shotConfidence({ ...good, speedSource: "default", divotFound: false, matSource: null, fps: 30 });
    expect(a.score).toBeLessThan(shotConfidence(good).score);
    expect(b.score).toBeLessThan(a.score);
    expect(c.score).toBeLessThan(b.score);
    expect(c.level).toBe("low");
    expect(c.reasons.length).toBe(4);
    expect(c.score).toBeGreaterThanOrEqual(0);
  });
  it("an implausible tempo lowers it", () => {
    expect(shotConfidence({ ...good, tempo: 9 }).score).toBeLessThan(shotConfidence(good).score);
  });
});
