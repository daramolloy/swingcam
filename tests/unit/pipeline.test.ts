// Pipeline debug stages on the synthetic swing (the fake camera clip rendered in memory): all
// nine report green; broken inputs turn the right stage red with a useful reason.
import { beforeAll, describe, expect, it } from 'vitest';
import { SwingStateMachine, type SwingEvent, type SwingTiming } from '../../src/core/swingState.ts';
import { firstRed, resizeRGBA, runStages, STAGE_ORDER, type PipelineInput } from '../../src/debug/pipeline.ts';
import { DEFAULTS } from '../../src/store/settings.ts';
import type { CV } from '../../src/vision/cv.ts';
import { getCv } from '../helpers/cv.ts';
import { DEFAULT_SWING, drawFloor, makeImage, renderFakeFrame, rng } from '../helpers/synth.ts';

const W = 640, H = 360, RW = 384, RH = 216;
let cv: CV;
let input: PipelineInput;

function syntheticInput(): PipelineInput {
  const s = DEFAULT_SWING;
  const m = new SwingStateMachine({ aspect: W / H, handedness: 'right' });
  const events: SwingEvent[] = [];
  const trace: PipelineInput['swing']['trace'] = [];
  let timing: SwingTiming | null = null;
  let afterI = -1, takeawayI = -1;
  const n = Math.round(s.tEnd * s.fps);
  for (let i = 0; i < n && afterI < 0; i++) {
    const t = i / s.fps;
    const lm = renderFakeFrame(i, 64, 36).pose.landmarks; // pose only: a tiny render is enough
    const ev = m.update(t, lm);
    events.push(...ev);
    trace.push({ t, x: (lm[15].x + lm[16].x) / 2, y: (lm[15].y + lm[16].y) / 2, state: m.state });
    for (const e of ev) {
      if (e.type === 'takeaway') takeawayI = i;
      if (e.type === 'impact') timing = e.timing;
      if (e.type === 'after') afterI = i;
    }
  }
  if (!timing || afterI < 0) throw new Error('synthetic swing not detected');
  const fr = (i: number) => renderFakeFrame(i, W, H).img;
  const ringFrames: { t: number; image: ReturnType<typeof fr> }[] = [];
  for (let i = Math.max(0, afterI - 2 * s.fps); i <= afterI; i++) ringFrames.push({ t: i / s.fps, image: resizeRGBA(fr(i), RW, RH) });
  const impactT = timing.impactT;
  const before = fr(takeawayI), after = fr(afterI);
  const live = renderFakeFrame(takeawayI, W, H);
  return {
    source: 'swing',
    label: 'synthetic swing',
    version: { sha: 'test', builtAt: '' },
    settings: { ...DEFAULTS },
    camera: { width: W, height: H, fps: 30, askedFps: 30, clip: true, frames: n, lastFrameAgeMs: 30, readyState: 4, paused: false, rvfc: true, state: 'ok', frameSource: 'rvfc', trackSettings: null, frame: before },
    pose: { landmarks: live.pose.landmarks, image: before, delegate: 'CPU IMAGE', steadyMs: 40, warmupMs: 300, summary: '', frames: n, detected: n },
    swing: { trace, events: events.map((e) => ({ type: e.type, t: e.t })), timing, state: 'IDLE' },
    ring: { frames: ringFrames, beforeT: takeawayI / s.fps, afterT: afterI / s.fps, impactT },
    matFrame: before,
    shot: { before, after, speedFrames: ringFrames.filter((f) => Math.abs(f.t - impactT) < 0.15), timing },
  };
}

// rendering the synthetic swing takes a few seconds, more while the other test files run alongside
beforeAll(async () => {
  cv = await getCv();
  input = syntheticInput();
}, 60_000);

describe('runStages on the synthetic swing', () => {
  it('reports all nine stages green, in order', () => {
    const stages = runStages(input, cv);
    expect(stages.map((s) => s.id)).toEqual(STAGE_ORDER);
    for (const s of stages) expect(`${s.n} ${s.title}: ${s.status} (${s.reason})`).toMatch(/: green \(/);
    expect(firstRed(stages)).toBeNull();
    const speed = stages[6].data as { choice: { source: string } };
    expect(speed.choice.source).toBe('clubhead');
    const divot = stages[5].data as { result: { pathDeg: number; lowPointCm: number } };
    expect(divot.result.pathDeg).toBeCloseTo(4, 0);
    const flight = stages[8].data as { flight: { carryM: number }; arrows: unknown[] };
    expect(flight.flight.carryM).toBeGreaterThan(1);
    expect(flight.arrows).toHaveLength(5);
  });

  it('turns the camera red when no frames arrive, with the age', () => {
    const st = runStages({ ...input, source: 'live', camera: { ...input.camera, clip: false, lastFrameAgeMs: 3400, state: 'no new frames' } }, cv);
    expect(st[0].status).toBe('red');
    expect(st[0].reason).toBe('no frames for 3 s');
    expect(firstRed(st)?.id).toBe('camera');
  });

  it('flags 30 of 60 fps as amber', () => {
    const st = runStages({ ...input, camera: { ...input.camera, clip: false, askedFps: 60 } }, cv);
    expect(st[0].status).toBe('amber');
    expect(st[0].reason).toMatch(/30 of 60 fps/);
  });

  it('turns the mat red with the largest green area when there is no quadrilateral', () => {
    const img = makeImage(W, H);
    drawFloor(img, rng(9));
    // a small green patch only
    for (let y = 300; y < 330; y++) for (let x = 300; x < 330; x++) img.data.set([46, 128, 58, 255], (y * W + x) * 4);
    const st = runStages({ ...input, matFrame: img }, cv);
    expect(st[4].status).toBe('red');
    expect(st[4].reason).toMatch(/^no quadrilateral: largest green area 0\.\d% of frame, too small/);
    // and the stages that need the mat say so
    expect(st[5].status).toBe('red');
    expect(st[5].reason).toMatch(/Mat stage/);
    expect(st[6].status).toBe('amber');
    expect(firstRed(st)?.id).toBe('mat');
  });

  it('turns pose red with no person', () => {
    const st = runStages({ ...input, pose: { ...input.pose, landmarks: null } }, cv);
    expect(st[1].status).toBe('red');
    expect(st[1].reason).toMatch(/no person/);
  });

  it('shows stages 3, 4 and 6 to 9 as idle before any swing', () => {
    const st = runStages({ ...input, source: 'live', swing: { trace: [], events: [], timing: null, state: 'IDLE' }, ring: null, shot: null }, cv);
    expect(st.map((s) => s.status)).toEqual(['green', 'green', 'idle', 'idle', 'green', 'idle', 'idle', 'idle', 'idle']);
  });
});
