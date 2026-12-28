// Wrong placement (down the target line instead of face-on) is detected from the body, the
// hands and the mat; face-on passes; portrait is requested on phones and tablets.
import { describe, expect, it } from 'vitest';
import { cameraAttempts } from '../../src/camera/constraints.ts';
import { matAspect, PLACEMENT_SENTENCE, PlacementCheck } from '../../src/core/placement.ts';
import { DEFAULT_SWING, figurePose } from '../helpers/synth.ts';

const W = 1280, H = 720, A = W / H;
type Lm = { x: number; y: number; z: number; visibility: number };
const pose = (t: number) => figurePose({ ...DEFAULT_SWING, fps: 30 }, t, W, H).landmarks.map((l) => ({ ...l }));
/** seen from the side: the body's left-right collapses, the swing goes into depth */
const sideOn = (lm: Lm[]) => lm.map((l) => ({ ...l, x: 0.5 + (l.x - 0.5) * 0.25, z: (l.x - 0.5) * 2 }));

function feed(c: PlacementCheck, f: (t: number) => Lm[], seconds = 4) {
  for (let i = 0; i < seconds * 30; i++) c.push(i / 30, f(i / 30), A);
}
// face-on mat: 60 cm across, the 30 cm depth foreshortened; down the line: the other way round
const faceOnMat = [{ x: 400, y: 600 }, { x: 880, y: 600 }, { x: 920, y: 690 }, { x: 360, y: 690 }];
const endOnMat = [{ x: 560, y: 560 }, { x: 720, y: 560 }, { x: 780, y: 700 }, { x: 500, y: 700 }];

describe('placement check', () => {
  it('a face-on golfer swinging, with the mat across the picture: face-on', () => {
    const c = new PlacementCheck();
    feed(c, pose, 6);
    const v = c.verdict(faceOnMat);
    expect(v.verdict).toBe('face-on');
    expect(v.shoulderRatio!).toBeGreaterThan(0.25);
  });

  it('seen side-on (down the line): wrong, with the reason', () => {
    const c = new PlacementCheck();
    feed(c, (t) => sideOn(pose(t)), 6);
    const v = c.verdict(null);
    expect(v.verdict).toBe('down-the-line');
    expect(v.reason).toMatch(/side-on/);
  });

  it('a mat that runs into the picture is wrong on its own', () => {
    expect(matAspect(faceOnMat)!).toBeGreaterThan(4);
    expect(matAspect(endOnMat)!).toBeLessThan(2);
    const c = new PlacementCheck();
    feed(c, pose);
    expect(c.verdict(endOnMat).verdict).toBe('down-the-line');
  });

  it('a borderline body counts as down the line only with the hands moving in depth', () => {
    const half = (lm: Lm[], depth: boolean) => lm.map((l) => ({ ...l, x: 0.5 + (l.x - 0.5) * 0.55, z: depth ? (l.x - 0.5) * 3 : 0 }));
    const a = new PlacementCheck();
    feed(a, (t) => half(pose(t), false), 6);
    expect(a.verdict(null).verdict).toBe('face-on');
    const b = new PlacementCheck();
    feed(b, (t) => half(pose(t), true), 6);
    expect(b.verdict(null).verdict).toBe('down-the-line');
  });

  it('nobody in view: unknown', () => {
    const c = new PlacementCheck();
    for (let i = 0; i < 90; i++) c.push(i / 30, null, A);
    expect(c.verdict(null).verdict).toBe('unknown');
    expect(PLACEMENT_SENTENCE).toMatch(/faces your chest/);
  });

  it('phones and tablets ask for a portrait stream (9:16, height > width); laptops keep landscape', () => {
    const p = cameraAttempts('front', { width: 1280, height: 720, fps: 60, portrait: true })[0] as MediaTrackConstraints;
    expect(p).toMatchObject({ width: { ideal: 720 }, height: { ideal: 1280 }, aspectRatio: { ideal: 9 / 16 } });
    const l = cameraAttempts('front', { width: 1280, height: 720, fps: 60 })[0] as MediaTrackConstraints;
    expect(l.aspectRatio).toBeUndefined();
  });
});
