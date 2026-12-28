// iPad on 0270c7d: stuck at the camera check, 0.0 fps, pose ran once (warm-up ~580 ms) and the
// loop never counted another frame. rVFC kept calling back, but a frame counted as new only when
// meta.mediaTime changed, which it need not do for a live MediaStream; and the watchdog saw the
// callbacks as activity. The engine now counts every rVFC callback; this pins the clock's own
// fallback for callbacks that bring no new frame key.
import { describe, expect, it } from 'vitest';
import { FrameClock } from '../../src/camera/frameClock.ts';

describe('rVFC callbacks without a moving frame key', () => {
  it('switches to the timer when rVFC keeps calling back but nothing counts as new', () => {
    const c = new FrameClock(true);
    expect(c.frame(0, 0)).not.toBeNull();
    let to = false;
    for (let t = 16; t < 4000 && !to; t += 16) {
      expect(c.frame(t, 0)).toBeNull(); // same mediaTime every callback
      c.done(t + 2);
      if (t % 500 < 16) to = c.watchdog(t + 3, 0, { playing: true });
    }
    expect(to).toBe(true);
    expect(c.source).toBe('timer');
  });

  it('does not switch after one long callback (a first GPU pose call) while the video plays', () => {
    const c = new FrameClock(true);
    c.frame(0, 1);
    c.done(5800); // the GPU warm-up blocked for 5.8 s
    expect(c.watchdog(5801, 0, { playing: true })).toBe(false);
    expect(c.frame(5810, 2)).not.toBeNull();
    c.done(5830);
    expect(c.watchdog(6300, 0, { playing: true })).toBe(false);
    expect(c.source).toBe('rvfc');
  });

  it('counts each callback when the key is a callback sequence (what the engine passes)', () => {
    const c = new FrameClock(true);
    let n = 0;
    for (let k = 1; k <= 60; k++) if (c.frame(k * 16.7, k) !== null) n++;
    expect(n).toBe(60);
    expect(c.fps(60 * 16.7 + 1)).toBeGreaterThan(50);
  });
});
