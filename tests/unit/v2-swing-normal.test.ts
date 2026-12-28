// The 'normal' sensitivity (the app default): real swings, with real timing, pose jitter, a
// weight shift and hands not quite together, still give a shot; walking and waving still do not;
// every rejected attempt says why, with its numbers.
import { describe, expect, it } from 'vitest';
import { SENSITIVITY, SwingStateMachine, type Sensitivity, type SwingEvent } from '../../src/core/swingState.ts';
import { DEFAULT_SWING, figurePose, rng, type SwingScript } from '../helpers/synth.ts';

type Lm = { x: number; y: number; z: number; visibility: number };
const W = 1280, H = 720;
const LWR = 15, RWR = 16, LHIP = 23, RHIP = 24;

function run(s: SwingScript, mod: (lm: Lm[], t: number) => Lm[] | null = (l) => l, sens: Sensitivity = 'normal', seconds = s.tEnd) {
  const m = new SwingStateMachine({ aspect: W / H });
  m.setSensitivity(sens);
  const events: SwingEvent[] = [];
  for (let i = 0; i < seconds * s.fps; i++) {
    const t = i / s.fps;
    events.push(...m.update(t, mod(figurePose(s, t, W, H).landmarks.map((l) => ({ ...l })), t)));
    if (m.state === 'PROCESS') m.finishProcessing();
  }
  return { m, events, types: events.map((e) => e.type) };
}
const shot = (types: string[]) => types.filter((t) => t === 'impact').length;

describe("'normal' swing detection", () => {
  it('a slow 2.6 s backswing is a swing', () => {
    const s: SwingScript = { ...DEFAULT_SWING, fps: 30, tTop: DEFAULT_SWING.tTakeaway + 2.6, tImpact: DEFAULT_SWING.tTakeaway + 2.9, tFinish: DEFAULT_SWING.tTakeaway + 3.4, tEnd: 7 };
    expect(shot(run(s).types)).toBe(1);
  });

  it('a quick 0.12 s downswing is a swing', () => {
    const s: SwingScript = { ...DEFAULT_SWING, fps: 60, tImpact: DEFAULT_SWING.tTop + 0.12, tFinish: DEFAULT_SWING.tTop + 0.6 };
    expect(shot(run(s).types)).toBe(1);
  });

  it('only 0.7 s still at address is enough', () => {
    const s: SwingScript = { ...DEFAULT_SWING, fps: 30, tTakeaway: DEFAULT_SWING.tIdleEnd + 0.7, tTop: DEFAULT_SWING.tIdleEnd + 1.6, tImpact: DEFAULT_SWING.tIdleEnd + 1.9, tFinish: DEFAULT_SWING.tIdleEnd + 2.4 };
    expect(shot(run(s).types)).toBe(1);
  });

  it('pose jitter (6 px at 30 fps), hands 1.1 torso apart and a weight shift still give one swing', () => {
    const s = { ...DEFAULT_SWING, fps: 30 };
    const rand = rng(5);
    const { types } = run(s, (lm, t) => {
      // hands a little apart on the grip (pose often reports the wrists wide)
      lm[LWR].x += 0.06;
      lm[RWR].x -= 0.06;
      // hips slide 0.35 torso towards the target in the downswing and stay there
      const k = Math.max(0, Math.min(1, (t - s.tTop) / (s.tImpact - s.tTop))) * 0.35 * 0.22 / (W / H);
      lm[LHIP].x += k;
      lm[RHIP].x += k;
      return lm.map((l) => ({ ...l, x: l.x + ((rand() - 0.5) * 6) / W, y: l.y + ((rand() - 0.5) * 6) / H }));
    });
    expect(shot(types)).toBe(1);
  });

  it('the same jittery swing is rejected by strict, accepted by relaxed', () => {
    const s = { ...DEFAULT_SWING, fps: 30, tTop: DEFAULT_SWING.tTakeaway + 2.6, tImpact: DEFAULT_SWING.tTakeaway + 2.9, tFinish: DEFAULT_SWING.tTakeaway + 3.4, tEnd: 7 };
    expect(shot(run(s, undefined, 'strict').types)).toBe(0);
    expect(shot(run(s, undefined, 'relaxed').types)).toBe(1);
  });

  it('walking across, a quick flick and a slow lift-and-lower are still not swings', () => {
    const walk = run({ ...DEFAULT_SWING, fps: 60 }, (lm, t) => lm.map((l) => ({ ...l, x: l.x - 0.45 + 0.15 * t })), 'normal', 6);
    expect(shot(walk.types)).toBe(0);
    const flick: SwingScript = { ...DEFAULT_SWING, fps: 60, tTop: DEFAULT_SWING.tTakeaway + 0.25, tImpact: DEFAULT_SWING.tTakeaway + 0.31, tFinish: DEFAULT_SWING.tTakeaway + 0.8 };
    expect(shot(run(flick).types)).toBe(0);
    const slow: SwingScript = { ...DEFAULT_SWING, fps: 60, tImpact: DEFAULT_SWING.tTop + 1.5, tFinish: DEFAULT_SWING.tTop + 2 };
    expect(shot(run(slow).types)).toBe(0);
  });

  it('a rejected attempt says why with its numbers, and is logged', () => {
    const flick: SwingScript = { ...DEFAULT_SWING, fps: 60, tTop: DEFAULT_SWING.tTakeaway + 0.25, tImpact: DEFAULT_SWING.tTakeaway + 0.31, tFinish: DEFAULT_SWING.tTakeaway + 0.8 };
    const { m, events } = run(flick);
    const idle = events.find((e) => e.type === 'idle') as Extract<SwingEvent, { type: 'idle' }>;
    expect(idle.reason).toMatch(/^rejected: backswing 0\.\d\d s < 0.4 s/);
    expect(m.rejects.at(-1)!.backswingS).toBeGreaterThan(0);
    const slow: SwingScript = { ...DEFAULT_SWING, fps: 60, tImpact: DEFAULT_SWING.tTop + 1.5, tFinish: DEFAULT_SWING.tTop + 2 };
    const r = run(slow).m.rejects.at(-1)!;
    expect(r.reason).toMatch(/downswing/);
    expect(r.downswingS).toBeGreaterThan(0.9);
  });

  it('the live hint names the failing arming condition', () => {
    const m = new SwingStateMachine({ aspect: W / H });
    m.setSensitivity('normal');
    const base = () => figurePose(DEFAULT_SWING, DEFAULT_SWING.tIdleEnd + 0.1, W, H).landmarks.map((l) => ({ ...l }));
    const at = (lm: Lm[]) => { for (let i = 0; i < 10; i++) m.update(i / 30, lm); return m.hint; };
    const apart = base(); apart[LWR].x += 0.1; apart[RWR].x -= 0.1;
    expect(at(apart)).toMatch(/^hands not together/);
    expect(at(base().map((l) => ({ ...l, x: l.x + 0.4 })))).toMatch(/^not over the mat/);
    expect(at(figurePose(DEFAULT_SWING, 0, W, H).landmarks.map((l) => ({ ...l })))).toMatch(/^hands not at address/);
  });

  it('setSensitivity switches presets both ways', () => {
    const m = new SwingStateMachine({ aspect: 2 });
    m.setSensitivity('relaxed');
    expect(m.opts.downswingS).toEqual(SENSITIVITY.relaxed.downswingS);
    m.setSensitivity('strict');
    expect(m.opts.downswingS).toEqual([0.15, 0.6]);
    expect(m.opts.aspect).toBe(2);
  });
});
