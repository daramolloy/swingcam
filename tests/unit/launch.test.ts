import { describe, expect, it } from 'vitest';
import { estimateLaunch } from '../../src/core/launch.ts';
import { clubById } from '../../src/core/clubs.ts';
import { MPH, simulate, YD } from '../../src/core/rk4.ts';

const pure = { found: true, lowPointCm: 3, pathDeg: 0, faceDeg: 0 };

describe('estimateLaunch', () => {
  it('a pure strike at tour speed reproduces the tour launch and roughly the tour carry', () => {
    for (const id of ['7i', 'DR', 'PW'] as const) {
      const c = clubById(id);
      const l = estimateLaunch(c, c.tourClubMph * MPH, pure, 'right');
      expect(l.launch.ballSpeedMps / MPH).toBeCloseTo(c.tourClubMph * c.smash, 0);
      expect(l.launch.vlaDeg).toBeCloseTo(c.launchDeg, 1);
      expect(l.launch.spinRpm).toBeCloseTo(c.spinRpm, -1);
      expect(l.strike).toBe('pure');
      const yd = simulate(l.launch).carryM / YD;
      expect(Math.abs(yd - c.tourCarryYd) / c.tourCarryYd).toBeLessThan(0.1);
    }
  });

  it('fat (divot behind the ball) loses ball speed; no brush mark with an iron is thin', () => {
    const c = clubById('7i');
    const v = 80 * MPH;
    const p = estimateLaunch(c, v, pure, 'right');
    const fat = estimateLaunch(c, v, { ...pure, lowPointCm: -5 }, 'right');
    const thin = estimateLaunch(c, v, { found: false }, 'right');
    expect(fat.strike).toBe('fat');
    expect(thin.strike).toBe('thin');
    expect(fat.launch.ballSpeedMps).toBeLessThan(p.launch.ballSpeedMps * 0.95);
    expect(thin.launch.vlaDeg).toBeLessThan(p.launch.vlaDeg);
    // a wood that sweeps the mat without a mark is not called thin
    expect(estimateLaunch(clubById('DR'), v, { found: false }, 'right').strike).toBe('swept');
  });

  it('start line follows the face, curve follows face minus path (D-plane), mirrored for left-handers', () => {
    const c = clubById('7i');
    const v = 80 * MPH;
    const fade = estimateLaunch(c, v, { ...pure, pathDeg: -2, faceDeg: 2 }, 'right');
    expect(fade.launch.hlaDeg).toBeGreaterThan(0.5); // starts right
    expect(fade.launch.spinAxisDeg).toBeGreaterThan(5); // curves right
    const draw = estimateLaunch(c, v, { ...pure, pathDeg: 4, faceDeg: 1 }, 'right');
    expect(draw.launch.spinAxisDeg).toBeLessThan(-5);
    expect(draw.shape).toBe('draw');
    const lhFade = estimateLaunch(c, v, { ...pure, pathDeg: -2, faceDeg: 2 }, 'left');
    expect(lhFade.launch.hlaDeg).toBeCloseTo(-fade.launch.hlaDeg, 6);
    expect(lhFade.launch.spinAxisDeg).toBeCloseTo(-fade.launch.spinAxisDeg, 6);
    expect(lhFade.shape).toBe('fade');
    expect(simulate(lhFade.launch).offlineM).toBeLessThan(-3);
  });
});

describe("per-club carry calibration", () => {
  it("finds the speed multiplier that makes the shot carry the distance the user knows", async () => {
    const { modelShot, solveCalibration } = await import("../../src/core/shot.ts");
    const c = clubById("7i");
    const k = solveCalibration(c, 30, pure, "right", 150 * YD);
    const shot = modelShot(c, 30, "wrist", k, pure, "right");
    expect(Math.abs(shot.flight.carryM / YD - 150)).toBeLessThan(0.5);
    expect(k).toBeGreaterThan(1);
  });
});
