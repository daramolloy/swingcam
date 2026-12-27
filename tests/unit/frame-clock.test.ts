import { describe, expect, it } from 'vitest';
import { FrameClock, STALL_MS } from '../../src/camera/frameClock.ts';

describe('FrameClock', () => {
  it('counts 30 fps from rVFC callbacks', () => {
    const c = new FrameClock(true);
    let t = 1000;
    for (let i = 0; i < 60; i++) c.frame((t += 1000 / 30), i / 30, t - 5);
    expect(c.fps(t)).toBeCloseTo(30, 0);
    expect(c.state(t, false)).toBe('ok');
  });

  it('falls back to distinct currentTime values (rAF at 60 Hz, video at 30 fps)', () => {
    const c = new FrameClock(false);
    expect(c.source).toBe('currentTime');
    let now = 0;
    let fresh = 0;
    for (let i = 0; i < 120; i++) {
      now += 1000 / 60;
      const currentTime = Math.floor(i / 2) / 30; // each frame seen on two rAF ticks
      if (c.frame(now, currentTime) !== null) fresh++;
    }
    expect(fresh).toBe(60);
    expect(c.fps(now)).toBeCloseTo(30, 0);
  });

  it('ignores a captureTime in another time base (seconds, or a different epoch)', () => {
    const c = new FrameClock(true);
    let now = 5000;
    const ts: number[] = [];
    for (let i = 0; i < 30; i++) ts.push(c.frame((now += 33.3), i / 30, now / 1000)!);
    // processed timestamps follow the wall clock, so the fps and the swing timing stay right
    expect(ts[29] - ts[0]).toBeCloseTo(29 * 33.3, 0);
    expect(c.fps(now)).toBeCloseTo(30, 0);
    const d = new FrameClock(true);
    expect(d.frame(5000, 0, 1.7e12)).toBe(5000);
  });

  it('uses a captureTime in the performance time base', () => {
    const c = new FrameClock(true);
    expect(c.frame(5000, 0, 4980)).toBe(4980);
  });

  it('keeps timestamps strictly increasing', () => {
    const c = new FrameClock(true);
    const a = c.frame(1000, 0, 990)!;
    const b = c.frame(1001, 1, 985)!;
    expect(b).toBeGreaterThan(a);
  });

  it('reports no frames yet, video paused and no new frames, with fps 0 when stalled', () => {
    const c = new FrameClock(true);
    expect(c.state(100, false)).toBe('no frames yet');
    expect(c.fps(100)).toBe(0);
    c.frame(100, 0);
    c.frame(133, 1);
    expect(c.state(140, true)).toBe('video paused');
    expect(c.state(133 + STALL_MS + 1, false)).toBe('no new frames');
    expect(c.fps(133 + STALL_MS + 1)).toBe(0);
  });

  it('switches from rVFC to currentTime polling when rVFC never fires but the video plays', () => {
    const c = new FrameClock(true);
    let switched = false;
    for (let k = 0; k < 6 && !switched; k++) switched = c.watchdog(k * 500, k * 0.5);
    expect(switched).toBe(true);
    expect(c.source).toBe('currentTime');
  });

  it('does not switch while a long frame callback (pose warm-up) blocks the next rVFC', () => {
    const c = new FrameClock(true);
    c.frame(0, 0);
    c.done(1500); // the first pose call took 1.5 s
    expect(c.watchdog(1500, 1.0)).toBe(false);
    expect(c.watchdog(2000, 1.5)).toBe(false);
    expect(c.source).toBe('rvfc');
  });

  it('falls back to a 30 Hz timer when polling sees nothing move but the video says it plays', () => {
    const c = new FrameClock(false);
    // readyState 4, not paused, but neither the frame counter nor currentTime moves (seen on iOS)
    let to = false;
    for (let k = 0; k < 8 && !to; k++) to = c.watchdog(k * 500, 0, { playing: true });
    expect(to).toBe(true);
    expect(c.source).toBe('timer');
    // in timer mode every 1/30 s slot is a frame
    let n = 0;
    for (let t = 0; t < 1000; t += 1000 / 120) if (c.frame(5000 + t, c.timerKey(5000 + t)) !== null) n++;
    expect(n).toBeGreaterThanOrEqual(29);
    expect(n).toBeLessThanOrEqual(31);
  });

  it('does not use the timer while the video is paused or has no data', () => {
    const c = new FrameClock(false);
    for (let k = 0; k < 10; k++) expect(c.watchdog(k * 500, 0, { playing: false })).toBe(false);
    expect(c.source).toBe('currentTime');
  });

  it('reports the age of the last frame', () => {
    const c = new FrameClock(true);
    expect(c.lastFrameAgeMs(100)).toBeNull();
    c.frame(100, 0);
    expect(c.lastFrameAgeMs(350)).toBe(250);
  });

  it('does not switch when rVFC delivers frames, or when the video is stuck', () => {
    const c = new FrameClock(true);
    for (let k = 0; k < 10; k++) {
      c.frame(k * 500, k * 0.5);
      expect(c.watchdog(k * 500 + 1, k * 0.5)).toBe(false);
    }
    const stuck = new FrameClock(true);
    for (let k = 0; k < 10; k++) expect(stuck.watchdog(k * 500, 0)).toBe(false);
    expect(stuck.source).toBe('rvfc');
  });
});
