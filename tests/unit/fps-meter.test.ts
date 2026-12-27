import { describe, expect, it } from 'vitest';
import { FpsMeter } from '../../src/camera/fpsMeter.ts';

describe('FpsMeter', () => {
  it('measures 60 fps from 16.67 ms frame times', () => {
    const m = new FpsMeter(1);
    for (let i = 0; i < 120; i++) m.tick(i * (1000 / 60));
    expect(m.fps).toBeCloseTo(60, 0);
  });

  it('follows a drop to 30 fps within the window', () => {
    const m = new FpsMeter(1);
    let t = 0;
    for (let i = 0; i < 120; i++) m.tick((t += 1000 / 60));
    for (let i = 0; i < 60; i++) m.tick((t += 1000 / 30));
    expect(m.fps).toBeCloseTo(30, 0);
  });

  it('reports 0 before two frames', () => {
    const m = new FpsMeter(1);
    expect(m.fps).toBe(0);
    m.tick(0);
    expect(m.fps).toBe(0);
  });
});
