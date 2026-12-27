// A phone camera gives 720x1280 portrait frames. The swing state machine works in torso units
// with the frame aspect applied to x, so the same swing must give the same tempo in portrait.
import { describe, expect, it } from 'vitest';
import { SwingStateMachine, type SwingEvent } from '../../src/core/swingState.ts';
import { DEFAULT_SWING, figurePose } from '../helpers/synth.ts';

function tempoAt(W: number, H: number) {
  const m = new SwingStateMachine({ aspect: W / H, handedness: 'right' });
  const events: SwingEvent[] = [];
  const s = { ...DEFAULT_SWING, fps: 30 };
  for (let i = 0; i < Math.round(s.tEnd * s.fps); i++) {
    events.push(...m.update(i / s.fps, figurePose(s, i / s.fps, W, H).landmarks));
    if (m.state === 'PROCESS') m.finishProcessing();
  }
  const done = events.find((e) => e.type === 'impact');
  return done?.type === 'impact' ? done.timing.tempo : NaN;
}

describe('portrait frames', () => {
  it('detects the swing and gives the same tempo at 720x1280 as at 1280x720', () => {
    const land = tempoAt(1280, 720);
    const port = tempoAt(720, 1280);
    expect(Number.isFinite(port)).toBe(true);
    expect(Math.abs(port - land)).toBeLessThan(0.15);
  });
});
