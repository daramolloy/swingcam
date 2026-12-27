import { describe, expect, it } from 'vitest';
import { applyH, homographyFrom4, invertH, matRectCm, orderCorners, pxPerCmAt } from '../../src/core/homography.ts';
import { defaultMatCorners } from '../helpers/synth.ts';

describe('homography', () => {
  const corners = defaultMatCorners(1280, 720, 3);
  const H = homographyFrom4(matRectCm(60, 30), corners);

  it('maps the mat rectangle onto the image corners', () => {
    matRectCm(60, 30).forEach((p, i) => {
      const q = applyH(H, p);
      expect(q.x).toBeCloseTo(corners[i].x, 6);
      expect(q.y).toBeCloseTo(corners[i].y, 6);
    });
  });

  it('round trips image -> mat -> image within 1e-6 px', () => {
    const Hi = invertH(H);
    for (let k = 0; k < 50; k++) {
      const p = { x: 300 + 13.7 * k, y: 560 + (k % 7) * 11 };
      const back = applyH(H, applyH(Hi, p));
      expect(Math.hypot(back.x - p.x, back.y - p.y)).toBeLessThan(1e-6);
    }
  });

  it('orders shuffled corners as TL, TR, BR, BL', () => {
    const shuffled = [corners[2], corners[0], corners[3], corners[1]];
    expect(orderCorners(shuffled)).toEqual(corners);
  });

  it('gives a sensible scale: near edge has more px per cm than the far edge', () => {
    const far = pxPerCmAt(H, { x: 30, y: 0 });
    const near = pxPerCmAt(H, { x: 30, y: 30 });
    expect(near).toBeGreaterThan(far);
    expect(far).toBeGreaterThan(5);
  });
});
