// Pose robustness: confidence gating, One-Euro smoothing, short occlusions, the hidden wrist,
// single-frame glitches and handedness from the backswing direction.
import { describe, expect, it } from 'vitest';
import { inferHandedness, PoseFilter } from '../../src/pose/poseFilter.ts';
import { SwingStateMachine } from '../../src/core/swingState.ts';
import { DEFAULT_SWING, figurePose, LM, rng } from '../helpers/synth.ts';

type L = { x: number; y: number; z: number; visibility: number };
const W = 1280, H = 720;
const clone = (lm: L[]) => lm.map((p) => ({ ...p }));

function track(fps: number, s = DEFAULT_SWING) {
  const out: { t: number; lm: L[] }[] = [];
  for (let i = 0; i <= Math.round(s.tEnd * fps); i++) out.push({ t: i / fps, lm: figurePose({ ...s, fps }, i / fps, W, H).landmarks });
  return out;
}

const mirror = (lm: L[]) => {
  // a left-hander is the mirror image of a right-hander (left and right joints swap sides too)
  const swap: Record<number, number> = { 11: 12, 12: 11, 13: 14, 14: 13, 15: 16, 16: 15, 23: 24, 24: 23, 25: 26, 26: 25, 27: 28, 28: 27 };
  return lm.map((_, i) => ({ ...lm[swap[i] ?? i], x: 1 - lm[swap[i] ?? i].x }));
};

describe('PoseFilter', () => {
  it('smooths jitter at rest by more than half', () => {
    const f = new PoseFilter();
    const rand = rng(5);
    const still = figurePose(DEFAULT_SWING, 0.1, W, H).landmarks;
    let rawVar = 0, outVar = 0, n = 0;
    for (let i = 0; i < 120; i++) {
      const lm = clone(still).map((p) => ({ ...p, x: p.x + (rand() - 0.5) * 0.01, y: p.y + (rand() - 0.5) * 0.01 }));
      const out = f.update(i / 60, lm)!;
      if (i < 20) continue;
      rawVar += (lm[LM.lWrist].x - still[LM.lWrist].x) ** 2;
      outVar += (out[LM.lWrist].x - still[LM.lWrist].x) ** 2;
      n++;
    }
    console.log(`wrist jitter rms: raw ${Math.sqrt(rawVar / n).toFixed(4)}, filtered ${Math.sqrt(outVar / n).toFixed(4)}`);
    expect(outVar).toBeLessThan(0.25 * rawVar);
  });

  it('keeps the lag small in the fast downswing (under 1.5 % of the frame)', () => {
    const f = new PoseFilter();
    let worst = 0;
    for (const { t, lm } of track(60)) {
      const out = f.update(t, clone(lm))!;
      if (t > DEFAULT_SWING.tTop && t < DEFAULT_SWING.tImpact + 0.05) worst = Math.max(worst, Math.hypot(out[LM.lWrist].x - lm[LM.lWrist].x, out[LM.lWrist].y - lm[LM.lWrist].y));
    }
    console.log(`worst downswing wrist lag ${worst.toFixed(4)}`);
    expect(worst).toBeLessThan(0.015);
  });

  it('holds a low-confidence joint for a short gap and drops it after the hold time', () => {
    const f = new PoseFilter({ holdS: 0.2 });
    const lm = figurePose(DEFAULT_SWING, 0.1, W, H).landmarks;
    for (let i = 0; i < 30; i++) f.update(i / 60, clone(lm));
    const hidden = clone(lm);
    hidden[LM.lHip] = { x: 0.9, y: 0.1, z: 0, visibility: 0.05 }; // garbage position, low confidence
    const a = f.update(30 / 60, hidden)!;
    expect(a[LM.lHip].x).toBeCloseTo(lm[LM.lHip].x, 3);
    expect(a[LM.lHip].visibility).toBeGreaterThan(0.3);
    let last = a;
    for (let i = 31; i < 31 + 20; i++) last = f.update(i / 60, hidden) ?? last;
    // after the hold the core joint is gone: no pose
    expect(f.update(52 / 60, hidden)).toBeNull();
  });

  it('fills a hidden wrist from the other one (the hands are together on the grip)', () => {
    const f = new PoseFilter({ holdS: 0.05 });
    const tr = track(60);
    let worst = 0;
    for (const { t, lm } of tr) {
      const inp = clone(lm);
      if (t > 2.4 && t < 3.6) inp[LM.rWrist] = { x: 0, y: 0, z: 0, visibility: 0.1 }; // trail wrist behind the lead arm
      const out = f.update(t, inp)!;
      if (t > 2.6 && t < 3.6) worst = Math.max(worst, Math.hypot(out[LM.rWrist].x - lm[LM.rWrist].x, out[LM.rWrist].y - lm[LM.rWrist].y));
      expect(out[LM.rWrist].visibility).toBeGreaterThan(0.3);
    }
    expect(worst).toBeLessThan(0.02);
  });

  it('rejects a one-frame glitch (a joint jumping across the frame)', () => {
    const f = new PoseFilter();
    const lm = figurePose(DEFAULT_SWING, 0.1, W, H).landmarks;
    for (let i = 0; i < 30; i++) f.update(i / 60, clone(lm));
    const g = clone(lm);
    g[LM.lWrist] = { x: 0.95, y: 0.05, z: 0, visibility: 0.9 };
    const out = f.update(30 / 60, g)!;
    expect(Math.abs(out[LM.lWrist].x - lm[LM.lWrist].x)).toBeLessThan(0.01);
  });

  it('the swing machine still finds every phase on a noisy, partly occluded track', () => {
    for (const fps of [60, 30]) {
      const f = new PoseFilter();
      const sm = new SwingStateMachine({ aspect: W / H });
      const rand = rng(11);
      const types: string[] = [];
      let impactT = 0;
      for (const { t, lm } of track(fps)) {
        const inp = clone(lm).map((p) => ({ ...p, x: p.x + (rand() - 0.5) * 0.006, y: p.y + (rand() - 0.5) * 0.006 }));
        if (rand() < 0.1) inp[LM.rWrist].visibility = 0.1;
        if (rand() < 0.05) inp[LM.lHip].visibility = 0.1;
        for (const e of sm.update(t, f.update(t, inp))) {
          types.push(e.type);
          if (e.type === 'impact') impactT = e.t;
        }
      }
      expect(types.slice(0, 5), `${fps} fps`).toEqual(['address', 'takeaway', 'top', 'impact', 'after']);
      expect(Math.abs(impactT - DEFAULT_SWING.tImpact)).toBeLessThan(1.5 / fps);
    }
  });

  it('reports the share of core joints measured this frame', () => {
    const f = new PoseFilter();
    const lm = figurePose(DEFAULT_SWING, 0.1, W, H).landmarks;
    f.update(0, clone(lm));
    expect(f.quality).toBeCloseTo(1, 5);
    const h = clone(lm);
    h[LM.lHip].visibility = 0;
    h[LM.rHip].visibility = 0;
    f.update(1 / 60, h);
    expect(f.quality).toBeLessThan(0.8);
  });
});

describe('inferHandedness', () => {
  it('a right-hander takes the hands to image left, a left-hander to image right', () => {
    const tr = track(60);
    const r = inferHandedness(tr.map((x) => ({ t: x.t, lm: x.lm })));
    expect(r.handedness).toBe('right');
    expect(r.confidence).toBeGreaterThan(0.7);
    const l = inferHandedness(tr.map((x) => ({ t: x.t, lm: mirror(x.lm) })));
    expect(l.handedness).toBe('left');
    expect(l.confidence).toBeGreaterThan(0.7);
  });

  it('is unsure without a backswing', () => {
    const lm = figurePose(DEFAULT_SWING, 0.1, W, H).landmarks;
    const r = inferHandedness(Array.from({ length: 60 }, (_, i) => ({ t: i / 60, lm })));
    expect(r.confidence).toBeLessThan(0.3);
  });
});
