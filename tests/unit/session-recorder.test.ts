// Session recorder: the preallocated raw-landmark ring the app keeps for saving a shot.
import { describe, expect, it } from 'vitest';
import { LandmarkLog } from '../../src/diag/sessionRecorder.ts';
import { DEFAULT_SWING, figurePose } from '../helpers/synth.ts';

describe('LandmarkLog', () => {
  it('returns the entries in a time window, oldest first, with nulls for frames without a pose', () => {
    const log = new LandmarkLog(1, 60);
    for (let i = 0; i < 40; i++) log.push(i / 60, i % 10 === 3 ? null : figurePose(DEFAULT_SWING, i / 60, 640, 360).landmarks);
    const w = log.between(10 / 60, 20 / 60 + 1e-9);
    expect(w.map((e) => Math.round(e.t * 60))).toEqual([10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20]);
    expect(w[3].landmarks).toBeNull();
    const want = figurePose(DEFAULT_SWING, 12 / 60, 640, 360).landmarks[15];
    expect(w[2].landmarks![15].x).toBeCloseTo(want.x, 5);
    expect(w[2].landmarks![15].visibility).toBeCloseTo(want.visibility, 5);
  });

  it('keeps only the last seconds once full (ring)', () => {
    const log = new LandmarkLog(1, 60); // capacity 75
    for (let i = 0; i < 200; i++) log.push(i / 60, null);
    const all = log.between(-1, 100);
    expect(all.length).toBe(log.capacity);
    expect(Math.round(all[0].t * 60)).toBe(200 - log.capacity);
    expect(Math.round(all[all.length - 1].t * 60)).toBe(199);
  });
});
