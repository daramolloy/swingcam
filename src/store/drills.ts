// Drill history: finished runs (score and best streak) in localStorage, newest last.
import type { DrillId, DrillRun } from '../core/drills.ts';

const KEY = 'swingcam.drills.v1';
const MAX = 200;

export type DrillRecord = { id: DrillId; at: number; score: number; bestStreak: number; shots: number };
type KV = Pick<Storage, 'getItem' | 'setItem'>;

const store = (): KV | null => (typeof localStorage === 'undefined' ? null : localStorage);

export function loadDrillRuns(kv: KV | null = store()): DrillRecord[] {
  try {
    const raw = kv?.getItem(KEY);
    return raw ? (JSON.parse(raw) as DrillRecord[]) : [];
  } catch {
    return [];
  }
}

export function saveDrillRun(run: DrillRun, kv: KV | null = store()): DrillRecord[] {
  const rec: DrillRecord = { id: run.id, at: run.at, score: run.score, bestStreak: run.bestStreak, shots: run.results.length };
  const all = [...loadDrillRuns(kv), rec].slice(-MAX);
  try {
    kv?.setItem(KEY, JSON.stringify(all));
  } catch {
    /* private mode */
  }
  return all;
}

/** Best score and best streak of a drill so far. */
export function drillBests(runs: DrillRecord[], id: DrillId) {
  const xs = runs.filter((r) => r.id === id);
  return { runs: xs.length, bestScore: Math.max(0, ...xs.map((r) => r.score)), bestStreak: Math.max(0, ...xs.map((r) => r.bestStreak)), last: xs.at(-1) ?? null };
}
