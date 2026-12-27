import { describe, expect, it } from "vitest";
import { DRILLS, newRun, step, judge, type DrillShot } from "../../src/core/drills.ts";
import { YD } from "../../src/core/rk4.ts";

const shot = (p: Partial<DrillShot> = {}): DrillShot => ({ lowPointCm: 3, tempo: 3, shape: "straight", swayHeadCm: 1, carryM: 100, ...p });

describe("drills", () => {
  it("has the five standard drills", () => {
    expect(DRILLS.map((d) => d.id)).toEqual(["lowpoint", "tempo", "shape", "sway", "ladder"]);
  });
  it("low-point zone: the low point must be ahead of the ball line, within 8 cm", () => {
    const r = newRun("lowpoint", 0);
    expect(judge(r, shot({ lowPointCm: 3 })).ok).toBe(true);
    expect(judge(r, shot({ lowPointCm: -2 })).ok).toBe(false);
    expect(judge(r, shot({ lowPointCm: 12 })).ok).toBe(false);
    expect(judge(r, shot({ lowPointCm: null })).ok).toBe(false);
  });
  it("tempo 3:1 within 0.3", () => {
    const r = newRun("tempo", 0);
    expect(judge(r, shot({ tempo: 3.2 })).ok).toBe(true);
    expect(judge(r, shot({ tempo: 2.5 })).ok).toBe(false);
  });
  it("shape the shot: 5 draws then 5 fades", () => {
    let r = newRun("shape", 0);
    for (let i = 0; i < 5; i++) {
      expect(judge(r, shot({ shape: "draw" })).target).toMatch(/draw/i);
      r = step(r, shot({ shape: "draw" }));
    }
    expect(judge(r, shot({ shape: "draw" })).ok).toBe(false);
    expect(judge(r, shot({ shape: "fade" })).ok).toBe(true);
    for (let i = 0; i < 5; i++) r = step(r, shot({ shape: i === 2 ? "slice" : "fade" }));
    expect(r.done).toBe(true);
    expect(r.score).toBe(9);
    expect(r.bestStreak).toBe(7);
  });
  it("sway limit 5 cm", () => {
    const r = newRun("sway", 0);
    expect(judge(r, shot({ swayHeadCm: -4 })).ok).toBe(true);
    expect(judge(r, shot({ swayHeadCm: 7 })).ok).toBe(false);
  });
  it("carry ladder climbs a rung on each hit and scores rungs climbed", () => {
    let r = newRun("ladder", 0);
    const t0 = judge(r, shot()).targetM!;
    r = step(r, shot({ carryM: t0 + 2 * YD }));
    expect(r.rung).toBe(1);
    const t1 = judge(r, shot()).targetM!;
    expect(t1).toBeGreaterThan(t0);
    r = step(r, shot({ carryM: t1 + 20 * YD }));
    expect(r.rung).toBe(1);
    expect(r.score).toBe(1);
  });
  it("streak and score over a run; the run ends after its shot count", () => {
    let r = newRun("tempo", 0);
    const tempos = [3, 3.1, 2, 3, 3, 3, 2.9, 4, 3, 3];
    for (const t of tempos) r = step(r, shot({ tempo: t }));
    expect(r.results).toHaveLength(10);
    expect(r.score).toBe(8);
    expect(r.bestStreak).toBe(4);
    expect(r.done).toBe(true);
    // a finished run ignores further shots
    expect(step(r, shot()).results).toHaveLength(10);
  });
});
