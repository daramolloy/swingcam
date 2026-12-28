// UX fix 3: always back to READY. The shot flow on top of the swing machine shows READY / ADDRESS /
// SWING / RESULT with what it waits for; after a shot a new address re-arms with no tap; "Not a
// swing" drops back to READY with a hint; nothing stays out of READY past the result timeout
// unless the golfer is standing at address (and the badge says so).
import { describe, expect, it } from 'vitest';
import { RESULT_S, ShotFlow, SWING_MAX_S, type Phase } from '../../src/core/shotFlow.ts';
import { SwingStateMachine, type SwingEvent } from '../../src/core/swingState.ts';
import { DEFAULT_SWING, figurePose, rng } from '../helpers/synth.ts';

type Lm = { x: number; y: number; z: number; visibility: number };
const W = 1280, H = 720, FPS = 60;
const swingAt = (t: number) => figurePose({ ...DEFAULT_SWING, fps: FPS }, t, W, H).landmarks.map((l) => ({ ...l }));
const idle = () => swingAt(0);
const address = () => swingAt(DEFAULT_SWING.tIdleEnd + 0.1);
const shift = (lm: Lm[], dx: number) => lm.map((l) => ({ ...l, x: l.x + dx }));

type Step = { t: number; phase: Phase; waiting: string; since: number; events: SwingEvent[] };

/** Run a track through machine + flow the way SwingSession does (finishProcessing after the shot
 *  unless `stuck`). */
function drive(seconds: number, pose: (t: number) => Lm[] | null, opts: { stuck?: boolean; at?: (t: number, f: ShotFlow, m: SwingStateMachine) => void } = {}) {
  const m = new SwingStateMachine({ aspect: W / H });
  const f = new ShotFlow();
  const steps: Step[] = [];
  for (let i = 0; i < seconds * FPS; i++) {
    const t = i / FPS;
    const ev = m.update(t, pose(t));
    if (!opts.stuck && ev.some((e) => e.type === 'after')) m.finishProcessing();
    f.update(t, m, ev);
    opts.at?.(t, f, m);
    steps.push({ t, phase: f.phase, waiting: f.waiting, since: f.since, events: ev });
  }
  return { m, f, steps };
}

const phases = (steps: Step[]) => steps.map((s) => s.phase).filter((p, i, a) => i === 0 || a[i - 1] !== p);

/** The invariant: something is always shown, RESULT and SWING end on their own, and the only
 *  phase allowed to last longer than the result timeout is ADDRESS (the golfer standing over the
 *  ball, badge "swing when ready"). */
function checkInvariant(steps: Step[]) {
  for (const s of steps) {
    expect(s.waiting, `t=${s.t.toFixed(2)} ${s.phase}`).not.toBe('');
    const dur = s.t - s.since;
    if (s.phase === 'RESULT') expect(dur, `RESULT at t=${s.t.toFixed(2)}`).toBeLessThanOrEqual(RESULT_S + 1e-6);
    if (s.phase === 'SWING') expect(dur, `SWING at t=${s.t.toFixed(2)}`).toBeLessThanOrEqual(SWING_MAX_S + 1e-6);
  }
}

describe('shot flow (READY / ADDRESS / SWING / RESULT)', () => {
  it('a swing goes READY -> ADDRESS -> SWING -> RESULT -> READY, saying what it waits for', () => {
    const { steps } = drive(DEFAULT_SWING.tEnd + RESULT_S + 1, (t) => (t < DEFAULT_SWING.tEnd ? swingAt(t) : idle()));
    expect(phases(steps)).toEqual(['READY', 'ADDRESS', 'SWING', 'RESULT', 'READY']);
    const at = (p: Phase) => steps.find((s) => s.phase === p)!.waiting;
    expect(at('ADDRESS')).toMatch(/swing/i);
    expect(at('RESULT')).toMatch(/address/i);
    checkInvariant(steps);
  });

  it('after a shot a new address re-arms with no tap, and the second swing is a shot too', () => {
    const P = DEFAULT_SWING.tEnd;
    const { steps } = drive(2 * P, (t) => swingAt(t % P));
    const shots = steps.flatMap((s) => s.events).filter((e) => e.type === 'after');
    expect(shots).toHaveLength(2);
    expect(phases(steps)).toEqual(['READY', 'ADDRESS', 'SWING', 'RESULT', 'READY', 'ADDRESS', 'SWING', 'RESULT']);
    checkInvariant(steps);
  });

  it('"Not a swing" drops the result, goes to READY at once with a hint and re-arms on the next address', () => {
    let tapped = -1;
    const P = DEFAULT_SWING.tEnd;
    const { steps } = drive(2 * P, (t) => swingAt(t % P), {
      at: (t, f, m) => {
        if (tapped < 0 && f.phase === 'RESULT') {
          tapped = t;
          f.notASwing(t, m);
        }
      },
    });
    const tap = steps.findIndex((s) => s.t === tapped);
    expect(steps[tap].phase).toBe('READY');
    expect(steps[tap].waiting).toMatch(/discarded/i);
    expect(phases(steps).slice(-3)).toEqual(['ADDRESS', 'SWING', 'RESULT']);
  });

  it('a swing the machine rejects says why on the READY badge', () => {
    // address, then walk off sideways
    const { steps } = drive(5, (t) => (t < 2.2 ? address() : shift(address(), -0.6 * Math.min(1, (t - 2.2) / 0.5))));
    const r = steps.find((s) => s.t > 2.2 && s.phase === 'READY')!;
    expect(r.waiting).toMatch(/walked off/);
    checkInvariant(steps);
  });

  it('gets out of a shot the app never finished processing', () => {
    const { steps, m } = drive(DEFAULT_SWING.tEnd + 4, (t) => (t < DEFAULT_SWING.tEnd ? swingAt(t) : idle()), { stuck: true });
    expect(m.state).toBe('IDLE');
    checkInvariant(steps);
  });

  it('never stays out of READY past the result timeout without a reason, over a long random session', () => {
    // 2 minutes of random segments: swings, quick flicks, waving, walking, golfer lost, standing at address
    const rand = rng(11);
    const segs: { t0: number; kind: number; len: number }[] = [];
    for (let t0 = 0; t0 < 120;) {
      const kind = Math.floor(rand() * 6), len = kind === 0 ? DEFAULT_SWING.tEnd : 1 + rand() * 4;
      segs.push({ t0, kind, len });
      t0 += len;
    }
    const pose = (t: number): Lm[] | null => {
      const s = segs.find((g) => t >= g.t0 && t < g.t0 + g.len) ?? segs[segs.length - 1];
      const u = t - s.t0;
      switch (s.kind) {
        case 0: return swingAt(u);
        case 1: return swingAt(DEFAULT_SWING.tTakeaway + ((u * 4) % 1)); // flicking the club about
        case 2: { const lm = idle(); lm[15].y = lm[16].y = 0.1 + 0.05 * Math.sin(u * 9); return lm; }
        case 3: return shift(address(), -0.5 + ((u * 0.3) % 1));
        case 4: return null;
        default: return address();
      }
    };
    const { steps } = drive(120, pose);
    checkInvariant(steps);
    for (const s of steps) if (s.phase !== 'READY' && s.t - s.since > RESULT_S) expect(s.phase, `t=${s.t.toFixed(2)}`).toBe('ADDRESS');
    expect(steps.some((s) => s.phase === 'RESULT')).toBe(true);
  });
});
