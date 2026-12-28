// UX fix 1: setup steps that need the golfer in position latch once green for about a second,
// then advance by themselves after a visible 3-2-1 countdown; Next stays tappable and only asks
// to confirm when the step was never green.
import { describe, expect, it } from 'vitest';
import { COUNTDOWN_S, LATCH_S, StepGate, type GateView } from '../../src/core/stepGate.ts';

const DT = 0.1;
function run(green: (t: number) => boolean, seconds: number, g = new StepGate(), at?: (t: number, v: GateView) => void) {
  const views: (GateView & { t: number })[] = [];
  for (let i = 0; i <= Math.round(seconds / DT); i++) {
    const t = i * DT;
    const v = g.update(t, green(t));
    at?.(t, v);
    views.push({ ...v, t });
  }
  return { g, views };
}

describe('StepGate', () => {
  it('latches after being green for LATCH_S, counts 3-2-1 and advances once', () => {
    const { views } = run(() => true, 8);
    const latchAt = views.find((v) => v.latched)!.t;
    expect(latchAt).toBeGreaterThanOrEqual(LATCH_S - 1e-9);
    expect(latchAt).toBeLessThan(LATCH_S + 0.15);
    const counts = views.map((v) => v.count).filter((c, i, a) => c !== null && a[i - 1] !== c);
    expect(counts).toEqual([3, 2, 1]);
    const adv = views.filter((v) => v.advance);
    expect(adv).toHaveLength(1);
    expect(adv[0].t).toBeCloseTo(latchAt + COUNTDOWN_S, 1);
    expect(views.filter((v) => v.cue)).toHaveLength(1);
  });

  it('does not latch on flickers shorter than LATCH_S', () => {
    const { views } = run((t) => t % 1.5 < 0.8, 10);
    expect(views.some((v) => v.latched)).toBe(false);
    expect(views.some((v) => v.advance)).toBe(false);
    expect(views[views.length - 1].everGreen).toBe(true);
  });

  it('stays latched and keeps counting when the check drops after latching', () => {
    const { views } = run((t) => t < 1.3, 6);
    expect(views.filter((v) => v.advance)).toHaveLength(1);
    expect(views[views.length - 1].latched).toBe(true);
  });

  it('Wait stops the countdown; the step stays latched and Next needs no confirmation', () => {
    const g = new StepGate();
    // tapped at t = 2 s, during the countdown
    const { views } = run(() => true, 8, g, (t) => { if (Math.abs(t - 2) < 1e-6) g.hold(); });
    expect(views.some((v) => v.advance)).toBe(false);
    expect(views[views.length - 1].count).toBeNull();
    expect(g.needsConfirm()).toBe(false);
  });

  it('Next asks to confirm only when the step was never green', () => {
    const never = new StepGate();
    run(() => false, 3, never);
    expect(never.needsConfirm()).toBe(true);
    const once = new StepGate();
    run((t) => t > 1 && t < 1.2, 3, once);
    expect(once.needsConfirm()).toBe(false);
  });
});
