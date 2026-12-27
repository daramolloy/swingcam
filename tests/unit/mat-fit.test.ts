// Mat rectangle auto-fit on synthetic mat images (no tape, no tapping): colour segmentation of
// the green mat, largest contour, 4-point fit refined by edge lines. Real OpenCV.js.
import { beforeAll, describe, expect, it } from 'vitest';
import { fitMat, matShiftCm } from '../../src/vision/matFit.ts';
import { DEFAULT_MAT } from '../../src/vision/matProfile.ts';
import type { CV } from '../../src/vision/cv.ts';
import { MatScope } from '../../src/vision/cv.ts';
import { applyH, homographyFrom4, matRectCm } from '../../src/core/homography.ts';
import { defaultMatCorners, drawFigure, figurePose, DEFAULT_SWING, line, renderMatScene, type RGBA } from '../helpers/synth.ts';
import { getCv } from '../helpers/cv.ts';

let cv: CV;
beforeAll(async () => {
  cv = await getCv();
});

const W = 1280, H = 720;
const maxCornerErr = (a: { x: number; y: number }[], b: { x: number; y: number }[]) => Math.max(...a.map((p, i) => Math.hypot(p.x - b[i].x, p.y - b[i].y)));

const cases: { name: string; roll: number; shift: number; light?: number; occlude?: boolean; divot?: boolean }[] = [
  { name: 'square to the camera', roll: 0, shift: 0 },
  { name: 'rolled 4 degrees and off centre', roll: 4, shift: 60 },
  { name: 'rolled -6 degrees', roll: -6, shift: -40 },
  { name: 'dim light (60 %)', roll: 2, shift: 0, light: 0.6 },
  { name: 'golfer, club and shoes in front of the edge', roll: 1, shift: 0, occlude: true },
  { name: 'old white brush marks inside the mat', roll: 0, shift: 0, divot: true },
];

describe('fitMat', () => {
  for (const c of cases) {
    it(`recovers the corners within 2 px: ${c.name}`, () => {
      const corners = defaultMatCorners(W, H, c.roll, c.shift);
      const img: RGBA = renderMatScene({
        width: W, height: H, corners, matCm: { w: 60, d: 30 }, seed: 3, light: c.light,
        divot: c.divot ? { cx: 34, cy: 15, length: 12, width: 4, angleDeg: 3 } : undefined,
      });
      if (c.occlude) {
        drawFigure(img, figurePose(DEFAULT_SWING, 1.5, W, H));
        line(img, { x: 300, y: 700 }, { x: 420, y: 560 }, 6, [20, 20, 20]); // something across the near edge
      }
      const scope = new MatScope(cv);
      const fit = fitMat(cv, img, DEFAULT_MAT);
      expect(fit, 'mat found').not.toBeNull();
      const err = maxCornerErr(fit!.corners, corners);
      console.log(`${c.name}: max corner error ${err.toFixed(2)} px (${fit!.method})`);
      expect(err).toBeLessThan(2);
      // the homography puts the mat centre where it belongs
      const centre = applyH(fit!.matToImage, { x: 30, y: 15 });
      const truthCentre = applyH(homographyFrom4(matRectCm(60, 30), corners), { x: 30, y: 15 });
      expect(Math.hypot(centre.x - truthCentre.x, centre.y - truthCentre.y)).toBeLessThan(2);
      expect(fit!.pxPerCm).toBeGreaterThan(5);
      scope.close();
      expect(scope.leaked()).toBe(0);
    });
  }

  it('returns null when there is no mat in view', () => {
    const img = renderMatScene({ width: W, height: H, corners: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }], matCm: { w: 60, d: 30 } });
    expect(fitMat(cv, img, DEFAULT_MAT)).toBeNull();
  });

  it('reports how far the mat moved between two fits, in cm', () => {
    const a = fitMat(cv, renderMatScene({ width: W, height: H, corners: defaultMatCorners(W, H), matCm: { w: 60, d: 30 } }), DEFAULT_MAT)!;
    const b = fitMat(cv, renderMatScene({ width: W, height: H, corners: defaultMatCorners(W, H, 0, 50), matCm: { w: 60, d: 30 } }), DEFAULT_MAT)!;
    const same = fitMat(cv, renderMatScene({ width: W, height: H, corners: defaultMatCorners(W, H), matCm: { w: 60, d: 30 }, seed: 9 }), DEFAULT_MAT)!;
    // 50 px at about 11-13 px/cm is about 4 cm
    expect(matShiftCm(a, b)).toBeGreaterThan(3);
    expect(matShiftCm(a, b)).toBeLessThan(6);
    expect(matShiftCm(a, same)).toBeLessThan(0.5);
  });
});
