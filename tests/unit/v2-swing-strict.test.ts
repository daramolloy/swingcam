// Stricter swing detection (UX fix 2): only a real address arms the machine, and only a real
// backswing + downswing through the address zone gives a shot. Synthetic tracks for the things a
// person does in front of the camera that are not swings.
import { describe, expect, it } from 'vitest';
import { SwingStateMachine, type SwingEvent } from '../../src/core/swingState.ts';
import { DEFAULT_SWING, figurePose, type SwingScript } from '../helpers/synth.ts';

type Lm = { x: number; y: number; z: number; visibility: number };
const W = 1280, H = 720, FPS = 60;
const LWR = 15, RWR = 16;
/** ankle line: scaling about it keeps the feet on the floor */
const FOOT = { x: 0.5, y: 0.78 };

/** Address pose (hands low and together, club at the ball). */
const addressPose = () => figurePose(DEFAULT_SWING, DEFAULT_SWING.tIdleEnd + 0.1, W, H).landmarks.map((l) => ({ ...l }));
/** Idle pose: hands at the chest. */
const idlePose = () => figurePose(DEFAULT_SWING, 0, W, H).landmarks.map((l) => ({ ...l }));

/** Move the whole body by dx (image widths) and scale it about the feet. */
function place(lm: Lm[], dx: number, scale = 1): Lm[] {
  return lm.map((l) => ({ ...l, x: FOOT.x + (l.x - FOOT.x) * scale + dx, y: FOOT.y + (l.y - FOOT.y) * scale }));
}

function runTrack(seconds: number, pose: (t: number) => Lm[] | null) {
  const m = new SwingStateMachine({ aspect: W / H });
  const events: SwingEvent[] = [];
  for (let i = 0; i < seconds * FPS; i++) {
    const t = i / FPS;
    events.push(...m.update(t, pose(t)));
    if (m.state === 'PROCESS') m.finishProcessing();
  }
  return { m, events, types: events.map((e) => e.type) };
}

/** Hands carried together at the hips, bobbing with each step while walking (t < 2 s), then held
 *  still while the golfer shuffles (a club in both hands). */
function walkingHands(lm: Lm[], t: number) {
  if (t >= 2) return lm;
  const bobX = 0.02 * Math.sin(2 * Math.PI * 1.8 * t), bobY = 0.015 * Math.abs(Math.sin(2 * Math.PI * 1.8 * t));
  for (const j of [LWR, RWR]) {
    lm[j].x += bobX;
    lm[j].y -= bobY;
  }
  return lm;
}

describe('stricter swing detection', () => {
  it('the scripted swing still gives exactly one shot', () => {
    const { types } = runTrack(DEFAULT_SWING.tEnd, (t) => figurePose({ ...DEFAULT_SWING, fps: FPS }, t, W, H).landmarks.map((l) => ({ ...l })));
    expect(types).toEqual(['address', 'takeaway', 'top', 'impact', 'after']);
  });

  it('walking in across the mat with the club in both hands never arms', () => {
    // in from off the left edge at about 0.6 m/s, then shuffling slowly (about 15 cm/s) across
    // the mat, hands at the hips the whole time
    const dx = (t: number) => (t < 2 ? -0.45 + 0.15 * t : -0.15 + 0.04 * (t - 2));
    const { types } = runTrack(6, (t) => walkingHands(place(addressPose(), dx(t)), t));
    expect(types).not.toContain('address');
    expect(types).not.toContain('impact');
  });

  it('walking towards the camera never arms', () => {
    // the golfer grows from half size to 0.9x in 2 s, then keeps edging closer slowly; centred,
    // hands at the hips
    const sc = (t: number) => (t < 2 ? 0.5 + 0.2 * t : 0.9 + 0.08 * (t - 2));
    const { types } = runTrack(5, (t) => walkingHands(place(addressPose(), 0, sc(t)), t));
    expect(types).not.toContain('address');
    expect(types).not.toContain('impact');
  });

  it('waving one hand above the head is not a swing', () => {
    const { types } = runTrack(6, (t) => {
      const lm = t < 2 ? addressPose() : idlePose();
      if (t >= 2) {
        // lead hand up above the head, waving side to side; trail hand down at the hip
        lm[LWR].x = 0.56 + 0.06 * Math.sin(2 * Math.PI * 1.5 * t);
        lm[LWR].y = 0.08;
        lm[RWR].x = 0.46;
        lm[RWR].y = 0.55;
      }
      return lm;
    });
    expect(types).not.toContain('impact');
  });

  it('waving both hands and dropping them again is not a swing', () => {
    const { types } = runTrack(7, (t) => {
      const lm = addressPose();
      if (t >= 2.2 && t < 5.2) {
        // both arms up and waving overhead for 3 s, then straight back down to address
        const u = Math.min(1, (t - 2.2) / 0.3);
        for (const [j, side] of [[LWR, 1], [RWR, -1]] as const) {
          lm[j].x = 0.5 + side * (0.05 + 0.05 * Math.sin(2 * Math.PI * 1.5 * t)) * u;
          lm[j].y = lm[j].y + (0.06 - lm[j].y) * u;
        }
      }
      return lm;
    });
    expect(types).not.toContain('impact');
  });

  it('stepping back off the mat after address is not a swing', () => {
    // armed at address, then the hands come up to the chest while the golfer steps back
    // (0.25 of the frame to the side, shrinking a little) and lowers the club again
    const { types, events } = runTrack(6, (t) => {
      if (t < 2.2) return addressPose();
      const u = Math.min(1, (t - 2.2) / 0.6);
      const lm = place(t < 2.5 ? idlePose() : addressPose(), -0.25 * u, 1 - 0.15 * u);
      return lm;
    });
    expect(types).toContain('address');
    expect(types).not.toContain('impact');
    expect(events.some((e) => e.type === 'idle')).toBe(true);
  });

  it('walking out of the frame during the backswing is not a swing', () => {
    const s = { ...DEFAULT_SWING, fps: FPS };
    const { types } = runTrack(s.tEnd, (t) => {
      const lm = figurePose(s, t, W, H).landmarks.map((l) => ({ ...l }));
      return t > s.tTakeaway + 0.4 ? place(lm, 0.9 * Math.min(1, (t - s.tTakeaway - 0.4) / 0.4)) : lm;
    });
    expect(types).not.toContain('impact');
  });

  it('a quick flick of the hands up and down (backswing 0.25 s) is not a swing', () => {
    const s: SwingScript = { ...DEFAULT_SWING, fps: FPS, tTop: DEFAULT_SWING.tTakeaway + 0.25, tImpact: DEFAULT_SWING.tTakeaway + 0.35, tFinish: DEFAULT_SWING.tTakeaway + 0.8 };
    const { types } = runTrack(s.tEnd, (t) => figurePose(s, t, W, H).landmarks.map((l) => ({ ...l })));
    expect(types).not.toContain('impact');
  });

  it('lifting the club and lowering it slowly (downswing 1 s) is not a swing', () => {
    const s: SwingScript = { ...DEFAULT_SWING, fps: FPS, tImpact: DEFAULT_SWING.tTop + 1.0, tFinish: DEFAULT_SWING.tTop + 1.5 };
    const { types } = runTrack(s.tEnd, (t) => figurePose(s, t, W, H).landmarks.map((l) => ({ ...l })));
    expect(types).not.toContain('impact');
  });

  it('does not arm with the hands apart, or off to the side of the frame', () => {
    const apart = runTrack(3, () => {
      const lm = addressPose();
      // arms hanging wide apart, wrists about 65 cm apart
      lm[LWR].x += 0.08;
      lm[RWR].x -= 0.08;
      return lm;
    });
    expect(apart.types).not.toContain('address');
    const aside = runTrack(3, () => place(addressPose(), 0.4));
    expect(aside.types).not.toContain('address');
  });

  it('a backswing of 2 s and a downswing of 0.5 s still count', () => {
    const s: SwingScript = { ...DEFAULT_SWING, fps: FPS, tTop: DEFAULT_SWING.tTakeaway + 1.8, tImpact: DEFAULT_SWING.tTakeaway + 2.3, tFinish: DEFAULT_SWING.tTakeaway + 2.8, tEnd: 6.5 };
    const { types } = runTrack(s.tEnd, (t) => figurePose(s, t, W, H).landmarks.map((l) => ({ ...l })));
    expect(types).toContain('impact');
  });
});
