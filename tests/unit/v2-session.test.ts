import { describe, expect, it } from "vitest";
import { sessionSummary, type ShotRecord } from "../../src/store/history.ts";

const rec = (p: Partial<ShotRecord>): ShotRecord => ({
  at: 1000, club: "7i", carryM: 140, offlineM: 0, apexM: 25, tempo: 3, clubSpeedMps: 38, ballSpeedMps: 50,
  lowPointCm: 3, pathDeg: 0, faceDeg: 0, strike: "pure", speedSource: "clubhead", ...p,
});

describe("session summary", () => {
  it("counts only shots since the session start and gives per-club stats", () => {
    const shots = [rec({ at: 10 }), rec({ at: 2000, carryM: 150 }), rec({ at: 2100, carryM: 130, lowPointCm: null }), rec({ at: 2200, club: "DR", carryM: 220, offlineM: 10 })];
    const s = sessionSummary(shots, 1500);
    expect(s.n).toBe(3);
    expect(s.clubs.map((c) => c.club).sort()).toEqual(["7i", "DR"]);
    const i7 = s.clubs.find((c) => c.club === "7i")!;
    expect(i7.n).toBe(2);
    expect(i7.avgCarryM).toBeCloseTo(140);
    expect(i7.bestCarryM).toBe(150);
    expect(i7.avgLowPointCm).toBeCloseTo(3);
    expect(i7.avgClubSpeedMps).toBeCloseTo(38);
    expect(s.longest?.carryM).toBe(220);
    expect(s.avgTempo).toBeCloseTo(3);
  });
  it("an empty session has no averages", () => {
    const s = sessionSummary([], 0);
    expect(s.n).toBe(0);
    expect(s.clubs).toEqual([]);
    expect(s.longest).toBeNull();
  });
});
