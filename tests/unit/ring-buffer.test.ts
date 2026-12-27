import { describe, expect, it } from 'vitest';
import { FrameRing } from '../../src/core/ringBuffer.ts';

describe('FrameRing (sized in seconds, preallocated slots)', () => {
  const make = (seconds: number, maxFps: number) => {
    let made = 0;
    const r = new FrameRing(seconds, maxFps, () => ({ id: made++, data: 0 }));
    return { r, made: () => made };
  };

  for (const fps of [60, 30]) {
    it(`holds the last 1.5 s at ${fps} fps and reuses slots (no allocation per frame)`, () => {
      const { r, made } = make(1.5, 60);
      for (let i = 0; i < fps * 5; i++) r.push(i / fps, (slot) => (slot.data = i));
      expect(made()).toBe(91); // 1.5 s * 60 fps + 1 slot, allocated once
      const items = r.items();
      const span = items[items.length - 1].t - items[0].t;
      expect(span).toBeGreaterThanOrEqual(1.5 - 1 / fps - 1e-9);
      expect(span).toBeLessThanOrEqual(1.5 + 1e-9);
      expect(items[items.length - 1].slot.data).toBe(fps * 5 - 1);
      // time order
      for (let i = 1; i < items.length; i++) expect(items[i].t).toBeGreaterThan(items[i - 1].t);
    });
  }

  it('finds the frame nearest a time', () => {
    const { r } = make(2, 60);
    for (let i = 0; i < 300; i++) r.push(i / 60, (s) => (s.data = i));
    expect(r.nearest(4.5)!.slot.data).toBe(270);
    expect(r.nearest(100)!.slot.data).toBe(299);
  });

  it('freezes: pushes are ignored until thawed', () => {
    const { r } = make(1, 60);
    for (let i = 0; i < 60; i++) r.push(i / 60, (s) => (s.data = i));
    r.frozen = true;
    r.push(10, (s) => (s.data = 999));
    expect(r.items().map((x) => x.slot.data)).not.toContain(999);
    r.frozen = false;
    r.push(10, (s) => (s.data = 999));
    expect(r.items().map((x) => x.slot.data)).toContain(999);
  });

  it('handles a time jump backwards (looping clip) by starting over', () => {
    const { r } = make(1, 60);
    for (let i = 0; i < 60; i++) r.push(5 + i / 60, (s) => (s.data = i));
    r.push(0, (s) => (s.data = -1));
    expect(r.items().length).toBe(1);
  });
});
