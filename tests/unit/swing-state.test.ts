// Swing state machine on synthetic wrist tracks (the same rendered golfer as the fake camera).
import { describe, expect, it } from 'vitest';
import { SwingStateMachine, type SwingEvent, type SwingState } from '../../src/core/swingState.ts';
import { DEFAULT_SWING, figurePose, rng, type SwingScript } from '../helpers/synth.ts';

type Lm = { x: number; y: number; z: number; visibility: number };
const W = 1280, H = 720;

function run(script: SwingScript, opts: { noisePx?: number; mirror?: boolean; drop?: (t: number) => boolean; tEnd?: number; sway?: number } = {}) {
  const m = new SwingStateMachine({ aspect: W / H, handedness: opts.mirror ? 'left' : 'right' });
  const rand = rng(7);
  const states: SwingState[] = [];
  const events: SwingEvent[] = [];
  const n = Math.round((opts.tEnd ?? script.tEnd) * script.fps);
  for (let i = 0; i < n; i++) {
    const t = i / script.fps;
    let lm: Lm[] | null = figurePose(script, t, W, H).landmarks.map((l) => ({ ...l }));
    if (opts.sway && t > script.tTakeaway) {
      // head and hips drift towards the target by `sway` (normalized x) at impact
      const k = Math.min(1, (t - script.tTakeaway) / (script.tImpact - script.tTakeaway)) * opts.sway;
      for (const j of [0, 23, 24]) lm[j].x += k;
    }
    if (opts.mirror) lm = lm.map((l) => ({ ...l, x: 1 - l.x }));
    if (opts.noisePx) lm = lm.map((l) => ({ ...l, x: l.x + ((rand() - 0.5) * opts.noisePx!) / W, y: l.y + ((rand() - 0.5) * opts.noisePx!) / H }));
    if (opts.drop?.(t)) lm = null;
    const ev = m.update(t, lm);
    events.push(...ev);
    if (states[states.length - 1] !== m.state) states.push(m.state);
    if (m.state === 'PROCESS') m.finishProcessing();
  }
  return { m, states, events };
}

const truthTempo = (s: SwingScript) => (s.tTop - s.tTakeaway) / (s.tImpact - s.tTop);

describe('SwingStateMachine', () => {
  for (const fps of [60, 30]) {
    it(`walks IDLE -> ADDRESS -> BACKSWING -> DOWNSWING -> FOLLOW_THROUGH -> PROCESS -> IDLE at ${fps} fps`, () => {
      const { states, events } = run({ ...DEFAULT_SWING, fps });
      expect(states).toEqual(['IDLE', 'ADDRESS', 'BACKSWING', 'DOWNSWING', 'FOLLOW_THROUGH', 'PROCESS', 'IDLE']);
      expect(events.map((e) => e.type)).toEqual(['address', 'takeaway', 'top', 'impact', 'after']);
    });

    it(`times the swing and gets the tempo at ${fps} fps`, () => {
      const s = { ...DEFAULT_SWING, fps };
      const { events } = run(s, { noisePx: 2 });
      const at = (k: string) => events.find((e) => e.type === k)!;
      const address = at('address'), top = at('top'), impact = at('impact'), after = at('after');
      // address is declared after the hands have been still for 1.0 s
      expect(address.t).toBeGreaterThan(s.tIdleEnd + 0.95);
      expect(address.t).toBeLessThan(s.tIdleEnd + 1.3);
      expect(Math.abs(top.t - s.tTop)).toBeLessThan(0.04);
      expect(Math.abs(impact.t - s.tImpact)).toBeLessThan(0.02);
      expect(after.t).toBeGreaterThanOrEqual(impact.t + 0.5 - 1e-9);
      const timing = (impact as Extract<SwingEvent, { type: 'impact' }>).timing;
      expect(Math.abs(timing.tempo - truthTempo(s))).toBeLessThan(0.3);
      expect(timing.downswingS).toBeCloseTo(s.tImpact - s.tTop, 1);
    });
  }

  it('gives the same answers for a left-hander (mirrored track)', () => {
    const { states, events } = run({ ...DEFAULT_SWING, fps: 60 }, { mirror: true });
    expect(states).toEqual(['IDLE', 'ADDRESS', 'BACKSWING', 'DOWNSWING', 'FOLLOW_THROUGH', 'PROCESS', 'IDLE']);
    const impact = events.find((e) => e.type === 'impact') as Extract<SwingEvent, { type: 'impact' }>;
    expect(Math.abs(impact.timing.tempo - truthTempo(DEFAULT_SWING))).toBeLessThan(0.3);
  });

  it('measures tempo for a slow 4:1 swing', () => {
    const s: SwingScript = { ...DEFAULT_SWING, fps: 60, tTop: 3.4, tImpact: 3.7, tFinish: 4.2 };
    const { events } = run(s);
    const impact = events.find((e) => e.type === 'impact') as Extract<SwingEvent, { type: 'impact' }>;
    expect(truthTempo(s)).toBeCloseTo(4, 5);
    expect(Math.abs(impact.timing.tempo - 4)).toBeLessThan(0.4);
  });

  it('reports sway of head and hips towards the target', () => {
    const { events } = run({ ...DEFAULT_SWING, fps: 60 }, { sway: 0.01 });
    const impact = events.find((e) => e.type === 'impact') as Extract<SwingEvent, { type: 'impact' }>;
    // 0.01 of the image width; in torso units that is 0.01 * aspect / torso
    expect(impact.timing.swayHead).toBeGreaterThan(0);
    expect(impact.timing.swayHip).toBeGreaterThan(0);
    const { events: e0 } = run({ ...DEFAULT_SWING, fps: 60 });
    const i0 = e0.find((e) => e.type === 'impact') as Extract<SwingEvent, { type: 'impact' }>;
    expect(Math.abs(i0.timing.swayHead)).toBeLessThan(0.02);
  });

  it('does not address while the hands are held up at the chest', () => {
    const s: SwingScript = { ...DEFAULT_SWING, fps: 60, tIdleEnd: 99 };
    const { states } = run(s, { tEnd: 4 });
    expect(states).toEqual(['IDLE']);
  });

  it('goes back to IDLE when the golfer is lost mid-swing, and never reports an impact', () => {
    const s = { ...DEFAULT_SWING, fps: 60 };
    const { states, events } = run(s, { drop: (t) => t > s.tTakeaway + 0.4 && t < s.tTakeaway + 1.6 });
    expect(states.slice(0, 3)).toEqual(['IDLE', 'ADDRESS', 'BACKSWING']);
    expect(states).toContain('IDLE');
    expect(events.map((e) => e.type)).not.toContain('impact');
  });

  it('does not fire on a waggle at address', () => {
    const s = { ...DEFAULT_SWING, fps: 60 };
    const m = new SwingStateMachine({ aspect: W / H });
    const seen = new Set<string>();
    for (let i = 0; i < 4 * 60; i++) {
      const t = i / 60;
      const lm = figurePose(s, Math.min(t, s.tTakeaway - 0.01), W, H).landmarks.map((l) => ({ ...l }));
      if (t > 2.5) {
        // small waggle: hands move 2 % of the frame width side to side
        const dx = 0.02 * Math.sin((t - 2.5) * 2 * Math.PI * 1.5);
        lm[15].x += dx;
        lm[16].x += dx;
      }
      for (const e of m.update(t, lm)) seen.add(e.type);
    }
    expect(m.state).toBe('ADDRESS');
    expect([...seen]).toEqual(['address']);
  });
});
