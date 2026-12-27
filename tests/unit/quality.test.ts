// Adaptive quality: pose input size and pose rate follow the measured pose time.
import { describe, expect, it } from 'vitest';
import { AdaptiveQuality, LEVELS } from '../../src/perf/quality.ts';

/** Feed pose calls of `ms` at camera `fps` for `seconds`, honouring the stride. */
function run(q: AdaptiveQuality, ms: number, fps: number, seconds: number, t0 = 0) {
  const dt = 1000 / fps;
  let t = t0;
  for (let k = 0; t < t0 + seconds * 1000; k++, t += dt) if (q.shouldRunPose(k)) q.record(t, ms, fps);
  return t;
}

describe('AdaptiveQuality', () => {
  it('holds the top level while pose fits the frame budget', () => {
    const q = new AdaptiveQuality();
    run(q, 12, 30, 10);
    expect(q.level).toBe(0);
    expect(q.current).toEqual(LEVELS[0]);
  });

  it('steps down (smaller input, then fewer pose calls) when pose is slower than the frame', () => {
    const q = new AdaptiveQuality();
    run(q, 60, 30, 3);
    expect(q.level).toBeGreaterThan(0);
    const t = run(q, 60, 30, 10, 3000);
    // 60 ms per call fits only every second or third frame at 30 fps
    expect(q.current.stride).toBeGreaterThanOrEqual(2);
    expect(q.changes).toBeGreaterThan(0);
    // and comes back up once pose is fast again
    const before = q.level;
    run(q, 8, 30, 15, t);
    expect(q.level).toBeLessThan(before);
  });

  it('does not react to the warm-up call or a single stall', () => {
    const q = new AdaptiveQuality();
    q.record(0, 509, 30);
    let t = 33;
    for (let k = 0; k < 60; k++, t += 33) q.record(t, k === 30 ? 900 : 10, 30);
    expect(q.level).toBe(0);
  });

  it('waits between changes (cool-down), so one slow patch moves at most one level a second', () => {
    const q = new AdaptiveQuality();
    run(q, 200, 30, 1.5);
    expect(q.level).toBeLessThanOrEqual(2);
  });

  it('respects a floor (battery saver) and a start level', () => {
    const q = new AdaptiveQuality({ start: 1 });
    expect(q.level).toBe(1);
    q.setFloor(3);
    expect(q.level).toBe(3);
    run(q, 2, 30, 20);
    expect(q.level).toBe(3);
  });

  it('runs pose on every stride-th frame', () => {
    const q = new AdaptiveQuality({ start: LEVELS.findIndex((l) => l.stride === 2) });
    expect([0, 1, 2, 3].map((k) => q.shouldRunPose(k))).toEqual([true, false, true, false]);
  });
});
