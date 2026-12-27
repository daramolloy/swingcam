import { describe, expect, it } from 'vitest';
import { newRun, step } from '../../src/core/drills.ts';
import { drillBests, loadDrillRuns, saveDrillRun } from '../../src/store/drills.ts';

function memory() {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
}

describe('drill history', () => {
  it('saves finished runs with score and streak and reports the bests per drill', () => {
    const kv = memory();
    let r = newRun('tempo', 1);
    for (const t of [3, 3, 3, 2]) r = step(r, { lowPointCm: 0, tempo: t, shape: null, swayHeadCm: 0, carryM: 0 });
    saveDrillRun(r, kv);
    let r2 = newRun('tempo', 2);
    r2 = step(r2, { lowPointCm: 0, tempo: 3, shape: null, swayHeadCm: 0, carryM: 0 });
    saveDrillRun(r2, kv);
    const runs = loadDrillRuns(kv);
    expect(runs).toHaveLength(2);
    expect(runs[0]).toMatchObject({ id: 'tempo', score: 3, bestStreak: 3, shots: 4 });
    const b = drillBests(runs, 'tempo');
    expect(b).toMatchObject({ runs: 2, bestScore: 3, bestStreak: 3 });
    expect(b.last?.at).toBe(2);
    expect(drillBests(runs, 'sway')).toMatchObject({ runs: 0, bestScore: 0, last: null });
  });
});
