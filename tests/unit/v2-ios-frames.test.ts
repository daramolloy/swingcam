// iPad report on main 3d2224c: the preview played, but the frame loop got one frame and never
// another (Camera stage "no frames for 2146 s", probe 0.0 fps, frames received 1, no skeleton).
// rVFC went silent after the first callback and neither the decoded-frame counter nor
// currentTime moved for the camera MediaStream, so the watchdog never left rVFC. These pin the
// fallback and the stages that now judge from the frames pose actually took.
import { describe, expect, it } from 'vitest';
import { FrameClock, TIMER_AFTER_MS } from '../../src/camera/frameClock.ts';
import { runStages, type PipelineInput } from '../../src/debug/pipeline.ts';
import { DEFAULTS } from '../../src/store/settings.ts';

describe('iOS frame source', () => {
  it('leaves a silent rVFC for the timer when nothing moves but the video plays', () => {
    const c = new FrameClock(true);
    expect(c.frame(0, 0)).not.toBeNull(); // the one frame rVFC delivered
    c.done(20);
    let switched = false;
    let k = 1;
    for (; k < 20 && !switched; k++) switched = c.watchdog(k * 500, 0, { playing: true });
    expect(switched).toBe(true);
    expect(c.source).toBe('timer');
    expect((k - 1) * 500).toBeGreaterThanOrEqual(TIMER_AFTER_MS);
    expect((k - 1) * 500).toBeLessThanOrEqual(TIMER_AFTER_MS + 500);
    // then every changed picture is a new frame (the engine's pixel key)
    let n = 0;
    for (let i = 0; i < 30; i++) if (c.frame(5000 + i * 33, 1000 + i) !== null) n++;
    expect(n).toBe(30);
    expect(c.state(5000 + 29 * 33 + 10, false)).toBe('ok');
  });

  it('keeps rVFC while it is silent only because the video is paused or has no data', () => {
    const c = new FrameClock(true);
    c.frame(0, 0);
    for (let k = 1; k < 20; k++) expect(c.watchdog(k * 500, 0, { playing: false })).toBe(false);
    expect(c.source).toBe('rvfc');
  });
});

function input(over: { camera?: Partial<PipelineInput['camera']>; pose?: Partial<PipelineInput['pose']> }): PipelineInput {
  return {
    source: 'live',
    label: 'test',
    version: { sha: 'test', builtAt: '' },
    settings: DEFAULTS,
    camera: {
      width: 1920, height: 1080, fps: 0, askedFps: 60, clip: false, frames: 1, lastFrameAgeMs: 2_146_000, readyState: 4, paused: false,
      rvfc: true, state: 'no new frames', frameSource: 'timer', trackSettings: { frameRate: 60 }, frame: null,
      consumed: { frames: 1800, fps: 59.6, lastFrameAgeMs: 12 }, lastError: '', ...over.camera,
    },
    pose: { landmarks: null, image: null, delegate: 'GPU VIDEO', steadyMs: 0, warmupMs: 0, summary: '', frames: 0, detected: 0, ...over.pose },
    matFrame: null,
    swing: { trace: [], events: [], timing: null, state: 'idle' },
    ring: null,
    shot: null,
  } as PipelineInput;
}

describe('Camera and Pose stages', () => {
  it('judges the camera from the frames pose took and shows those numbers', () => {
    const cam = runStages(input({}), null)[0];
    expect(cam.id).toBe('camera');
    expect(cam.status).toBe('green');
    expect(cam.reason).toContain('1800 frames');
    expect(cam.reason).toContain('59.6 fps');
    expect(cam.reason).toContain('last 12 ms ago');
    expect(cam.metrics.map((m: { label: string }) => m.label)).toEqual(expect.arrayContaining(['Frames to pose', 'Pose frame rate', 'Last frame to pose', 'Frame clock']));
  });

  it('goes red with the numbers and the last error when frames stop reaching pose', () => {
    const cam = runStages(input({ camera: { consumed: { frames: 1, fps: 0, lastFrameAgeMs: 2_146_000 }, lastError: 'createImageBitmap failed' } }), null)[0];
    expect(cam.status).toBe('red');
    expect(cam.reason).toMatch(/frames stopped reaching pose: 1 frames · 0\.0 fps · last 2146 s ago/);
    expect(cam.reason).toContain('last error: createImageBitmap failed');
    expect(cam.metrics.find((m: { label: string }) => m.label === 'Last error')?.value).toBe('createImageBitmap failed');
  });

  it('reports a pose failure with its error text', () => {
    const pose = runStages(input({ pose: { frames: 40, detected: 0, error: 'GPU detect failed: WebGL context lost; switching to CPU', failures: 3 } }), null)[1];
    expect(pose.id).toBe('pose');
    expect(pose.status).toBe('red');
    expect(pose.reason).toBe('pose failed: GPU detect failed: WebGL context lost; switching to CPU');
    expect(pose.metrics.find((m: { label: string }) => m.label === 'Pose error')?.value).toContain('3 failed calls');
  });
});
