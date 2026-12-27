// Clubhead speed from the frames around impact near the mat, and the wrist fallback.
import { describe, expect, it } from 'vitest';
import { clubheadSpeedFromFrames, toGray, wristClubSpeed } from '../../src/core/speed.ts';
import { applyH, homographyFrom4, invertH, matRectCm } from '../../src/core/homography.ts';
import { DEFAULT_SWING, defaultMatCorners, figurePose, renderFakeFrame } from '../helpers/synth.ts';

const W = 640, H = 360;

function truthSpeedMps(fps: number) {
  // clubhead speed at impact on the mat plane, from the generator's geometry
  const s = { ...DEFAULT_SWING, fps };
  const Hi = invertH(homographyFrom4(matRectCm(60, 30), defaultMatCorners(W, H)));
  const p = (t: number) => applyH(Hi, figurePose(s, t, W, H).clubHead);
  const dt = 1e-3;
  const a = p(s.tImpact - dt), b = p(s.tImpact - 2 * dt);
  return Math.hypot(a.x - b.x, a.y - b.y) / dt / 100;
}

describe('clubhead speed', () => {
  for (const fps of [60, 30]) {
    it(`tracks the dark clubhead across the mat band at ${fps} fps (within 15 %)`, () => {
      const s = { ...DEFAULT_SWING, fps };
      const iImpact = Math.round(s.tImpact * fps);
      const before = toGray(renderFakeFrame(Math.round(s.tTakeaway * fps + 0.3 * fps), W, H, s).img);
      const frames = [];
      for (let i = iImpact - 3; i <= iImpact + 3; i++) frames.push({ t: i / fps, gray: toGray(renderFakeFrame(i, W, H, s).img), width: W, height: H });
      const corners = defaultMatCorners(W, H);
      const est = clubheadSpeedFromFrames(frames, before, corners, 60, 30, s.tImpact);
      const truth = truthSpeedMps(fps);
      console.log(`${fps} fps: clubhead ${est.speedMps?.toFixed(1)} m/s from ${est.sightings} sightings, truth ${truth.toFixed(1)} m/s`);
      expect(est.speedMps).not.toBeNull();
      expect(Math.abs(est.speedMps! - truth) / truth).toBeLessThan(0.15);
    });
  }

  it('returns null when nothing dark crosses the mat', () => {
    const s = { ...DEFAULT_SWING, fps: 60 };
    const g = toGray(renderFakeFrame(60, W, H, s).img);
    const est = clubheadSpeedFromFrames([{ t: 1, gray: g, width: W, height: H }, { t: 1.016, gray: g, width: W, height: H }], g, defaultMatCorners(W, H), 60, 30, 1);
    expect(est.speedMps).toBeNull();
  });

  it('wrist fallback: hand speed x the hand-to-head ratio, scaled by height', () => {
    // lead wrist at 9 m/s for a 175 cm golfer: torso 0.504 m, so 9 / 0.504 torso units per second
    const v = wristClubSpeed(9 / (0.288 * 1.75), 175);
    expect(v).toBeGreaterThan(30);
    expect(v).toBeLessThan(42);
    expect(wristClubSpeed(9 / (0.288 * 1.9), 190)).toBeCloseTo(v, 6);
  });
});
