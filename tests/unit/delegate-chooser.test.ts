import { describe, expect, it } from 'vitest';
import { DelegateChooser, EARLY_CALLS, PoseTiming, SLOW_MS, STEADY_CALLS, VERY_SLOW_MS, WARMUP_CALLS } from '../../src/pose/delegateChooser.ts';

const feed = (c: DelegateChooser, ms: number, n: number) => {
  let out = null;
  for (let i = 0; i < n && !out; i++) out = c.record(ms);
  return out;
};

describe('PoseTiming', () => {
  it('keeps the first (warm-up) call out of the steady-state mean', () => {
    const t = new PoseTiming();
    t.add(509);
    for (let i = 0; i < 20; i++) t.add(20);
    expect(t.warmupMs).toBe(509);
    expect(t.steadyMs).toBeCloseTo(20, 6);
  });

  it('has no steady state during the warm-up calls', () => {
    const t = new PoseTiming();
    for (let i = 0; i < WARMUP_CALLS; i++) t.add(100);
    expect(t.steadyMs).toBeNull();
  });
});

describe('DelegateChooser', () => {
  it('keeps a fast GPU and locks', () => {
    const c = new DelegateChooser('auto');
    c.record(509); // warm-up
    expect(feed(c, 25, 40)).toBeNull();
    expect(c.current).toBe('GPU');
    expect(c.locked).toBe(true);
  });

  it('does not decide on the warm-up call alone', () => {
    const c = new DelegateChooser('auto');
    expect(c.record(509)).toBeNull();
    expect(c.pending).toBeNull();
  });

  it('tries the CPU when the GPU steady state is over the limit, then keeps the CPU if faster', () => {
    const c = new DelegateChooser('auto');
    c.record(509);
    const sw = feed(c, SLOW_MS + 60, WARMUP_CALLS + STEADY_CALLS + 5);
    expect(sw).toBe('CPU');
    expect(c.describe()).toContain('trying CPU');
    // no second request while the new landmarker is being made
    expect(c.record(SLOW_MS + 60)).toBeNull();
    c.switched('CPU');
    c.record(230); // CPU warm-up
    expect(feed(c, 40, 30)).toBeNull();
    expect(c.current).toBe('CPU');
    expect(c.locked).toBe(true);
    const text = c.describe();
    expect(text).toMatch(/GPU 1\d\d ms \(warm-up 509\)/);
    expect(text).toMatch(/CPU 40 ms \(warm-up 230\)/);
    expect(text).toContain('✓CPU');
  });

  it('gives up on a very slow GPU (software WebGL, old phones) after a few calls, not the full window', () => {
    const c = new DelegateChooser('auto');
    c.record(2000);
    let sw = null, n = 0;
    while (!sw && n < 100) { sw = c.record(VERY_SLOW_MS + 100); n++; }
    expect(sw).toBe('CPU');
    expect(n).toBe(WARMUP_CALLS - 1 + EARLY_CALLS);
    expect(n).toBeLessThan(WARMUP_CALLS + STEADY_CALLS);
  });

  it('goes back to the GPU when the CPU is even slower', () => {
    const c = new DelegateChooser('auto');
    expect(feed(c, 90, 40)).toBe('CPU');
    c.switched('CPU');
    expect(feed(c, 200, 40)).toBe('GPU');
    c.switched('GPU');
    expect(c.current).toBe('GPU');
    expect(feed(c, 90, 40)).toBeNull();
  });

  it('stays put when the CPU landmarker cannot be created', () => {
    const c = new DelegateChooser('auto');
    expect(feed(c, 90, 40)).toBe('CPU');
    c.switched(null);
    expect(c.current).toBe('GPU');
    expect(feed(c, 90, 40)).toBeNull();
  });

  it('never switches when the delegate is forced (?delegate=gpu / cpu)', () => {
    for (const mode of ['GPU', 'CPU'] as const) {
      const c = new DelegateChooser(mode);
      expect(c.current).toBe(mode);
      expect(feed(c, 500, 60)).toBeNull();
    }
  });

  it('starts locked on the CPU when the GPU delegate failed to load', () => {
    const c = new DelegateChooser('auto', 'CPU');
    expect(feed(c, 500, 60)).toBeNull();
  });
});
