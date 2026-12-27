// Mat fit on synthetic indoor floors and light: wood, carpet, tiles, concrete and an olive
// carpet; neutral, warm, cool and tungsten light; soft, hard and deep shadows; a dim room;
// low, high and tilted camera placements; and a custom mat whose colour is learned from a tap.
import { beforeAll, describe, expect, it } from 'vitest';
import { fitMatRobust } from '../../src/vision/illumination.ts';
import { canonicalize, learnMatColors } from '../../src/vision/customMat.ts';
import { analyzeDivot } from '../../src/vision/divot.ts';
import { DEFAULT_MAT } from '../../src/vision/matProfile.ts';
import { fitFromCorners } from '../../src/vision/matFit.ts';
import { liveMats, type CV } from '../../src/vision/cv.ts';
import { orderCorners, type Pt } from '../../src/core/homography.ts';
import { FLOORS, LIGHTS, PLACEMENTS, renderScene, type Scene } from '../helpers/floors.ts';
import { drawFigure, figurePose, DEFAULT_SWING } from '../helpers/synth.ts';
import { getCv } from '../helpers/cv.ts';

let cv: CV;
beforeAll(async () => {
  cv = await getCv();
});

const W = 640, H = 360;
const maxErr = (a: Pt[], b: Pt[]) => Math.max(...a.map((p, i) => Math.hypot(p.x - b[i].x, p.y - b[i].y)));
const base = (s: Partial<Scene>): Scene => ({ width: W, height: H, floor: 'plain', light: 'neutral', placement: 'default', noise: 4, ...s });

/** Corner error in cm on the mat (px / px-per-cm): fair across placements and resolutions. */
function errCm(s: Scene) {
  const { img, corners } = renderScene(s);
  const before = liveMats();
  const r = fitMatRobust(cv, img, DEFAULT_MAT);
  expect(liveMats()).toBe(before);
  expect(r.fit, 'mat found').not.toBeNull();
  return { cm: maxErr(r.fit!.corners, corners) / r.fit!.pxPerCm, px: maxErr(r.fit!.corners, corners), r };
}

describe('mat fit on floors and light (640 x 360, corners within 0.5 cm)', () => {
  for (const floor of FLOORS)
    for (const light of LIGHTS)
      it(`${floor}, ${light} light`, () => {
        const e = errCm(base({ floor, light, seed: 3 }));
        expect(e.cm).toBeLessThan(0.5);
      });
});

describe('mat fit with shadows and a dim room', () => {
  for (const floor of ['wood', 'tiles', 'greenCarpet'] as const)
    for (const shadow of ['soft', 'hard', 'deep'] as const)
      for (const exposure of [1, 0.4])
        it(`${floor}, ${shadow} shadow, exposure ${exposure}`, () => {
          const e = errCm(base({ floor, shadow, exposure, light: 'warm' }));
          console.log(`${floor} ${shadow} ${exposure}: ${e.px.toFixed(2)} px via ${e.r.variant}`);
          expect(e.cm).toBeLessThan(0.5);
        });
});

describe('mat fit from low, high and tilted placements', () => {
  for (const placement of PLACEMENTS)
    for (const floor of ['wood', 'carpet'] as const)
      it(`${placement} camera, ${floor}`, () => {
        expect(errCm(base({ floor, placement })).cm).toBeLessThan(0.5);
      });

  it('at the camera resolution (1280 x 720) the corners are within 2 px, low camera and deep shadow included', () => {
    for (const s of [base({ width: 1280, height: 720, placement: 'low', floor: 'wood' }), base({ width: 1280, height: 720, shadow: 'deep', floor: 'tiles', light: 'tungsten' })]) {
      const e = errCm(s);
      console.log(`1280: ${s.placement} ${s.shadow ?? ''}: ${e.px.toFixed(2)} px`);
      expect(e.px).toBeLessThan(2);
    }
  });

  it('with the golfer standing on the mat edge', () => {
    const { img, corners } = renderScene(base({ floor: 'wood', light: 'cool' }));
    drawFigure(img, figurePose(DEFAULT_SWING, 1.5, W, H));
    const r = fitMatRobust(cv, img, DEFAULT_MAT);
    expect(maxErr(r.fit!.corners, corners) / r.fit!.pxPerCm).toBeLessThan(0.5);
  });
});

describe('no mat in view', () => {
  for (const floor of FLOORS)
    it(`finds nothing on a bare ${floor} floor`, () => {
      for (const light of ['warm', 'cool'] as const) {
        const { img } = renderScene(base({ floor, light, mat: false, shadow: 'soft' }));
        expect(fitMatRobust(cv, img, DEFAULT_MAT).fit, light).toBeNull();
      }
    });
});

describe('custom mat learned from a tap', () => {
  const mats: { name: string; color: [number, number, number]; floor: Scene['floor'] }[] = [
    { name: 'blue mat on wood', color: [40, 70, 150], floor: 'wood' },
    { name: 'red mat on tiles', color: [160, 40, 45], floor: 'tiles' },
    { name: 'teal mat on carpet', color: [30, 120, 120], floor: 'carpet' },
  ];
  for (const m of mats)
    it(`${m.name}: the tap learns the colour and the fit finds the corners`, () => {
      const { img, corners } = renderScene(base({ floor: m.floor, matColor: m.color, light: 'warm', shadow: 'soft' }));
      const c = corners.reduce((a, p) => ({ x: a.x + p.x / 4, y: a.y + p.y / 4 }), { x: 0, y: 0 });
      const model = learnMatColors(img, c.x, c.y)!;
      expect(model).not.toBeNull();
      expect(model.spread).toBeLessThan(0.03);
      const r = fitMatRobust(cv, img, DEFAULT_MAT, { prep: (x) => canonicalize(x, model) });
      expect(r.fit).not.toBeNull();
      expect(maxErr(r.fit!.corners, corners) / r.fit!.pxPerCm).toBeLessThan(0.5);
    });

  it('the default green mat is not found with a blue model (the model really is the colour)', () => {
    const blue = renderScene(base({ floor: 'wood', matColor: [40, 70, 150] }));
    const c = blue.corners.reduce((a, p) => ({ x: a.x + p.x / 4, y: a.y + p.y / 4 }), { x: 0, y: 0 });
    const model = learnMatColors(blue.img, c.x, c.y)!;
    const green = renderScene(base({ floor: 'wood' }));
    expect(fitMatRobust(cv, green.img, DEFAULT_MAT, { prep: (x) => canonicalize(x, model) }).fit).toBeNull();
  });

  it('a divot on the custom mat is found through the canonicalised frames', () => {
    const divot = { cx: 34, cy: 15, length: 12, width: 4, angleDeg: 4 };
    const before = renderScene(base({ floor: 'wood', matColor: [40, 70, 150], seed: 4 }));
    const after = renderScene(base({ floor: 'wood', matColor: [40, 70, 150], seed: 5, divot }));
    const c = before.corners.reduce((a, p) => ({ x: a.x + p.x / 4, y: a.y + p.y / 4 }), { x: 0, y: 0 });
    const model = learnMatColors(before.img, c.x, c.y)!;
    const fit = fitFromCorners(orderCorners(before.corners), 60, 30, 'manual');
    const d = analyzeDivot(cv, canonicalize(before.img, model), canonicalize(after.img, model), fit, DEFAULT_MAT, { ballLineCm: 30, handedness: 'right' });
    expect(d.found).toBe(true);
    expect(Math.hypot(d.centroidCm!.x - 34, d.centroidCm!.y - 15)).toBeLessThan(1);
  });

  it('returns null for a tap in deep shadow or off the image', () => {
    const { img } = renderScene(base({ exposure: 0.05 }));
    expect(learnMatColors(img, W / 2, H * 0.88)).toBeNull();
    expect(learnMatColors(img, -100, -100)).toBeNull();
  });
});
