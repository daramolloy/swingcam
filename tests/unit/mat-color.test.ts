// Mat colour thresholds (HSV), learning the colour from a tap, and the fit's candidate reasons.
import { beforeAll, describe, expect, it } from 'vitest';
import { DEFAULT_MAT_COLOR, hsvMask, learnColor, rgbToHsv } from '../../src/vision/matColor.ts';
import { fitMatDebug } from '../../src/vision/matFit.ts';
import { DEFAULT_MAT } from '../../src/vision/matProfile.ts';
import { MatController } from '../../src/engine/matController.ts';
import { defaultMatCorners, drawFloor, drawMat, fillPoly, makeImage, renderMatScene, rng, type RGB } from '../helpers/synth.ts';
import { getCv } from '../helpers/cv.ts';
import type { CV } from '../../src/vision/cv.ts';

const W = 640, H = 360;
let cv: CV;
beforeAll(async () => {
  cv = await getCv();
});

const frac = (m: Uint8Array) => m.reduce((a, v) => a + (v ? 1 : 0), 0) / m.length;

describe('rgbToHsv', () => {
  it('gives hue in degrees and s, v in 0..1', () => {
    expect(rgbToHsv(255, 0, 0)).toEqual({ h: 0, s: 1, v: 1 });
    const g = rgbToHsv(46, 128, 58);
    expect(g.h).toBeGreaterThan(120);
    expect(g.h).toBeLessThan(135);
    expect(rgbToHsv(128, 128, 128).s).toBe(0);
  });
});

describe('hsvMask with the default thresholds', () => {
  it('keeps the green mat and drops a wood floor, a grey floor and white', () => {
    const img = makeImage(4, 1);
    const px: RGB[] = [[46, 128, 58], [150, 110, 70], [120, 120, 118], [226, 232, 224]];
    px.forEach((c, i) => img.data.set([...c, 255], i * 4));
    expect(Array.from(hsvMask(img, DEFAULT_MAT_COLOR))).toEqual([255, 0, 0, 0]);
  });

  it('keeps a pale, warm-lit green (low saturation under indoor light)', () => {
    const img = makeImage(1, 1);
    img.data.set([120, 150, 110, 255]); // tungsten-lit pale green fibre
    expect(hsvMask(img, DEFAULT_MAT_COLOR)[0]).toBe(255);
  });

  it('works on a synthetic scene: most of the mat in, almost none of the floor', () => {
    const img = renderMatScene({ width: W, height: H, corners: defaultMatCorners(W, H), matCm: { w: 60, d: 30 } });
    const m = hsvMask(img, DEFAULT_MAT_COLOR);
    // the mat covers about 7% of this frame
    expect(frac(m)).toBeGreaterThan(0.05);
    expect(frac(m)).toBeLessThan(0.1);
  });
});

describe('learnColor', () => {
  it('learns a blue-green mat from a tap and the mask then finds it', () => {
    const img = makeImage(W, H);
    drawFloor(img, rng(3));
    const corners = defaultMatCorners(W, H);
    const teal: RGB = [30, 120, 130]; // hue ~186, outside the default range
    fillPoly(img, corners, (x, y) => { const n = ((x * 7 + y * 13) % 17) - 8; return [teal[0] + n, teal[1] + n, teal[2] + n]; });
    expect(frac(hsvMask(img, DEFAULT_MAT_COLOR))).toBeLessThan(0.01);
    const cx = (corners[0].x + corners[2].x) / 2, cy = (corners[0].y + corners[2].y) / 2;
    const learned = learnColor(img, cx, cy);
    expect(learned.hueMin).toBeLessThan(186);
    expect(learned.hueMax).toBeGreaterThan(186);
    const fit = fitMatDebug(cv, img, DEFAULT_MAT, learned).fit;
    expect(fit).not.toBeNull();
    fit!.corners.forEach((p, i) => expect(Math.hypot(p.x - corners[i].x, p.y - corners[i].y)).toBeLessThan(3));
  });

  it('ignores a minority of other colours in the tap window (a shoe at the edge of the tap)', () => {
    const img = makeImage(25, 25);
    for (let i = 0; i < 625; i++) img.data.set(i % 25 < 10 ? [50, 50, 60, 255] : [46, 128, 58, 255], i * 4);
    const c = learnColor(img, 12, 12);
    const mid = (c.hueMin + c.hueMax) / 2;
    expect(Math.abs(mid - 129)).toBeLessThan(8);
    expect(c.hueMax - c.hueMin).toBeLessThanOrEqual(60);
  });

  it('wraps around red (hue 350..10)', () => {
    const img = makeImage(20, 20);
    for (let i = 0; i < 400; i++) img.data.set(i % 2 ? [200, 30, 40, 255] : [200, 40, 20, 255], i * 4);
    const c = learnColor(img, 10, 10);
    const m = hsvMask(img, c);
    expect(frac(m)).toBe(1);
  });
});

describe('fitMatDebug', () => {
  it('reports the chosen quadrilateral and the mask', () => {
    const corners = defaultMatCorners(W, H);
    const img = renderMatScene({ width: W, height: H, corners, matCm: { w: 60, d: 30 } });
    const d = fitMatDebug(cv, img, DEFAULT_MAT);
    expect(d.fit).not.toBeNull();
    expect(d.mask.length).toBe(W * H);
    const chosen = d.candidates.filter((c) => c.status === 'chosen');
    expect(chosen).toHaveLength(1);
    expect(chosen[0].quad).toHaveLength(4);
    expect(d.reason).toBe('');
  });

  it('rejects a mat cut off by the frame edge, and says why', () => {
    const img = makeImage(W, H);
    drawFloor(img, rng(1));
    const corners = [{ x: 150, y: 300 }, { x: 500, y: 300 }, { x: 520, y: 360 }, { x: 130, y: 360 }];
    drawMat(img, { width: W, height: H, corners, matCm: { w: 60, d: 30 } });
    const d = fitMatDebug(cv, img, DEFAULT_MAT);
    expect(d.fit).toBeNull();
    expect(d.candidates[0].status).toBe('rejected');
    expect(d.candidates[0].reason).toMatch(/frame edge/);
    expect(d.reason).toMatch(/frame edge/);
  });

  it('rejects a blob that is not four-sided (an L-shaped green towel) and says why', () => {
    const img = makeImage(W, H);
    drawFloor(img, rng(2));
    // fillPoly fills convex shapes: the L is two rectangles
    fillPoly(img, [{ x: 100, y: 150 }, { x: 400, y: 150 }, { x: 400, y: 200 }, { x: 100, y: 200 }], [46, 128, 58]);
    fillPoly(img, [{ x: 100, y: 195 }, { x: 160, y: 195 }, { x: 160, y: 320 }, { x: 100, y: 320 }], [46, 128, 58]);
    const d = fitMatDebug(cv, img, DEFAULT_MAT);
    expect(d.fit).toBeNull();
    expect(d.candidates[0].reason).toMatch(/not four-sided/);
  });

  it('says "too small" below the minimum area', () => {
    const img = makeImage(W, H);
    drawFloor(img, rng(4));
    fillPoly(img, [{ x: 300, y: 200 }, { x: 320, y: 200 }, { x: 320, y: 210 }, { x: 300, y: 210 }], [46, 128, 58]);
    const d = fitMatDebug(cv, img, DEFAULT_MAT);
    expect(d.fit).toBeNull();
    expect(d.reason).toMatch(/too small/);
  });

  it('says so when nothing matches the colour', () => {
    const img = makeImage(W, H);
    drawFloor(img, rng(5));
    const d = fitMatDebug(cv, img, DEFAULT_MAT);
    expect(d.fit).toBeNull();
    expect(d.reason).toMatch(/no pixels match/i);
  });

  it('picks the mat over a larger, non-rectangular green blob', () => {
    const corners = defaultMatCorners(W, H);
    const img = renderMatScene({ width: W, height: H, corners, matCm: { w: 60, d: 30 } });
    // a big green plant-like blob (a triangle) at the top left
    fillPoly(img, [{ x: 20, y: 10 }, { x: 300, y: 20 }, { x: 40, y: 190 }], [40, 140, 50]);
    const d = fitMatDebug(cv, img, DEFAULT_MAT);
    expect(d.fit).not.toBeNull();
    d.fit!.corners.forEach((p, i) => expect(Math.hypot(p.x - corners[i].x, p.y - corners[i].y)).toBeLessThan(3));
    expect(d.candidates.some((c) => c.status === 'rejected')).toBe(true);
  });
});

describe('MatController.reset', () => {
  it('clears manual corners and re-fits at once', () => {
    const corners = defaultMatCorners(W, H);
    const img = renderMatScene({ width: W, height: H, corners, matCm: { w: 60, d: 30 } });
    const m = new MatController();
    m.cv = cv;
    m.configure(60, 30, 30, { w: W, h: H, corners: [{ x: 10, y: 10 }, { x: 100, y: 10 }, { x: 100, y: 50 }, { x: 10, y: 50 }] });
    expect(m.status.source).toBe('manual');
    const st = m.reset(img);
    expect(m.manual).toBeNull();
    expect(st.source).toBe('auto');
    expect(st.notice).toMatch(/found/i);
    st.fit!.corners.forEach((p, i) => expect(Math.hypot(p.x - corners[i].x, p.y - corners[i].y)).toBeLessThan(3));
  });

  it('clears the old fit when the mat is not found, and says why', () => {
    const m = new MatController();
    m.cv = cv;
    m.refit(renderMatScene({ width: W, height: H, corners: defaultMatCorners(W, H), matCm: { w: 60, d: 30 } }));
    expect(m.status.fit).not.toBeNull();
    const empty = makeImage(W, H);
    drawFloor(empty, rng(6));
    const st = m.reset(empty);
    expect(st.fit).toBeNull();
    expect(st.source).toBe('none');
    expect(st.notice).toMatch(/not found.*no pixels match/i);
  });

  it('offers a reset when the re-fit at address finds the mat moved', () => {
    const m = new MatController();
    m.cv = cv;
    m.refit(renderMatScene({ width: W, height: H, corners: defaultMatCorners(W, H), matCm: { w: 60, d: 30 } }));
    const st = m.refit(renderMatScene({ width: W, height: H, corners: defaultMatCorners(W, H, 0, 60), matCm: { w: 60, d: 30 } }));
    expect(st.warning).toMatch(/moved/);
    expect(st.offerReset).toBe(true);
  });
});
