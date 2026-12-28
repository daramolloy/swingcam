// Divot robustness: sensor noise, sparse and half-turned (partial) brushing, camera shake between
// the before and after frames, lint specks, the golfer's shadow and exposure changes, a dim room
// and a low camera. Each case also checks there is no divot when nothing was brushed.
import { beforeAll, describe, expect, it } from 'vitest';
import { analyzeDivot, registerShift } from '../../src/vision/divot.ts';
import { fitFromCorners } from '../../src/vision/matFit.ts';
import { DEFAULT_MAT } from '../../src/vision/matProfile.ts';
import { liveMats, type CV } from '../../src/vision/cv.ts';
import { renderScene, type Scene } from '../helpers/floors.ts';
import { getCv } from '../helpers/cv.ts';

let cv: CV;
beforeAll(async () => {
  cv = await getCv();
});

const GREEN: [number, number, number] = [46, 128, 58];
const D = { cx: 34, cy: 14, length: 11, width: 3.5, angleDeg: 5 };
const base: Scene = { width: 1280, height: 720, floor: 'wood', light: 'neutral', placement: 'default', noise: 3, matColor: GREEN };

const cases: { name: string; before: Partial<Scene>; after: Partial<Scene>; checkEmpty?: boolean }[] = [
  { name: 'heavy sensor noise', before: { noise: 16 }, after: { noise: 16 }, checkEmpty: true },
  { name: 'half the fibres brushed', before: {}, after: { brush: { fraction: 0.5, strength: 1 } } },
  { name: 'a third of the fibres brushed', before: {}, after: { brush: { fraction: 0.3, strength: 1 } } },
  { name: 'fibres only half turned', before: {}, after: { brush: { fraction: 0.85, strength: 0.45 } } },
  { name: 'light partial brush (40 % of fibres, 60 % turned)', before: {}, after: { brush: { fraction: 0.4, strength: 0.6 } } },
  { name: 'camera shake of 1.5 px', before: {}, after: { shift: { x: 1.5, y: 1 } }, checkEmpty: true },
  { name: 'camera shake of 3 px', before: {}, after: { shift: { x: 3, y: -2 } }, checkEmpty: true },
  { name: 'lint and tee specks', before: {}, after: { specks: 40 }, checkEmpty: true },
  { name: 'golfer shadow on the after frame', before: {}, after: { shadow: 'soft' }, checkEmpty: true },
  { name: 'exposure drop of 30 %', before: {}, after: { exposure: 0.7 }, checkEmpty: true },
  { name: 'dim room with noise', before: { exposure: 0.4, noise: 8 }, after: { exposure: 0.4, noise: 8 }, checkEmpty: true },
  { name: 'low camera, partial brush', before: { placement: 'low' }, after: { placement: 'low', brush: { fraction: 0.5, strength: 0.7 } } },
];

describe('analyzeDivot robustness (1280 x 720)', () => {
  for (const c of cases)
    it(c.name, () => {
      const before = renderScene({ ...base, ...c.before, seed: 11 });
      const after = renderScene({ ...base, ...c.after, seed: 12, divot: D });
      const fit = fitFromCorners(before.corners, 60, 30, 'manual');
      const live = liveMats();
      const r = analyzeDivot(cv, before.img, after.img, fit, DEFAULT_MAT, { ballLineCm: 30, handedness: 'right' });
      expect(liveMats()).toBe(live);
      expect(r.found).toBe(true);
      console.log(`${c.name}: centroid off ${Math.hypot(r.centroidCm!.x - D.cx, r.centroidCm!.y - D.cy).toFixed(2)} cm, path ${r.pathDeg!.toFixed(1)} deg, ${r.lengthCm!.toFixed(1)} x ${r.widthCm!.toFixed(1)} cm`);
      expect(Math.hypot(r.centroidCm!.x - D.cx, r.centroidCm!.y - D.cy)).toBeLessThan(0.7);
      expect(Math.abs(r.pathDeg! - D.angleDeg)).toBeLessThan(2);
      expect(Math.abs(r.lengthCm! - D.length)).toBeLessThan(1.5);
      expect(Math.abs(r.widthCm! - D.width)).toBeLessThan(1);
      expect(Math.abs(r.lowPointCm! - (D.cx - 30))).toBeLessThan(0.7);
      if (c.checkEmpty) {
        const empty = renderScene({ ...base, ...c.after, seed: 13 });
        expect(analyzeDivot(cv, before.img, empty.img, fit, DEFAULT_MAT, { ballLineCm: 30, handedness: 'right' }).found, 'no divot when nothing was brushed').toBe(false);
      }
    });

  it('registerShift recovers a known shift and keeps a still pair still', () => {
    const W = 120, H = 60;
    const b = new Float32Array(W * H);
    for (let y = 10; y < 50; y++) for (let x = 20; x < 100; x++) b[y * W + x] = 0.2;
    const a = new Float32Array(W * H);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) a[y * W + x] = b[Math.min(H - 1, Math.max(0, y - 2)) * W + Math.min(W - 1, Math.max(0, x + 1))];
    expect(registerShift(b, a, W, H)).toEqual({ dx: -1, dy: 2 });
    expect(registerShift(b, b, W, H)).toEqual({ dx: 0, dy: 0 });
  });
});
