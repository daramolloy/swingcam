// The health card: one row per part, a reason each, one helpful action at most, and the chip is
// the worst row (Ready / Check / Problem).
import { describe, expect, it } from 'vitest';
import { CHIP, healthRows, healthSummary, type HealthInput } from '../../src/core/health.ts';

const good: HealthInput = {
  live: true,
  camera: { fps: 30, frames: 900, width: 1280, height: 720, lastFrameAgeMs: 30, videoState: 'ok', paused: false },
  pose: { delegate: 'GPU', ms: 18, frames: 800, detected: 790, error: '' },
  mat: { mode: 'mat', cvReady: true, fit: true, source: 'auto', warning: '', notice: '', reason: '', pxPerCm: 5 },
  luma: 120,
  flow: { phase: 'READY', waiting: 'step onto the mat' },
  placement: { verdict: 'face-on', reason: 'face-on' },
  version: 'v1234567 · built today',
};
const row = (h: HealthInput, id: string) => healthRows(h).find((r) => r.id === id)!;

describe('health card', () => {
  it('lists camera, pose, mat, light, swing and version, all fine: Ready', () => {
    const rows = healthRows(good);
    expect(rows.map((r) => r.id)).toEqual(['camera', 'placement', 'pose', 'mat', 'light', 'swing', 'version']);
    expect(healthSummary(rows)).toBe('ok');
    expect(CHIP[healthSummary(rows)].word).toBe('Ready');
    expect(row(good, 'mat').value).toContain('✓');
    expect(row(good, 'swing').reason).toBe('step onto the mat');
    for (const r of rows) if (r.id !== 'version') expect(r.reason).not.toBe('');
  });

  it('a paused or stalled camera is a Problem with Resume', () => {
    const paused = { ...good, camera: { ...good.camera, paused: true, lastFrameAgeMs: 3000 } };
    // paused but frames still arriving (the stepped clip): fine
    expect(row({ ...good, camera: { ...good.camera, paused: true } }, 'camera').status).toBe('ok');
    expect(healthSummary(healthRows(paused))).toBe('bad');
    expect(row(paused, 'camera').action?.kind).toBe('resume');
    const stalled = { ...good, camera: { ...good.camera, lastFrameAgeMs: 5000 } };
    expect(row(stalled, 'camera').reason).toMatch(/no new frame for 5 s/);
  });

  it('down the target line is a Problem that says what face-on means', () => {
    const h = { ...good, placement: { verdict: 'down-the-line' as const, reason: 'you are seen side-on' } };
    expect(healthSummary(healthRows(h))).toBe('bad');
    expect(row(h, 'placement').reason).toMatch(/^Face-on: the screen faces your chest; the ball flies across the picture, not towards it\. \(you are seen side-on\)$/);
  });

  it('a pose error is a Problem that points at the Pipeline', () => {
    const h = { ...good, pose: { ...good.pose, error: 'GPU delegate failed' } };
    expect(healthSummary(healthRows(h))).toBe('bad');
    expect(row(h, 'pose').reason).toContain('GPU delegate failed');
    expect(row(h, 'pose').action?.kind).toBe('pipeline');
  });

  it('a moved or missing mat, low fps or a dark picture is Check', () => {
    const moved = { ...good, mat: { ...good.mat, warning: 'The mat moved 4 cm' } };
    expect(healthSummary(healthRows(moved))).toBe('warn');
    expect(row(moved, 'mat').action).toEqual({ kind: 'refit', label: 'Re-fit mat' });
    const none = { ...good, mat: { ...good.mat, fit: false, reason: 'no green area' } };
    expect(row(none, 'mat').reason).toBe('no green area');
    expect(healthSummary(healthRows({ ...good, camera: { ...good.camera, fps: 15 } }))).toBe('warn');
    expect(row({ ...good, luma: 30 }, 'light').reason).toMatch(/dark/);
  });

  it('manual corners show (manual); no-mat mode is not a problem', () => {
    expect(row({ ...good, mat: { ...good.mat, source: 'manual' } }, 'mat').value).toContain('(manual)');
    const nm = { ...good, mat: { ...good.mat, mode: 'noMat' as const, fit: false } };
    expect(healthSummary(healthRows(nm))).toBe('ok');
  });

  it('before the camera starts every row is idle and the chip is not alarming', () => {
    const off = { ...good, live: false, flow: null, luma: null };
    const rows = healthRows(off);
    expect(rows.filter((r) => r.id !== 'version').every((r) => r.status === 'idle')).toBe(true);
    expect(healthSummary(rows)).toBe('ok');
  });
});
