// Divot from the before/after mat frames (green-to-white change), on synthetic mat images:
// warp to top-down, diff the excess-green channel, largest blob, minAreaRect.
import { beforeAll, describe, expect, it } from 'vitest';
import { analyzeDivot } from '../../src/vision/divot.ts';
import { fitFromCorners, fitMat } from '../../src/vision/matFit.ts';
import { DEFAULT_MAT } from '../../src/vision/matProfile.ts';
import { MatScope, type CV } from '../../src/vision/cv.ts';
import { defaultMatCorners, renderMatScene, type Divot } from '../helpers/synth.ts';
import { getCv } from '../helpers/cv.ts';

let cv: CV;
beforeAll(async () => {
  cv = await getCv();
});

const W = 1280, H = 720;
const corners = defaultMatCorners(W, H, 2, 20);
const scene = (divot: Divot | undefined, seed: number, light = 1) =>
  renderMatScene({ width: W, height: H, corners, matCm: { w: 60, d: 30 }, divot, seed, light });
const fit = fitFromCorners(corners, 60, 30, 'manual');

describe('analyzeDivot', () => {
  const cases: { name: string; d: Divot; hand: 'right' | 'left'; path: number; low: number }[] = [
    { name: 'square path, ball-first', d: { cx: 33, cy: 15, length: 12, width: 4, angleDeg: 0 }, hand: 'right', path: 0, low: 3 },
    { name: 'in-to-out 5 degrees', d: { cx: 34, cy: 14, length: 11, width: 3.5, angleDeg: 5 }, hand: 'right', path: 5, low: 4 },
    { name: 'out-to-in 7 degrees, fat (behind the ball)', d: { cx: 27, cy: 16, length: 10, width: 4, angleDeg: -7 }, hand: 'right', path: -7, low: -3 },
    { name: 'left-hander, in-to-out 5 degrees', d: { cx: 26, cy: 14, length: 11, width: 3.5, angleDeg: 175 }, hand: 'left', path: 5, low: 4 },
  ];
  for (const c of cases) {
    it(`recovers centroid, angle and low point: ${c.name}`, () => {
      const scope = new MatScope(cv);
      // a different noise pattern and a 6 % exposure change between the two frames
      const r = analyzeDivot(cv, scene(undefined, 11), scene(c.d, 12, 1.06), fit, DEFAULT_MAT, { ballLineCm: 30, handedness: c.hand });
      expect(r.found).toBe(true);
      console.log(`${c.name}: centroid (${r.centroidCm!.x.toFixed(2)}, ${r.centroidCm!.y.toFixed(2)}) cm, path ${r.pathDeg!.toFixed(2)} deg, entry skew ${r.skewDeg!.toFixed(2)} deg, length ${r.lengthCm!.toFixed(1)} cm, low point ${r.lowPointCm!.toFixed(2)} cm`);
      expect(Math.hypot(r.centroidCm!.x - c.d.cx, r.centroidCm!.y - c.d.cy)).toBeLessThan(0.7);
      expect(Math.abs(r.pathDeg! - c.path)).toBeLessThan(2);
      expect(Math.abs(r.lengthCm! - c.d.length)).toBeLessThan(1.5);
      expect(Math.abs(r.widthCm! - c.d.width)).toBeLessThan(1);
      expect(Math.abs(r.lowPointCm! - c.low)).toBeLessThan(0.7);
      // square entry edge: face matches path (an estimate)
      expect(Math.abs(r.faceDeg! - r.pathDeg!)).toBeLessThan(4); // pixel staircase on rotated edges: about 3 deg worst case
      expect(r.topdown.width).toBe(60 * 8);
      expect(r.topdown.height).toBe(30 * 8);
      scope.close();
      expect(scope.leaked()).toBe(0);
    });
  }

  it('reads an open entry edge as an open face relative to the path (estimate)', () => {
    const d: Divot = { cx: 33, cy: 15, length: 12, width: 6, angleDeg: 2, skewDeg: 10 };
    const r = analyzeDivot(cv, scene(undefined, 11), scene(d, 12), fit, DEFAULT_MAT, { ballLineCm: 30, handedness: 'right' });
    console.log(`skewed entry edge: path ${r.pathDeg!.toFixed(1)}, face ${r.faceDeg!.toFixed(1)} deg`);
    expect(Math.abs(r.pathDeg! - 2)).toBeLessThan(2.5);
    expect(Math.abs(r.faceDeg! - r.pathDeg! - 10)).toBeLessThan(4);
  });

  it('finds no divot when nothing changed but noise and exposure', () => {
    const r = analyzeDivot(cv, scene(undefined, 11), scene(undefined, 13, 0.93), fit, DEFAULT_MAT, { ballLineCm: 30, handedness: 'right' });
    expect(r.found).toBe(false);
  });

  it('works end to end with the auto-fitted mat', () => {
    const before = scene(undefined, 11);
    const auto = fitMat(cv, before, DEFAULT_MAT)!;
    const d: Divot = { cx: 35, cy: 15, length: 12, width: 4, angleDeg: 3 };
    const r = analyzeDivot(cv, before, scene(d, 12), auto, DEFAULT_MAT, { ballLineCm: 30, handedness: 'right' });
    expect(Math.hypot(r.centroidCm!.x - 35, r.centroidCm!.y - 15)).toBeLessThan(0.8);
    expect(Math.abs(r.pathDeg! - 3)).toBeLessThan(2);
  });
});
