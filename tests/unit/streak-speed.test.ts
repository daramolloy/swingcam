// Clubhead speed from the motion streak (synthetic motion-blurred frames of a clubhead on a
// 1.5 m arc over the mat; the mat homography gives the scale).
import { describe, expect, it } from 'vitest';
import { findStreak, streakSpeed } from '../../src/vision/streak.ts';
import { toGray, type GrayFrame } from '../../src/core/speed.ts';
import { DEFAULT_SWING, defaultMatCorners } from '../helpers/synth.ts';
import { background, blurredFrame, sweepFrame, sweepTruth, type Sweep } from '../helpers/streak.ts';

const W = 640, H = 360;
const corners = defaultMatCorners(W, H);
const bg = background(W, H);
const before = toGray(bg);

/** Frames ending at k / fps + phase (impact at t = 0 falls between frames). */
function frames(sw: Sweep, fps: number, exposureS: number, phase = 0.35, n = 3): GrayFrame[] {
  const out: GrayFrame[] = [];
  for (let k = -n; k <= n; k++) {
    const t = (k + phase) / fps;
    out.push({ t, gray: toGray(sweepFrame(bg, sw, t, exposureS)), width: W, height: H });
  }
  return out;
}

describe('clubhead speed from the streak', () => {
  const cases: { name: string; sw: Sweep; fps: number; exposureS: number; tell: boolean; method: 'pair' | 'exposure' }[] = [
    { name: '60 fps, shutter open the whole frame, 30 m/s', sw: { speedMps: 30 }, fps: 60, exposureS: 1 / 60, tell: false, method: 'exposure' },
    { name: '60 fps, shutter open the whole frame, 40 m/s', sw: { speedMps: 40 }, fps: 60, exposureS: 1 / 60, tell: false, method: 'exposure' },
    { name: '60 fps, left-hander (head moving to image left), 35 m/s', sw: { speedMps: 35, dir: -1 }, fps: 60, exposureS: 1 / 60, tell: false, method: 'exposure' },
    { name: '30 fps with a known 1/120 s shutter, 25 m/s', sw: { speedMps: 25 }, fps: 30, exposureS: 1 / 120, tell: true, method: 'exposure' },
    { name: '60 fps, bright light 1/500 s: two streaks give the speed, 12 m/s chip', sw: { speedMps: 12 }, fps: 60, exposureS: 1 / 500, tell: false, method: 'pair' },
    { name: '120 fps, 1/240 s: two streaks give speed and shutter, 20 m/s', sw: { speedMps: 20 }, fps: 120, exposureS: 1 / 240, tell: false, method: 'pair' },
  ];
  for (const c of cases)
    it(c.name, () => {
      const fr = frames(c.sw, c.fps, c.exposureS);
      const est = streakSpeed(fr, before, corners, 60, 30, 0, c.tell ? { exposureS: c.exposureS } : {});
      const used = est.sightings.filter((x) => !x.truncated).sort((a, b) => Math.abs(a.t - c.exposureS / 2) - Math.abs(b.t - c.exposureS / 2));
      console.log(`${c.name}: ${est.speedMps?.toFixed(1)} m/s by ${est.method}, exposure 1/${(1 / est.exposureS).toFixed(0)} s, streaks ${est.sightings.map((x) => x.lengthCm.toFixed(1) + (x.truncated ? 't' : '')).join(' ')}`);
      expect(est.speedMps, 'speed').not.toBeNull();
      expect(est.method).toBe(c.method);
      const truth = sweepTruth(c.sw, used[0].t, c.exposureS);
      expect(Math.abs(est.speedMps! - truth) / truth).toBeLessThan(0.12);
      // the implied shutter is an upper bound (a streak shorter than the head reads as the head length)
      if (est.method === 'pair') expect(est.exposureS).toBeGreaterThan(0.9 * c.exposureS);
    });

  it('an unknown shorter shutter reads proportionally slow (why the number is badged an estimate)', () => {
    const sw = { speedMps: 35 };
    const est = streakSpeed(frames(sw, 60, 1 / 120, 0.35, 1), before, corners, 60, 30, 0);
    expect(est.method).toBe('exposure');
    expect(est.speedMps!).toBeLessThan(0.6 * 35);
  });

  it('finds no streak when nothing moved (golfer standing still)', () => {
    const s = { ...DEFAULT_SWING, fps: 60 };
    const a = toGray(blurredFrame(bg, s, 1.0, 1 / 60, 2, 3, 1));
    const b = toGray(blurredFrame(bg, s, 1.0, 1 / 60, 2, 3, 9));
    expect(findStreak({ t: 1, gray: a, width: W, height: H }, b, corners, 60, 30)).toBeNull();
    expect(streakSpeed([{ t: 1, gray: a, width: W, height: H }], b, corners, 60, 30, 1).speedMps).toBeNull();
  });
});
